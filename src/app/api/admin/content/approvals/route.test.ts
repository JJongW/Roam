// 카드뉴스 게시 승인 API: 다 봐야 남고, 바뀌었으면 거절하고, 같은 것을 두 번 남기지 않는다. 게시는 하지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardNewsEpisode } from "@/lib/types";
import type { CardNewsPreview } from "@/lib/card-news/approval";
import { createMemoryApprovalStore } from "@/lib/card-news/approval-store";

const h = vi.hoisted(() => ({
  actor: "ted@roam.kr" as string | null,
  episode: null as CardNewsEpisode | null,
  store: null as unknown as ReturnType<typeof createMemoryApprovalStore>,
}));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => h.actor };
});
vi.mock("@/lib/repositories", () => ({ getRepository: async () => ({ getCardNewsEpisode: async (id: string) => (h.episode?.id === id ? h.episode : null) }) }));
vi.mock("@/lib/card-news/approval-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/card-news/approval-store")>();
  return { ...mod, getCardNewsApprovalStore: () => h.store };
});

import { POST } from "./route";

const PLANNED = "2026-12-08T19:00:00+09:00";
const PREPARED = "2026-12-07T01:00:00.000Z";
const preview = (slideUrls: string[], over: Partial<CardNewsPreview> = {}): CardNewsPreview => ({
  episodeId: "e1",
  slideUrls,
  caption: "캡션 전문",
  preparedBy: null,
  preparedAt: PREPARED,
  slideSha256: slideUrls.map((_, i) => String(i).repeat(64)),
  source: "publish-preview",
  gateResult: { checkedAt: PREPARED, noBrands: true, brands: [], problems: [] },
  ...over,
});
const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/admin/content/approvals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ episodeId: "e1", plannedAt: PLANNED, previewPreparedAt: PREPARED, seenSlides: 3, captionRead: true, ...body }),
    }),
  );

beforeEach(() => {
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED");
  h.actor = "ted@roam.kr";
  h.episode = {
    id: "e1",
    exhibitionId: "f1",
    no: 1,
    title: "이번 문구전은 어떤 페어인가",
    status: "scheduled",
    slideCount: 3,
    plannedAt: "2026-12-08T10:00:00Z",
    postedAt: null,
    permalink: null,
    mediaId: null,
    exportDir: null,
    note: null,
    brands: [],
    createdAt: "x",
    updatedAt: "x",
  };
  h.store = createMemoryApprovalStore({
    previews: [preview(["a", "b", "c"])],
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/admin/content/approvals", () => {
  it("다 봤으면 누가, 언제, 어느 시각으로 승인했는지 남긴다", async () => {
    const res = await post({});
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ state: "done", approval: { approvedBy: "ted@roam.kr", plannedAt: "2026-12-08T10:00:00Z", slideCount: 3 } });
    expect(h.store.approvals).toHaveLength(1);
    expect(h.store.approvals[0].captionSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("시각 미정(0100) 편은 409로 거절하고 승인 줄을 남기지 않는다", async () => {
    h.episode = { ...h.episode!, plannedTentative: true };
    const res = await post({});
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("올릴 시각을 먼저 정해 주세요");
    expect(h.store.approvals).toHaveLength(0);
  });

  it("같은 것을 다시 누르면 새 줄을 남기지 않는다", async () => {
    await post({});
    expect((await (await post({})).json()).data.state).toBe("already");
    expect(h.store.approvals).toHaveLength(1);
  });

  it("장을 다 안 봤거나 캡션을 끝까지 안 봤으면 거절", async () => {
    expect((await post({ seenSlides: 2 })).status).toBe(409);
    expect((await post({ captionRead: false })).status).toBe(409);
    expect(h.store.approvals).toHaveLength(0);
  });

  it("그사이 올릴 시각이나 미리보기가 바뀌었으면 거절", async () => {
    expect((await post({ plannedAt: "2026-12-08T20:00:00+09:00" })).status).toBe(409);
    expect((await post({ previewPreparedAt: "2026-12-07T02:00:00Z" })).status).toBe(409);
    expect(h.store.approvals).toHaveLength(0);
  });

  it("미리보기 기록이 없거나 제안 단계면 거절", async () => {
    h.store = createMemoryApprovalStore();
    expect((await post({})).status).toBe(409);
    h.store = createMemoryApprovalStore({ previews: [preview(["a"])] });
    h.episode = { ...h.episode!, status: "making" };
    expect((await post({ seenSlides: 1 })).status).toBe(409);
  });

  it("동시에 두 번 보내도 한 줄만 남고, 늦은 쪽은 그 줄을 받는다", async () => {
    const [a, b] = await Promise.all([post({}), post({})]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const states = [(await a.json()).data.state, (await b.json()).data.state].sort();
    expect(states).toEqual(["already", "done"]);
    expect(h.store.approvals).toHaveLength(1);
  });

  it("슬랙 승인자와 이어지지 않은 관리자는 403, 아무것도 남지 않는다(#280과 같은 기준)", async () => {
    h.actor = "other@roam.kr";
    const res = await post({});
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("슬랙 승인자");
    expect(h.store.approvals).toHaveLength(0);
    // 메일은 이어져 있어도 승인자 목록에서 빠지면 403이다.
    h.actor = "ted@roam.kr";
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "UOTHER");
    expect((await post({})).status).toBe(403);
    expect(h.store.approvals).toHaveLength(0);
  });

  it("허락 문에 걸린 미리보기는 다 봤어도 거절", async () => {
    h.store = createMemoryApprovalStore({
      previews: [preview(["a", "b", "c"], { gateResult: { checkedAt: PREPARED, noBrands: false, brands: [{ participantId: "p1" }], problems: ["달빛: 허락 기록이 없어요"] } })],
    });
    const res = await post({});
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("허락 문에 걸린 브랜드");
    expect(h.store.approvals).toHaveLength(0);
  });

  it("장 지문이 없는 미리보기(0090 적용 전)는 거절", async () => {
    h.store = createMemoryApprovalStore({ previews: [preview(["a", "b", "c"], { slideSha256: null })] });
    const res = await post({});
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("장 지문");
  });

  it("승인 뒤 --preview로 다시 만들면 지난 승인은 지금 것이 아니고, 옛 미리보기로는 다시 승인되지 않는다", async () => {
    expect((await (await post({})).json()).data.state).toBe("done");
    await h.store.savePreview(preview(["a", "b", "c"], { preparedAt: "2026-12-08T03:00:00.000Z" }));
    const res = await post({});
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("미리보기가 바뀌었어요");
    // 새 미리보기를 다 보고 누르면 새 줄이 남는다.
    expect((await (await post({ previewPreparedAt: "2026-12-08T03:00:00.000Z" })).json()).data.state).toBe("done");
    expect(h.store.approvals).toHaveLength(2);
  });

  it("누군지 모르면 403", async () => {
    h.actor = null;
    expect((await post({})).status).toBe(403);
  });
});
