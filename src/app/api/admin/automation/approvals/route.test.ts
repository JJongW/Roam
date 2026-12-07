// 자동화 화면 승인 버튼: 슬랙 승인자와 이어지지 않으면 403, 다른 쪽이 먼저 처리했으면 elsewhere, 처리하지 못했으면 unchanged.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryPenguinStore, type PenguinStore } from "@/lib/penguin/store";

const h = vi.hoisted(() => ({
  actor: "ted@roam.kr" as string | null,
  store: null as unknown as PenguinStore,
  article: null as { id: string; status: string } | null,
  posts: [] as string[],
  updates: [] as unknown[],
}));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => h.actor };
});
vi.mock("@/lib/repositories", () => ({ getRepository: async () => ({ getArticle: async () => h.article }) }));
vi.mock("@/lib/penguin/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/penguin/store")>();
  return { ...mod, getPenguinStore: () => h.store };
});
vi.mock("@/lib/penguin/server", () => ({
  penguinSlack: () => ({
    replies: async () => [{ ts: "500.1", text: "초안", blocks: [{ type: "actions", elements: [] }] }],
    postMessage: async ({ text }: { text: string }) => {
      h.posts.push(text);
      return { ts: `600.${h.posts.length}` };
    },
    updateMessage: async (m: unknown) => {
      h.updates.push(m);
    },
  }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/automation/approvals", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

async function newDraft() {
  const d = await h.store.createDraft({
    channel: "C1",
    threadTs: "500.0",
    listNo: 1,
    participantId: "pt_1",
    exhibitionId: "ex_1",
    brand: "일미터",
    kind: "instagram",
    recipient: "@ilmeter",
    subject: null,
    body: "안녕하세요",
    warnings: [],
    createdBy: "slack:UTED",
  });
  await h.store.updateDraft(d.id, { messageTs: "500.1" });
  return d.id;
}

beforeEach(() => {
  h.actor = "ted@roam.kr";
  h.store = createMemoryPenguinStore();
  h.article = null;
  h.posts = [];
  h.updates = [];
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED");
  vi.stubEnv("SLACK_ASIDE_USER_ID", "UASIDE");
});

describe("POST /api/admin/automation/approvals", () => {
  it("관리자 메일이 슬랙 승인자와 이어져 있지 않으면 403, 아무것도 바꾸지 않는다", async () => {
    h.actor = "other@roam.kr";
    const id = await newDraft();
    const res = await post({ kind: "penguin-draft", id, decision: "approve" });
    expect(res.status).toBe(403);
    expect((await h.store.getDraft(id))!.status).toBe("draft");
    expect(h.posts).toEqual([]);
  });

  it("관리자가 먼저 누르면 넘기고 슬랙 초안 메시지의 버튼 줄을 걷는다(done)", async () => {
    const id = await newDraft();
    const res = await post({ kind: "penguin-draft", id, decision: "approve" });
    expect((await res.json()).data).toMatchObject({ state: "done", status: "handed" });
    expect(h.posts).toHaveLength(1);
    expect(h.updates).toHaveLength(1);
  });

  it("슬랙에서 먼저 처리했으면 elsewhere, 글을 올리지 않는다", async () => {
    const id = await newDraft();
    await h.store.claimDraft(id, "discarded");
    const res = await post({ kind: "penguin-draft", id, decision: "approve" });
    expect((await res.json()).data).toMatchObject({ state: "elsewhere", status: "discarded" });
    expect(h.posts).toEqual([]);
  });

  it("아티클이 이미 결정됐으면 elsewhere", async () => {
    h.article = { id: "a1", status: "published" };
    const res = await post({ kind: "article", id: "a1", decision: "approve" });
    expect((await res.json()).data).toMatchObject({ state: "elsewhere", status: "published" });
  });

  it("처리하지 못했으면(Aside id 없음) unchanged, 초안은 그대로", async () => {
    vi.stubEnv("SLACK_ASIDE_USER_ID", "");
    const id = await newDraft();
    const res = await post({ kind: "penguin-draft", id, decision: "approve" });
    expect((await res.json()).data).toMatchObject({ state: "unchanged", status: "draft" });
    expect((await h.store.getDraft(id))!.status).toBe("draft");
  });
});
