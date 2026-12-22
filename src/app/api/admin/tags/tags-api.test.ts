// 어드민 태그 검토 API(0083): 관리자 게이트, Zod 검사, envelope 모양.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import { BRAND_A, EXHIBITION_ID, seedTagFixture } from "@/lib/tags/__fixtures__/mock-seed";

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (auth.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => "ted@example.com",
  };
});

import { GET as getQueue } from "./review/route";
import { GET as getBrand, POST as postBrand } from "./brands/[exhibitorId]/route";
import { POST as postBrandTag } from "./brand-tags/[id]/route";
import { POST as postAssetTag } from "./asset-tags/[id]/route";
import { GET as getCandidates } from "./candidates/route";
import { POST as postCandidate } from "./candidates/[id]/route";
import { GET as getTaxonomy } from "./taxonomy/route";

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  auth.admin = true;
  await seedTagFixture(await getRepository());
});

const url = (p: string) => `http://localhost/api/admin/tags${p}`;
const post = (body: unknown) => ({ method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } });
const params = <T,>(v: T) => ({ params: Promise.resolve(v) });
const json = async (res: Response) => (await res.json()) as { data?: Record<string, unknown>; error?: { code: string; message: string } };

async function brandTagId(tagId: string) {
  const d = (await (await getRepository()).getBrandTagDetail(BRAND_A))!;
  return d.brandTags.find((t) => t.tagId === tagId)!.id;
}

describe("관리자 게이트", () => {
  it("관리자가 아니면 401", async () => {
    auth.admin = false;
    const res = await getQueue(new Request(url(`/review?exhibitionId=${EXHIBITION_ID}`)));
    expect(res.status).toBe(401);
    const r2 = await postBrandTag(new Request(url("/brand-tags/x"), post({ verdict: "correct" })), params({ id: "x" }));
    expect(r2.status).toBe(401);
  });
});

