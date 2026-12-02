import { describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { ArticleInput } from "@/lib/types";
import { handleArticleButton } from "./button";
import { SLACK_ACTION, slackPayload } from "./slack";

const input = (subjectKey: string): ArticleInput => ({
  kind: "brand_intro",
  title: "새해 준비상점에서 만나는 하치",
  excerpt: "하치는 새해 준비상점에 참가하는 브랜드예요.",
  hero: { path: "/articles/hachi_1.webp", alt: "하치 사진 1", credit: "사진 하치", scope: "작가가 보낸 사진", sourceId: "photo:1", permissionId: "perm:1" },
  body: [{ type: "text", text: "하치는 새해 준비상점에 참가하는 브랜드예요.", sourceIds: ["pt:1"] }],
  sources: [{ id: "pt:1", kind: "participation", label: "참가 사실", origin: ["roam:participant/1"], text: "하치" }],
  gate: { ok: true, writer: "template", issues: [], rejectedAttempts: [], checkedAt: "2026-12-02T00:30:00Z" },
  subjectKey,
  exhibitorIds: ["ex_hachi"],
  exhibitionIds: ["exh_ny"],
  generatedFor: "2026-12-02",
});

type Blocks = { type: string; block_id?: string; elements?: { action_id?: string; text?: string; value?: string }[] }[];

async function setup() {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  const repo = new MockRepository();
  const a = (await repo.createArticle(input(`brand:ex_${Math.random()}`)))!;
  // 점검비버가 보내는 메시지와 같은 모양(글 + 사진 + 버튼 줄).
  const msg = slackPayload("*아티클 초안* (승인 대기 1편)", { buttonsFor: a, image: { url: "https://x.test/a.webp", alt: "a" } }) as {
    text: string;
    blocks: unknown[];
  };
  return { repo, a, msg };
}

const press = (repo: MockRepository, actionId: string, id: string, message: unknown, userId = "UTED") =>
  handleArticleButton({ repo, actionId, value: id, userId, approvers: ["UTED", "UB"], message: message as { blocks: unknown[] } });

const actionIds = (r: unknown) => ((r as { blocks: Blocks }).blocks.find((b) => b.type === "actions")!.elements ?? []).map((e) => e.action_id);
const statusText = (r: unknown, id: string) =>
  (r as { blocks: Blocks }).blocks.find((b) => b.block_id === `article_status:${id}`)?.elements?.[0]?.text;

describe("아티클 슬랙 버튼", () => {
  it("반려 → 되돌리기: 버튼 줄이 [되돌리기]가 됐다가 [승인] [반려]로 돌아오고, 되돌린 사람과 시각이 change_log에 남는다", async () => {
    const { repo, a, msg } = await setup();
    const rejected = (await press(repo, SLACK_ACTION.reject, a.id, msg)) as { replace_original: boolean; blocks: Blocks };
    expect(rejected.replace_original).toBe(true);
    expect(actionIds(rejected)).toEqual([SLACK_ACTION.undo]);
    expect(statusText(rejected, a.id)).toBe("반려함(<@UTED>)");
    // 상태 줄은 버튼 줄 바로 위, 글과 사진은 그대로.
    expect(rejected.blocks.map((b) => b.type)).toEqual(["section", "image", "context", "actions"]);
    expect(await repo.getArticle(a.id)).toMatchObject({ status: "rejected", decidedBy: "slack:UTED" });

    const undone = (await press(repo, SLACK_ACTION.undo, a.id, rejected, "UB")) as { replace_original: boolean; blocks: Blocks };
    expect(undone.replace_original).toBe(true);
    expect(actionIds(undone)).toEqual([SLACK_ACTION.approve, SLACK_ACTION.reject]);
    expect(statusText(undone, a.id)).toBe("되돌림(<@UB>)");
    expect(undone.blocks).toHaveLength(4);
    expect(await repo.getArticle(a.id)).toMatchObject({ status: "draft", decidedBy: null, decidedAt: null, rejectReason: null });

    const log = await repo.listChanges({ entity: "article", entityId: a.id });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ source: "slack", actor: "slack:UB", reason: "결정 되돌리기" });
    expect(log[0].fieldDiffs).toMatchObject({ status: { before: "rejected", after: "draft" }, decidedBy: { before: "slack:UTED", after: null } });
    expect(log[0].createdAt).toBeTruthy();

    // 되살린 버튼으로 다시 결정할 수 있다.
    const approved = await press(repo, SLACK_ACTION.approve, a.id, undone);
    expect(statusText(approved, a.id)).toBe("승인함(<@UTED>)");
    expect((await repo.getArticle(a.id))?.status).toBe("approved");
  });

  it("승인도 되돌리면 승인 대기로 돌아가 공개에서 빠진다", async () => {
    const { repo, a, msg } = await setup();
    const approved = await press(repo, SLACK_ACTION.approve, a.id, msg);
    expect(actionIds(approved)).toEqual([SLACK_ACTION.undo]);
    await press(repo, SLACK_ACTION.undo, a.id, approved);
    expect((await repo.getArticle(a.id))?.status).toBe("draft");
    expect((await repo.listArticles({ status: ["approved"] })).map((x) => x.id)).not.toContain(a.id);
  });

  it("승인자가 아니면 결정도 되돌리기도 하지 않고 그 사람에게만 알린다", async () => {
    const { repo, a, msg } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r1 = await press(repo, SLACK_ACTION.reject, a.id, msg, "UX");
    expect(r1).toMatchObject({ response_type: "ephemeral", replace_original: false });
    expect((await repo.getArticle(a.id))?.status).toBe("draft");

    const rejected = await press(repo, SLACK_ACTION.reject, a.id, msg);
    const r2 = await press(repo, SLACK_ACTION.undo, a.id, rejected, "UX");
    expect(r2).toMatchObject({ response_type: "ephemeral", text: expect.stringContaining("결정할 수 있는 사람이 아니에요") });
    expect((await repo.getArticle(a.id))?.status).toBe("rejected");
    expect(await repo.listChanges({ entity: "article", entityId: a.id })).toHaveLength(0);
    warn.mockRestore();
  });

  it("다른 사람이 먼저 되돌렸으면 상태는 그대로 두고 버튼만 [승인] [반려]로 맞춘다(기록도 한 줄만)", async () => {
    const { repo, a, msg } = await setup();
    const rejected = await press(repo, SLACK_ACTION.reject, a.id, msg);
    const first = await press(repo, SLACK_ACTION.undo, a.id, rejected, "UB");
    // 같은 [되돌리기]를 늦게 누른 사람(옛 메시지 그대로).
    const late = await press(repo, SLACK_ACTION.undo, a.id, rejected, "UTED");
    expect(actionIds(late)).toEqual([SLACK_ACTION.approve, SLACK_ACTION.reject]);
    expect(statusText(late, a.id)).toBe("반려함(<@UTED>)");
    expect(statusText(first, a.id)).toBe("되돌림(<@UB>)");
    expect((await repo.getArticle(a.id))?.status).toBe("draft");
    expect(await repo.listChanges({ entity: "article", entityId: a.id })).toHaveLength(1);
  });

  it("되돌린 뒤 같은 주제의 열린 글이 이미 있으면 되돌리지 않는다", async () => {
    const { repo, a, msg } = await setup();
    await press(repo, SLACK_ACTION.reject, a.id, msg);
    await repo.createArticle(input(a.subjectKey));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await press(repo, SLACK_ACTION.undo, a.id, msg);
    expect(r).toMatchObject({ response_type: "ephemeral", text: expect.stringContaining("같은 주제의 글") });
    expect((await repo.getArticle(a.id))?.status).toBe("rejected");
    warn.mockRestore();
  });

  it("반려된 글의 옛 [반려]를 다시 누르면 상태와 기록은 그대로 두고 버튼 줄만 [되돌리기]로 바꾼다", async () => {
    const { repo, a, msg } = await setup();
    await press(repo, SLACK_ACTION.reject, a.id, msg);
    const before = await repo.getArticle(a.id);
    // #259 전 메시지처럼 [승인] [반려]가 그대로 남은 msg에서 다시 누른다.
    const r = (await press(repo, SLACK_ACTION.reject, a.id, msg, "UB")) as unknown[];
    expect(Array.isArray(r)).toBe(true);
    const [replaced, note] = r as [{ replace_original: boolean; blocks: Blocks }, unknown];
    expect(replaced.replace_original).toBe(true);
    expect(actionIds(replaced)).toEqual([SLACK_ACTION.undo]);
    expect(statusText(replaced, a.id)).toBe("반려됨(관리자 화면이나 다른 사람이 결정)");
    expect(replaced.blocks.map((b) => b.type)).toEqual(["section", "image", "context", "actions"]);
    expect(note).toEqual({ response_type: "ephemeral", replace_original: false, text: "이미 반려된 글이라 [되돌리기]로 바꿨어요." });
    expect(await repo.getArticle(a.id)).toEqual(before);
    expect(await repo.listChanges({ entity: "article", entityId: a.id })).toHaveLength(0);

    // 바뀐 [되돌리기]로 되돌릴 수 있다.
    const undone = await press(repo, SLACK_ACTION.undo, a.id, replaced);
    expect(actionIds(undone)).toEqual([SLACK_ACTION.approve, SLACK_ACTION.reject]);
    expect((await repo.getArticle(a.id))?.status).toBe("draft");
  });

  it("승인된 글의 옛 [승인]을 누르면 [되돌리기]로 바꾸고 승인됨 상태 줄을 넣는다", async () => {
    const { repo, a, msg } = await setup();
    await repo.decideArticle(a.id, { status: "approved", actor: "admin:ted", reason: null });
    const r = (await press(repo, SLACK_ACTION.approve, a.id, msg)) as [{ blocks: Blocks }, { text: string }];
    expect(actionIds(r[0])).toEqual([SLACK_ACTION.undo]);
    expect(statusText(r[0], a.id)).toBe("승인됨(관리자 화면이나 다른 사람이 결정)");
    expect(r[1].text).toBe("이미 승인된 글이라 [되돌리기]로 바꿨어요.");
    expect(await repo.getArticle(a.id)).toMatchObject({ status: "approved", decidedBy: "admin:ted" });
  });

  it("이미 결정된 글이라도 승인자가 아니면 버튼을 바꾸지 않고 거절한다", async () => {
    const { repo, a, msg } = await setup();
    await press(repo, SLACK_ACTION.reject, a.id, msg);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await press(repo, SLACK_ACTION.reject, a.id, msg, "UX");
    expect(r).toMatchObject({ response_type: "ephemeral", replace_original: false, text: expect.stringContaining("결정할 수 있는 사람이 아니에요") });
    expect((await repo.getArticle(a.id))?.status).toBe("rejected");
    warn.mockRestore();
  });

  it("이미 결정된 글인데 버튼 줄을 못 찾는 옛 메시지면 누른 사람에게만 한 줄로 알린다", async () => {
    const { repo, a, msg } = await setup();
    await press(repo, SLACK_ACTION.reject, a.id, msg);
    const r = await press(repo, SLACK_ACTION.approve, a.id, { text: "옛 메시지", blocks: [] }, "UB");
    expect(r).toEqual({ response_type: "ephemeral", replace_original: false, text: "이미 결정된 아티클이에요(반려됨)." });
    expect((await repo.getArticle(a.id))?.status).toBe("rejected");
  });

  it("메시지에서 버튼 줄을 못 찾으면 결과를 한 줄로 알린다", async () => {
    const { repo, a } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await press(repo, SLACK_ACTION.reject, a.id, undefined);
    expect(r).toMatchObject({ response_type: "ephemeral", text: expect.stringContaining("반려했어요") });
    warn.mockRestore();
  });
});
