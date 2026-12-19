import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryInsightsStore } from "@/lib/instagram/insights-store";

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (auth.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요합니다")),
    getAdminActor: async () => "ted@example.com",
  };
});
const ig = vi.hoisted(() => ({ store: null as unknown, graph: null as unknown }));
vi.mock("@/lib/instagram/insights-server", () => ({ getInsightsStore: () => ig.store, getIgGraph: async () => ig.graph }));

import { POST } from "./route";
import { getRepository } from "@/lib/repositories";
import { approvalIsCurrent, approvedForPublish, staleReason } from "@/lib/card-news/approval";
import { CARD_NEWS_BRAND_ENTITY, CARD_NEWS_EPISODE_ENTITY, brandEntityId, loadCardNewsAdminEdits } from "@/lib/card-news/admin-edits";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

const SNAP = {
  mediaId: "17913841170533462",
  fetchedAt: "2026-10-21T04:54:46.336Z",
  postedAt: "2026-10-19T08:00:21.000Z",
  mediaType: "CAROUSEL_ALBUM",
  permalink: "https://www.instagram.com/p/Deqx2npCa8b/",
  captionHead: "새해 준비상점",
  ageHours: 45,
  metrics: { reach: 140 },
  insightsError: null,
};

async function twoEpisodes() {
  const repo = await getRepository();
  const ex = (await repo.listExhibitions({ limit: 1 })).data[0];
  const a = await repo.upsertCardNewsEpisode(ex.id, 1, { title: "첫 편", status: "ready" });
  const b = await repo.upsertCardNewsEpisode(ex.id, 2, { title: "둘째 편", status: "posted", postedAt: "2026-10-19T08:00:00.000Z" });
  return { repo, a, b };
}

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  auth.admin = true;
  ig.store = createMemoryInsightsStore({ snaps: [SNAP] });
  ig.graph = null;
});

describe("POST /api/admin/tasks/card-news/[id] action media(인스타 게시물 잇기)", () => {
  it("운영자가 아니면 401", async () => {
    auth.admin = false;
    expect((await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx("x"))).status).toBe(401);
  });

  it("수집한 게시물을 이으면 media id와 주소가 붙고, 아직 올림이 아니면 게시물 시각으로 올림이 된다", async () => {
    const { repo, a } = await twoEpisodes();
    const res = await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx(a.id));
    expect(res.status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({ mediaId: SNAP.mediaId, permalink: SNAP.permalink, status: "posted", postedAt: SNAP.postedAt });
  });

  it("이미 올림인 편은 올린 시각을 바꾸지 않는다", async () => {
    const { repo, b } = await twoEpisodes();
    expect((await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx(b.id))).status).toBe(200);
    expect(await repo.getCardNewsEpisode(b.id)).toMatchObject({ mediaId: SNAP.mediaId, postedAt: "2026-10-19T08:00:00.000Z" });
  });

  it("수집 기록에도 우리 계정에도 없는 게시물은 404, 다른 편과 이미 이어진 게시물은 409, 숫자가 아니면 400", async () => {
    const { a, b } = await twoEpisodes();
    ig.graph = async () => {
      throw new Error("Instagram API 400: Unsupported get request (code 100)");
    };
    expect((await POST(post({ action: "media", mediaId: "99999999" }), ctx(a.id))).status).toBe(404);
    expect((await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx(b.id))).status).toBe(200);
    const conflict = await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx(a.id));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.message).toContain("2편");
    expect((await POST(post({ action: "media", mediaId: "abc" }), ctx(a.id))).status).toBe(400);
    expect((await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx("nope"))).status).toBe(404);
  });

  it("null이면 잇기를 풀고 주소도 비운다. 올림 상태는 그대로", async () => {
    const { repo, a } = await twoEpisodes();
    await POST(post({ action: "media", mediaId: SNAP.mediaId }), ctx(a.id));
    expect((await POST(post({ action: "media", mediaId: null }), ctx(a.id))).status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({ mediaId: null, permalink: null, status: "posted" });
  });
});

