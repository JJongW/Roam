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

import { DELETE, GET, POST } from "./route";
import { getCardNewsApprovalStore } from "@/lib/card-news/approval-store";
import { getCardNewsCheckStore } from "@/lib/card-news/check-log-store";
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
  (globalThis as unknown as { __roamCardNewsApprovals?: unknown }).__roamCardNewsApprovals = undefined;
  (globalThis as unknown as { __roamCardNewsChecks?: unknown }).__roamCardNewsChecks = undefined;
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

const del = (body: unknown) => new Request("http://localhost/x", { method: "DELETE", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const addParticipant = (exhibitionId: string, id: string, displayName: string) =>
  (globalThis as unknown as { __roamStore: { exhibitorGraph: { participants: unknown[] } } }).__roamStore.exhibitorGraph.participants.push({
    id,
    exhibitorId: `exr_${id}`,
    exhibitionId,
    displayName,
  });

describe("편 지우기(GET 같이 지워질 것, DELETE, 2026-12-22 A1)", () => {
  it("같이 지워질 것을 보여 주고, 편 번호가 맞으면 지운다. 미리보기 파일도 지우고 change_log에 누가 지웠는지 남는다", async () => {
    const { repo, a } = await twoEpisodes();
    addParticipant(a.exhibitionId, "xpt_d1", "도자기");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_d1", { confirm: "sent", slideNo: 3 });
    await getCardNewsCheckStore().add({ episodeId: a.id, step: "dry_run", result: "pass", source: "publish", summary: null, detail: null });
    const store = getCardNewsApprovalStore();
    await store.savePreview({ episodeId: a.id, slideUrls: ["x-1/20261220T000000Z/01.jpg", "x-1/20261220T000000Z/02.jpg"], caption: "c", preparedBy: null, preparedAt: "2026-12-20T00:00:00.000Z", slideSha256: ["a", "b"], source: "publish-preview", gateResult: null });

    const info = await (await GET(new Request("http://localhost/x"), ctx(a.id))).json();
    expect(info.data).toEqual({ no: 1, impact: { brands: 1, checks: 1, approvals: 0, previewSlides: 2 }, block: null, secondConfirm: null });

    expect((await DELETE(del({ confirmNo: 2 }), ctx(a.id))).status).toBe(400);
    const res = await DELETE(del({ confirmNo: 1 }), ctx(a.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ deleted: true, filesRemoved: 5, fileWarning: null });
    expect(await repo.getCardNewsEpisode(a.id)).toBeNull();
    expect((store as unknown as { removed: string[] }).removed).toEqual([
      "x-1/20261220T000000Z/01.jpg",
      "x-1/20261220T000000Z/thumb/01.jpg",
      "x-1/20261220T000000Z/caption.txt",
      "x-1/20261220T000000Z/02.jpg",
      "x-1/20261220T000000Z/thumb/02.jpg",
    ]);
    const [log] = await repo.listChanges({ entity: CARD_NEWS_EPISODE_ENTITY, entityId: a.id });
    expect(log).toMatchObject({ source: "admin", actor: "ted@example.com", scopeId: a.exhibitionId });
    expect(log.fieldDiffs.deleted.before).toMatchObject({ no: 1, title: "첫 편", brands: [{ participantId: "xpt_d1", confirm: "sent", slideNo: 3 }] });
    // 파일 들이기는 지운 번호를 안다.
    expect([...(await loadCardNewsAdminEdits(repo, a.exhibitionId)).deletedNos]).toEqual([1]);
  });

  it("올라간 편은 지우지 않는다(postedAt, permalink, mediaId 중 하나라도)", async () => {
    const { repo, a, b } = await twoEpisodes();
    expect((await (await GET(new Request("http://localhost/x"), ctx(b.id))).json()).data.block).toContain("올라간 편이라 지울 수 없어요");
    expect((await DELETE(del({ confirmNo: 2 }), ctx(b.id))).status).toBe(409);
    await repo.updateCardNewsEpisode(a.id, { mediaId: "123456" });
    expect((await DELETE(del({ confirmNo: 1 }), ctx(a.id))).status).toBe(409);
    expect(await repo.getCardNewsEpisode(a.id)).not.toBeNull();
  });

  it("올릴 시각을 정했거나 승인한 편은 한 번 더 확인해야 지운다", async () => {
    const { repo, a } = await twoEpisodes();
    await repo.updateCardNewsEpisode(a.id, { plannedAt: "2026-12-20T09:00:00.000Z" });
    const info = (await (await GET(new Request("http://localhost/x"), ctx(a.id))).json()).data;
    expect(info.secondConfirm).toContain("올릴 시각");
    const first = await DELETE(del({ confirmNo: 1 }), ctx(a.id));
    expect(first.status).toBe(409);
    expect(await repo.getCardNewsEpisode(a.id)).not.toBeNull();
    expect((await DELETE(del({ confirmNo: 1, confirmApproved: true }), ctx(a.id))).status).toBe(200);
    expect(await repo.getCardNewsEpisode(a.id)).toBeNull();
  });
});

describe("브랜드 줄 빼기와 옮기기, 게시 방법(2026-12-22 A2, A3)", () => {
  it("이 편에서 빼면 줄이 없어지고, 파일 들이기가 다시 넣지 않게 removed로 남는다", async () => {
    const { repo, a } = await twoEpisodes();
    addParticipant(a.exhibitionId, "xpt_r1", "신광섭 도자기");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_r1", { confirm: "sent", slideNo: 4, note: "메모" });
    expect((await POST(post({ action: "brandRemove", participantId: "xpt_r1" }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.brands).toEqual([]);
    const edits = await loadCardNewsAdminEdits(repo, a.exhibitionId);
    expect([...edits.brands.get(brandEntityId(a.id, "xpt_r1"))!]).toEqual(["removed"]);
    expect((await POST(post({ action: "brandRemove", participantId: "xpt_r1" }), ctx(a.id))).status).toBe(404);
  });

  it("다른 편으로 옮기면 장 번호, 확답, 메모가 같이 간다. 같은 브랜드가 있거나 올린 편이면 409", async () => {
    const { repo, a, b } = await twoEpisodes();
    const c = await repo.upsertCardNewsEpisode(a.exhibitionId, 3, { title: "셋째 편", status: "making" });
    addParticipant(a.exhibitionId, "xpt_m1", "신광섭 도자기");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_m1", { confirm: "confirmed", slideNo: 9, note: "18편으로" });
    expect((await POST(post({ action: "brandMove", participantId: "xpt_m1", toNo: 2 }), ctx(a.id))).status).toBe(409);
    expect((await POST(post({ action: "brandMove", participantId: "xpt_m1", toNo: 1 }), ctx(a.id))).status).toBe(400);
    expect((await POST(post({ action: "brandMove", participantId: "xpt_m1", toNo: 9 }), ctx(a.id))).status).toBe(404);
    const res = await POST(post({ action: "brandMove", participantId: "xpt_m1", toNo: 3 }), ctx(a.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data.movedTo).toBe(3);
    expect((await repo.getCardNewsEpisode(a.id))!.brands).toEqual([]);
    expect((await repo.getCardNewsEpisode(c.id))!.brands[0]).toMatchObject({ participantId: "xpt_m1", confirm: "confirmed", slideNo: 9, note: "18편으로" });
    // 옮긴 칸은 관리자 기록이라 파일이 덮지 않는다.
    const edits = await loadCardNewsAdminEdits(repo, a.exhibitionId);
    expect([...edits.brands.get(brandEntityId(c.id, "xpt_m1"))!].sort()).toEqual(["confirm", "note", "slideNo"]);
    // 이미 있으면 409
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_m1", { confirm: "sent" });
    expect((await POST(post({ action: "brandMove", participantId: "xpt_m1", toNo: 3 }), ctx(a.id))).status).toBe(409);
    // 올린 편에서는 빼거나 옮기지 않는다
    await repo.upsertCardNewsEpisodeBrand(b.id, "xpt_m1", { confirm: "confirmed" });
    expect((await POST(post({ action: "brandRemove", participantId: "xpt_m1" }), ctx(b.id))).status).toBe(409);
  });

  it("게시 방법을 정하고 비우면 change_log에 남는다", async () => {
    const { repo, a } = await twoEpisodes();
    expect((await POST(post({ action: "publishVia", publishVia: "web_schedule" }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.publishVia).toBe("web_schedule");
    expect((await POST(post({ action: "publishVia", publishVia: null }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.publishVia).toBeNull();
    expect((await POST(post({ action: "publishVia", publishVia: "fax" }), ctx(a.id))).status).toBe(400);
    const logs = await repo.listChanges({ entity: CARD_NEWS_EPISODE_ENTITY, entityId: a.id });
    expect(logs).toHaveLength(2);
  });
});

describe("확답 한 번에 두 곳, 게시 알림 기록(2026-12-22 A6, A7)", () => {
  /** 출전과 그 브랜드(연락 보드 기록이 붙는 곳)를 같이 넣는다. */
  const addBrand = (exhibitionId: string, id: string, displayName: string) => {
    const st = (globalThis as unknown as { __roamStore: { exhibitorGraph: { participants: unknown[]; exhibitors: unknown[] } } }).__roamStore;
    st.exhibitorGraph.exhibitors.push({ id: `exr_${id}`, canonicalName: displayName, aliases: [] });
    addParticipant(exhibitionId, id, displayName);
  };
  const permOf = async (exhibitionId: string, pid: string) =>
    (await (await getRepository()).listParticipantPermissions(exhibitionId)).find((p) => p.participantId === pid);

  it("칩에서 확답하면 근거가 남고 연락 보드 게시 전 공유, 고른 사진 범위, 글, 계정 표기가 같이 켜진다", async () => {
    const { repo, a } = await twoEpisodes();
    addBrand(a.exhibitionId, "xpt_c1", "비믹스");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_c1", { confirm: "sent", slideNo: 3 });
    const res = await POST(post({ action: "brand", participantId: "xpt_c1", confirm: "confirmed", basis: "read_no_reply", photo: "account-photo" }), ctx(a.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data.board).toMatchObject({ ok: true });
    expect((await repo.getCardNewsEpisode(a.id))!.brands[0]).toMatchObject({ confirm: "confirmed", confirmBasis: "read_no_reply" });
    const perm = await permOf(a.exhibitionId, "xpt_c1");
    expect(perm!.checklist["preview-shared"]).toBeTruthy();
    expect(perm!.allowedUse.sort()).toEqual(["account-photo", "tag", "text"]);
    // 다른 값으로 바꾸면 근거는 지운다. 보드는 끄지 않는다.
    expect((await POST(post({ action: "brand", participantId: "xpt_c1", confirm: "needs_ted" }), ctx(a.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(a.id))!.brands[0]).toMatchObject({ confirm: "needs_ted", confirmBasis: null });
    expect((await permOf(a.exhibitionId, "xpt_c1"))!.checklist["preview-shared"]).toBeTruthy();
  });

  it("보드에서 카드 확답하면 그 브랜드가 나오는 올리지 않은 편 칩이 확답이 된다(올린 편은 그대로)", async () => {
    const { repo, a, b } = await twoEpisodes();
    addBrand(a.exhibitionId, "xpt_c2", "소르나");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_c2", { confirm: "needs_ted" });
    await repo.upsertCardNewsEpisodeBrand(b.id, "xpt_c2", { confirm: "sent" });
    const { POST: ACT } = await import("@/app/api/admin/brands/contacts/actions/route");
    const res = await ACT(post({ targets: [{ participantId: "xpt_c2" }], action: { type: "card-confirm", photo: "sent-photo", basis: "ted_decision" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.chips).toEqual([{ participantId: "xpt_c2", episodes: [1] }]);
    expect((await repo.getCardNewsEpisode(a.id))!.brands[0]).toMatchObject({ confirm: "confirmed", confirmBasis: "ted_decision" });
    expect((await repo.getCardNewsEpisode(b.id))!.brands[0].confirm).toBe("sent");
    expect((await permOf(a.exhibitionId, "xpt_c2"))!.allowedUse.sort()).toEqual(["sent-photo", "tag", "text"]);
  });

  it("게시 알림 보냄을 남기면 편 줄과 보드 체크에 남고, 되돌리면 지운다. 올리지 않은 편은 409", async () => {
    const { repo, a, b } = await twoEpisodes();
    addBrand(a.exhibitionId, "xpt_n1", "오콧");
    await repo.upsertCardNewsEpisodeBrand(a.id, "xpt_n1", { confirm: "confirmed" });
    await repo.upsertCardNewsEpisodeBrand(b.id, "xpt_n1", { confirm: "confirmed", slideNo: 5 });
    expect((await POST(post({ action: "notify", participantId: "xpt_n1", via: "dm" }), ctx(a.id))).status).toBe(409);
    expect((await POST(post({ action: "notify", participantId: "xpt_n1", via: "email" }), ctx(b.id))).status).toBe(200);
    const row = (await repo.getCardNewsEpisode(b.id))!.brands[0];
    expect(row).toMatchObject({ notifiedVia: "email" });
    expect(row.notifiedAt).toBeTruthy();
    expect((await permOf(a.exhibitionId, "xpt_n1"))!.checklist["post-notified"]).toBeTruthy();
    expect((await POST(post({ action: "notify", participantId: "xpt_n1", via: null }), ctx(b.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(b.id))!.brands[0]).toMatchObject({ notifiedAt: null, notifiedVia: null });
    expect((await permOf(a.exhibitionId, "xpt_n1"))!.checklist["post-notified"]).toBeUndefined();
  });

  it("알림 안 함을 켜고 끄면 편에 남는다", async () => {
    const { repo, b } = await twoEpisodes();
    expect((await POST(post({ action: "notifySkip", skip: true }), ctx(b.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(b.id))!.postNotifySkip).toBe(true);
    expect((await POST(post({ action: "notifySkip", skip: false }), ctx(b.id))).status).toBe(200);
    expect((await repo.getCardNewsEpisode(b.id))!.postNotifySkip).toBe(false);
  });
});
