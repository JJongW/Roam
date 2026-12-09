// 서비스에 안 올린 행사(0101, Ted 12-09)는 방문객 경로 어디에도 없다. 지도에 부스가 놓인 sif-2026을 내려서,
// "안 올림" 하나만으로 숨는지 본다(지도 없음 409와 달리 404, 목록에서도 빠짐). 운영자(admin 쿠키)는 그대로 본다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";

const admin = { value: false };
vi.mock("@/lib/api/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/http")>()),
  isAdminAuthed: async () => admin.value,
}));

import { GET as list } from "./route";
import { GET as detail } from "./[slug]/route";
import { GET as booths } from "./[slug]/booths/route";
import { GET as events } from "./[slug]/events/route";
import { GET as feed } from "./[slug]/feed/route";
import { GET as floorplan } from "./[slug]/floorplan/route";
import { GET as heatmap } from "./[slug]/heatmap/route";
import { GET as keywords } from "./[slug]/keywords/route";
import { GET as community, POST as communityPost } from "./[slug]/community/route";
import { GET as boothDetail } from "../booths/[id]/route";
import { GET as boothPosts } from "../booths/[id]/posts/route";
import { POST as boothSummary } from "../ai/booth-summary/route";
import { GET as floorplans } from "../floorplans/route";
import sitemap from "../../sitemap";
import { nextFairView } from "@/lib/brands/next-fair";
import { brandHeartViews } from "@/lib/brands/hearts";

const SLUG = "sif-2026";
const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const req = (url = "http://localhost/api") => new Request(url);

let sifId = "";
let boothId = "";

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  admin.value = false;
  const repo = await getRepository();
  sifId = (await repo.getExhibitionIdBySlug(SLUG))!;
  boothId = (await repo.listBooths(SLUG, { limit: 1 })).data[0].id;
  await repo.setExhibitionPublished(sifId, false, "ted@example.com");
});

describe("서비스에 안 올린 행사는 방문객에게 없다(0101)", () => {
  it("목록에서 빠진다(흐린 진행 예정으로도 안 보인다)", async () => {
    const { data } = await (await list(req("http://localhost/api/exhibitions?limit=100"))).json();
    expect(data.data.map((e: { slug: string }) => e.slug)).not.toContain(SLUG);
    expect(data.data.length).toBeGreaterThan(0);
  });

  it("상세, 부스, 이벤트, 피드, 도면, 히트맵, 키워드, 커뮤니티는 404(진행 예정 409가 아니다)", async () => {
    for (const [name, handler] of [
      ["detail", detail],
      ["booths", booths],
      ["events", events],
      ["feed", feed],
      ["floorplan", floorplan],
      ["heatmap", heatmap],
      ["keywords", keywords],
      ["community", community],
    ] as const) {
      const res = await handler(req(), ctx(SLUG));
      expect(res.status, name).toBe(404);
      expect((await res.json()).error.code, name).toBe("NOT_FOUND");
    }
    const post = await communityPost(
      new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ kind: "tip", body: "안녕하세요" }) }),
      ctx(SLUG),
    );
    expect(post.status).toBe(404);
  });

  it("그 행사의 부스 상세, 부스 글, 부스 요약도 404", async () => {
    expect((await boothDetail(req(), { params: Promise.resolve({ id: boothId }) })).status).toBe(404);
    expect((await boothPosts(req(), { params: Promise.resolve({ id: boothId }) })).status).toBe(404);
    const summary = await boothSummary(
      new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ boothId }), headers: { "content-type": "application/json" } }),
    );
    expect([404, 500]).toContain(summary.status); // Gemini가 없으면 그 전에 500으로 끝날 수 있다. 어느 쪽이든 내용은 안 나간다.
    expect(JSON.stringify(await summary.json())).not.toMatch(/summary"/);
  });

  it("도면 목록과 사이트맵에서 빠진다", async () => {
    const { data } = await (await floorplans()).json();
    expect(data.map((d: { slug: string }) => d.slug)).not.toContain(SLUG);
    const urls = (await sitemap()).map((u) => u.url);
    expect(urls.some((u) => u.includes(`/exhibitions/${SLUG}`))).toBe(false);
  });

  it("다음 박람회(공개 API)와 마이 하트 브랜드의 다가오는 참가에도 없다", async () => {
    const repo = await getRepository();
    const g = (globalThis as unknown as {
      __roamStore: { exhibitorGraph: { exhibitors: { id: string; canonicalName: string }[]; participants: { id: string; exhibitorId: string; exhibitionId: string; displayName: string }[] } };
    }).__roamStore.exhibitorGraph;
    g.exhibitors.push({ id: "ex_gate", canonicalName: "문지기상점" });
    g.participants.push({ id: "pt_gate", exhibitorId: "ex_gate", exhibitionId: sifId, displayName: "문지기상점" });
    const sif = (await repo.getExhibition(SLUG, { includeUnpublished: true }))!.exhibition;
    const today = sif.startDate;
    expect((await nextFairView(repo, ["ex_gate"], { today })).brands).toEqual([]);
    const user = await repo.createUser("하트");
    await repo.addBrandHeart(user.id, "ex_gate");
    expect((await brandHeartViews(repo, user.id, today))[0].upcoming).toEqual([]);

    await repo.setExhibitionPublished(sifId, true, "ted@example.com");
    expect((await nextFairView(repo, ["ex_gate"], { today })).brands.map((b) => b.fair.slug)).toEqual([SLUG]);
    expect((await brandHeartViews(repo, user.id, today))[0].upcoming.map((u) => u.exhibition.slug)).toEqual([SLUG]);
  });

  it("운영자는 목록과 상세를 그대로 본다", async () => {
    admin.value = true;
    const { data } = await (await list(req("http://localhost/api/exhibitions?limit=100"))).json();
    expect(data.data.map((e: { slug: string }) => e.slug)).toContain(SLUG);
    expect((await detail(req(), ctx(SLUG))).status).toBe(200);
    expect((await booths(req(), ctx(SLUG))).status).toBe(200);
  });

  it("다시 올리면 평소처럼 열린다", async () => {
    const repo = await getRepository();
    await repo.setExhibitionPublished(sifId, true, "ted@example.com");
    const res = await detail(req(), ctx(SLUG));
    expect(res.status).toBe(200);
    expect((await res.json()).data.openable).toBe(true);
  });
});