describe("POST /api/admin/tasks/card-news/[id] action mediaRef(주소나 media id로 잇기, 2026-12-14)", () => {
  it("수집한 게시물은 주소로도 잇는다", async () => {
    const { repo, a } = await twoEpisodes();
    const res = await POST(post({ action: "mediaRef", ref: `${SNAP.permalink}?igsh=abc` }), ctx(a.id));
    expect(res.status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({ mediaId: SNAP.mediaId, status: "posted", postedAt: SNAP.postedAt });
  });

  it("수집 전 게시물은 Graph에서 찾아 잇고, 목록에 뜨게 기본 줄을 남긴다", async () => {
    const { repo, a } = await twoEpisodes();
    ig.graph = async (path: string) =>
      path === "/me/media"
        ? { data: [{ id: "17993887005110620", timestamp: "2026-12-14T10:00:05+0000", media_type: "CAROUSEL_ALBUM", permalink: "https://www.instagram.com/p/DSnew2/" }] }
        : {};
    const res = await POST(post({ action: "mediaRef", ref: "https://www.instagram.com/p/DSnew2/" }), ctx(a.id));
    expect(res.status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({
      mediaId: "17993887005110620",
      permalink: "https://www.instagram.com/p/DSnew2/",
      status: "posted",
      postedAt: "2026-12-14T10:00:05.000Z",
    });
    expect((ig.store as ReturnType<typeof createMemoryInsightsStore>).snaps.some((s) => s.mediaId === "17993887005110620")).toBe(true);
  });

  it("목록의 media id도 수집 전이면 Graph로 확인한다", async () => {
    const { repo, a } = await twoEpisodes();
    ig.graph = async (path: string) => (path === "/18034081121919389" ? { id: "18034081121919389", timestamp: "2026-12-14T03:00:12+0000" } : {});
    expect((await POST(post({ action: "media", mediaId: "18034081121919389" }), ctx(a.id))).status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({ mediaId: "18034081121919389" });
  });

  it("게시물 주소가 아니면 400, 토큰이 없으면 422로 이유를 돌려준다", async () => {
    const { a } = await twoEpisodes();
    const bad = await POST(post({ action: "mediaRef", ref: "https://www.instagram.com/withromi.con/" }), ctx(a.id));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.message).toContain("게시물 주소");
    const noToken = await POST(post({ action: "mediaRef", ref: "https://www.instagram.com/p/DSnew2/" }), ctx(a.id));
    expect(noToken.status).toBe(422);
    expect((await noToken.json()).error.message).toContain("13시 30분");
  });
});

describe("POST /api/admin/tasks/card-news/[id] action mediaRef 공유 링크(/share/…)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("공유 링크는 리디렉트 Location의 게시물 주소로 바꿔 잇는다", async () => {
    const { repo, a } = await twoEpisodes();
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: `${SNAP.permalink}?evlk=x&utm_source=ig_web_copy_link` } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await POST(post({ action: "mediaRef", ref: "https://www.instagram.com/share/FPLhBTxHg" }), ctx(a.id));
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith("https://www.instagram.com/share/FPLhBTxHg", expect.objectContaining({ redirect: "manual" }));
    expect(await repo.getCardNewsEpisode(a.id)).toMatchObject({ mediaId: SNAP.mediaId, status: "posted" });
  });

  it("풀지 못하면 422와 게시물 주소나 media id를 넣어 달라는 이유", async () => {
    const { a } = await twoEpisodes();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/p/Deqx2npCa8b/" } })));
    const res = await POST(post({ action: "mediaRef", ref: "https://www.instagram.com/share/FPLhBTxHg" }), ctx(a.id));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("media id");
  });
});