describe("검토 큐와 브랜드 상세", () => {
  it("박람회가 없으면 400, 있으면 큐", async () => {
    expect((await getQueue(new Request(url("/review")))).status).toBe(400);
    const res = await getQueue(new Request(url(`/review?exhibitionId=${EXHIBITION_ID}`)));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect((body.data!.queue as { items: { exhibitorId: string }[] }).items[0].exhibitorId).toBe(BRAND_A);
  });

  it("브랜드 상세는 태그와 재료를 같이 주고, 없는 브랜드는 404", async () => {
    const res = await getBrand(new Request(url(`/brands/${BRAND_A}?exhibitionId=${EXHIBITION_ID}`)), params({ exhibitorId: BRAND_A }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.data!.material).toEqual({ photos: [], unpermitted: [], intro: null });
    expect((body.data!.detail as { brandTags: unknown[] }).brandTags).toHaveLength(2);
    expect((await getBrand(new Request(url("/brands/ghost")), params({ exhibitorId: "ghost" }))).status).toBe(404);
  });
});

describe("태그 판단", () => {
  it("틀린 몸통은 400(모르는 판단, 바꾸기에 태그 없음, 남는 칸, JSON 아님)", async () => {
    const id = await brandTagId("g-memopad");
    for (const body of [{ verdict: "maybe" }, { verdict: "replace" }, { verdict: "correct", extra: 1 }, "not json"]) {
      const res = await postBrandTag(new Request(url(`/brand-tags/${id}`), post(body)), params({ id }));
      expect(res.status).toBe(400);
      expect((await json(res)).error!.code).toBe("VALIDATION");
    }
  });

  it("맞음은 로그인한 관리자로 남고, 바꾸기 거절은 이유 코드로", async () => {
    const id = await brandTagId("g-memopad");
    const res = await postBrandTag(new Request(url(`/brand-tags/${id}`), post({ verdict: "correct" })), params({ id }));
    expect(res.status).toBe(200);
    expect((await json(res)).data!.tag).toMatchObject({ verdict: "correct", reviewedBy: "ted@example.com" });
    const dep = await postBrandTag(new Request(url(`/brand-tags/${id}`), post({ verdict: "replace", tagId: "g-notepad-old" })), params({ id }));
    expect(dep.status).toBe(409);
    const ghost = await postBrandTag(new Request(url(`/brand-tags/${id}`), post({ verdict: "replace", tagId: "ghost" })), params({ id }));
    expect(ghost.status).toBe(404);
    const none = await postBrandTag(new Request(url("/brand-tags/nope"), post({ verdict: "wrong" })), params({ id: "nope" }));
    expect(none.status).toBe(404);
  });

  it("사진 태그도 같은 규칙", async () => {
    const a = (await (await getRepository()).getBrandTagDetail(BRAND_A))!.assetTags[0];
    const res = await postAssetTag(new Request(url(`/asset-tags/${a.id}`), post({ verdict: "pending" })), params({ id: a.id }));
    expect(res.status).toBe(200);
  });
});

describe("브랜드에 태그 더하기(출전사 단위)", () => {
  const add = (exhibitorId: string, body: unknown) =>
    postBrand(new Request(url(`/brands/${exhibitorId}`), post(body)), params({ exhibitorId }));

  it("새 태그는 사람 태그(맞음, 근거 없음)로 들어가고 검토 기록이 남는다", async () => {
    const res = await add(BRAND_A, { tagId: "g-calendar" });
    expect(res.status).toBe(200);
    expect((await json(res)).data!.tag).toMatchObject({
      exhibitorId: BRAND_A,
      tagId: "g-calendar",
      source: "human",
      verdict: "correct",
      confidence: null,
      evidence: [],
      reviewedBy: "ted@example.com",
    });
    const repo = (await getRepository()) as unknown as { _tagReviewLogs: () => { tagId: string | null; verdict: string; priorSource: string | null }[] };
    expect(repo._tagReviewLogs()).toEqual(expect.arrayContaining([expect.objectContaining({ tagId: "g-calendar", verdict: "correct", priorSource: null })]));
    const d = (await (await getRepository()).getBrandTagDetail(BRAND_A))!;
    expect(d.brandTags.filter((t) => t.tagId === "g-calendar")).toHaveLength(1);
  });

  it("같은 태그를 두 번 더해도 한 줄이고, 자동 태그가 있으면 그 줄을 맞음으로 바꾼다", async () => {
    await add(BRAND_A, { tagId: "g-calendar" });
    await add(BRAND_A, { tagId: "g-calendar" });
    const autoRes = await add(BRAND_A, { tagId: "g-memopad" });
    expect((await json(autoRes)).data!.tag).toMatchObject({ tagId: "g-memopad", source: "auto", verdict: "correct" });
    const d = (await (await getRepository()).getBrandTagDetail(BRAND_A))!;
    expect(d.brandTags.filter((t) => t.tagId === "g-calendar")).toHaveLength(1);
    expect(d.brandTags.filter((t) => t.tagId === "g-memopad")).toHaveLength(1);
  });

  it("다른 태그로 바꿔 둔 줄의 태그나 바꾼 결과 태그는 다시 더하지 않는다", async () => {
    const id = await brandTagId("g-memopad");
    await postBrandTag(new Request(url(`/brand-tags/${id}`), post({ verdict: "replace", tagId: "g-paper" })), params({ id }));
    expect((await add(BRAND_A, { tagId: "g-memopad" })).status).toBe(409);
    expect((await add(BRAND_A, { tagId: "g-paper" })).status).toBe(409);
  });

  it("없는 브랜드 404, 없는 태그 404, 옛 태그 409, 몸통이 틀리면 400, 관리자 아니면 401", async () => {
    expect((await add("ghost", { tagId: "g-calendar" })).status).toBe(404);
    expect((await add(BRAND_A, { tagId: "ghost" })).status).toBe(404);
    expect((await add(BRAND_A, { tagId: "g-notepad-old" })).status).toBe(409);
    expect((await add(BRAND_A, {})).status).toBe(400);
    expect((await add(BRAND_A, { tagId: "g-calendar", participantId: "pt-a" })).status).toBe(400);
    auth.admin = false;
    expect((await add(BRAND_A, { tagId: "g-calendar" })).status).toBe(401);
  });
});

describe("후보와 태그 찾기", () => {
  it("후보 목록, 모르는 상태는 400, 처리와 두 번째 처리 409", async () => {
    expect((await getCandidates(new Request(url("/candidates?status=nope")))).status).toBe(400);
    const res = await getCandidates(new Request(url(`/candidates?exhibitionId=${EXHIBITION_ID}`)));
    const [c] = (await json(res)).data!.candidates as { id: string }[];
    const bad = await postCandidate(new Request(url(`/candidates/${c.id}`), post({ action: "merge" })), params({ id: c.id }));
    expect(bad.status).toBe(400);
    const okRes = await postCandidate(new Request(url(`/candidates/${c.id}`), post({ action: "reject" })), params({ id: c.id }));
    expect((await json(okRes)).data!.candidate).toMatchObject({ status: "rejected", resolvedBy: "ted@example.com" });
    const again = await postCandidate(new Request(url(`/candidates/${c.id}`), post({ action: "accept" })), params({ id: c.id }));
    expect(again.status).toBe(409);
  });

  it("찾기는 빈 말이면 400, 동의어로 찾고 경로를 붙인다", async () => {
    expect((await getTaxonomy(new Request(url("/taxonomy?q=")))).status).toBe(400);
    expect((await getTaxonomy(new Request(url("/taxonomy?q=a&axis=nope")))).status).toBe(400);
    const res = await getTaxonomy(new Request(url(`/taxonomy?q=${encodeURIComponent("떡메")}`)));
    const tags = (await json(res)).data!.tags as { id: string; path: string[] }[];
    expect(tags).toEqual([expect.objectContaining({ id: "g-memopad", path: ["문구", "종이 제품", "떡메모지"] })]);
  });
});