describe("POST /api/admin/tasks/card-news/[id] action plan(시각 미정 풀기, 0100)", () => {
  it("올릴 시각을 고르면 시각 미정이 풀리고 올릴 시각 정함이 된다", async () => {
    const repo = await getRepository();
    const ex = (await repo.listExhibitions({ limit: 1 })).data[0];
    const e = await repo.upsertCardNewsEpisode(ex.id, 7, { title: "제안 편", status: "planning", plannedAt: "2026-12-10T03:00:00.000Z", plannedTentative: true });
    expect(e.plannedTentative).toBe(true);
    const res = await POST(post({ action: "plan", plannedAt: "2026-12-10T19:00:00+09:00" }), ctx(e.id));
    expect(res.status).toBe(200);
    expect(await repo.getCardNewsEpisode(e.id)).toMatchObject({ plannedTentative: false, status: "scheduled" });
  });

  it("이미 올린 편은 올릴 시각을 바꾸지 않는다(409)", async () => {
    const { repo, b } = await twoEpisodes();
    const res = await POST(post({ action: "plan", plannedAt: "2026-12-14T15:00:00+09:00" }), ctx(b.id));
    expect(res.status).toBe(409);
    expect(await repo.getCardNewsEpisode(b.id)).toMatchObject({ status: "posted", plannedAt: null });
    expect((await POST(post({ action: "plan", plannedAt: "2026-12-14T15:00:00+09:00" }), ctx("nope"))).status).toBe(404);
  });

  it("운영자가 아니면 401", async () => {
    auth.admin = false;
    expect((await POST(post({ action: "plan", plannedAt: "2026-12-14T15:00:00+09:00" }), ctx("x"))).status).toBe(401);
  });

  it("승인한 뒤 시각을 바꾸면 그 승인은 지금 것이 아니고 이유는 시각이다", async () => {
    const { repo, a } = await twoEpisodes();
    await repo.updateCardNewsEpisode(a.id, { plannedAt: "2026-12-14T02:00:00.000Z", status: "scheduled" });
    const preview = { episodeId: a.id, slideUrls: ["a/01.jpg"], caption: "c", preparedBy: null, preparedAt: "2026-12-13T00:00:00.000Z", slideSha256: ["h"], source: "publish-preview", gateResult: null };
    const approval = { id: "ap1", episodeId: a.id, approvedBy: "ted@example.com", approvedAt: "2026-12-13T01:00:00.000Z", plannedAt: "2026-12-14T02:00:00.000Z", slideCount: 1, captionSha256: "x", previewPreparedAt: preview.preparedAt };
    expect(approvalIsCurrent(approval, (await repo.getCardNewsEpisode(a.id))!, preview)).toBe(true);
    expect((await POST(post({ action: "plan", plannedAt: "2026-12-14T15:00:00+09:00" }), ctx(a.id))).status).toBe(200);
    const after = (await repo.getCardNewsEpisode(a.id))!;
    expect(approvalIsCurrent(approval, after, preview)).toBe(false);
    expect(staleReason(approval, after, preview)).toBe("planned");
    expect(approvedForPublish(after, preview, approval)).toMatchObject({ ok: false });
  });
});

describe("POST /api/admin/tasks/card-news/[id] 확답과 상태(관리자에서 바로, 2026-12-16)", () => {
  it("확답을 바꾸면 바로 들어가고 change_log에 admin으로 남아 파일 들이기가 덮지 않는다", async () => {
    const { repo, a } = await twoEpisodes();
    const pt = "xpt_route1";
    (globalThis as unknown as { __roamStore: { exhibitorGraph: { participants: unknown[] } } }).__roamStore.exhibitorGraph.participants.push({ id: pt, exhibitorId: "exr_r1", exhibitionId: a.exhibitionId, displayName: "두와" });
    await repo.upsertCardNewsEpisodeBrand(a.id, pt, { confirm: "sent", slideNo: 2 });
    const res = await POST(post({ action: "brand", participantId: pt, confirm: "confirmed" }), ctx(a.id));
    expect(res.status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.brands[0]).toMatchObject({ confirm: "confirmed", slideNo: 2 });
    const [log] = await repo.listChanges({ entity: CARD_NEWS_BRAND_ENTITY });
    expect(log).toMatchObject({ entityId: brandEntityId(a.id, pt), scopeId: a.exhibitionId, source: "admin", actor: "ted@example.com" });
    expect(log.fieldDiffs).toEqual({ confirm: { before: "sent", after: "confirmed" } });
    const edits = await loadCardNewsAdminEdits(repo, a.exhibitionId);
    expect([...edits.brands.get(brandEntityId(a.id, pt))!]).toEqual(["confirm"]);
    // 답 기다림, 사진 기다림으로도 되돌린다. 이 편에 없는 브랜드는 404.
    expect((await POST(post({ action: "brand", participantId: pt, confirm: "waiting_photo" }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.brands[0].confirm).toBe("waiting_photo");
    expect((await POST(post({ action: "brand", participantId: "pt_none", confirm: "confirmed" }), ctx(a.id))).status).toBe(404);
  });

  it("편에 브랜드를 넣고 빼면 change_log에 남는다. 다른 박람회 출전, 겹침, 올린 편은 막는다", async () => {
    const { repo, a, b } = await twoEpisodes();
    const graph = (globalThis as unknown as { __roamStore: { exhibitorGraph: { participants: unknown[] } } }).__roamStore.exhibitorGraph.participants;
    graph.push({ id: "xpt_add1", exhibitorId: "exr_a1", exhibitionId: a.exhibitionId, displayName: "보나페티" });
    graph.push({ id: "xpt_add2", exhibitorId: "exr_a2", exhibitionId: a.exhibitionId, displayName: "윤철호", aliases: ["오르드"] });
    graph.push({ id: "xpt_other", exhibitorId: "exr_a3", exhibitionId: "other-fair", displayName: "다른 곳" });

    expect((await POST(post({ action: "addBrand", participantId: "xpt_add1" }), ctx(a.id))).status).toBe(200);
    expect((await POST(post({ action: "addBrand", name: "오르드", confirm: "confirmed" }), ctx(a.id))).status).toBe(200);
    const brands = (await repo.getCardNewsEpisode(a.id))!.brands;
    expect(brands.map((x) => [x.participantId, x.confirm])).toEqual(
      expect.arrayContaining([
        ["xpt_add1", "sent"],
        ["xpt_add2", "confirmed"],
      ]),
    );
    const [added] = await repo.listChanges({ entity: CARD_NEWS_BRAND_ENTITY, entityId: brandEntityId(a.id, "xpt_add1") });
    expect(added).toMatchObject({ source: "admin", actor: "ted@example.com", scopeId: a.exhibitionId });
    expect(added.fieldDiffs).toEqual({ added: { before: false, after: true }, confirm: { before: null, after: "sent" } });

    expect((await POST(post({ action: "addBrand", participantId: "xpt_add1" }), ctx(a.id))).status).toBe(409);
    expect((await POST(post({ action: "addBrand", participantId: "xpt_other" }), ctx(a.id))).status).toBe(400);
    expect((await POST(post({ action: "addBrand", name: "없는 곳" }), ctx(a.id))).status).toBe(400);
    expect((await POST(post({ action: "addBrand" }), ctx(a.id))).status).toBe(400);
    expect((await POST(post({ action: "addBrand", participantId: "xpt_add1" }), ctx(b.id))).status).toBe(409);

    expect((await POST(post({ action: "removeBrand", participantId: "xpt_add1" }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.brands.map((x) => x.participantId)).toEqual(["xpt_add2"]);
    expect((await POST(post({ action: "removeBrand", participantId: "xpt_add1" }), ctx(a.id))).status).toBe(404);
    const edits = await loadCardNewsAdminEdits(repo, a.exhibitionId);
    expect(edits.brands.get(brandEntityId(a.id, "xpt_add1"))!.has("removed")).toBe(true);
  });

  it("상태를 바꾸면 change_log에 남는다. 같은 값이면 남기지 않는다", async () => {
    const { repo, a } = await twoEpisodes();
    expect((await POST(post({ action: "status", status: "held" }), ctx(a.id))).status).toBe(200);
    expect((await POST(post({ action: "status", status: "held" }), ctx(a.id))).status).toBe(200);
    const logs = await repo.listChanges({ entity: CARD_NEWS_EPISODE_ENTITY, entityId: a.id });
    expect(logs.map((l) => l.fieldDiffs)).toEqual([{ status: { before: "ready", after: "held" } }]);
  });

  it("올림을 되돌리면 올린 시각과 주소를 비운다. 게시물과 이어진 편은 409", async () => {
    const { repo, b } = await twoEpisodes();
    expect((await POST(post({ action: "status", status: "scheduled" }), ctx(b.id))).status).toBe(200);
    expect(await repo.getCardNewsEpisode(b.id)).toMatchObject({ status: "scheduled", postedAt: null, permalink: null });
    await repo.updateCardNewsEpisode(b.id, { status: "posted", postedAt: "2026-10-19T08:00:00.000Z", mediaId: SNAP.mediaId });
    expect((await POST(post({ action: "status", status: "scheduled" }), ctx(b.id))).status).toBe(409);
  });
});
