import { beforeEach, describe, expect, it, vi } from "vitest";
import { penguinStatusUndo } from "@/lib/brands/aside-feed";
import { MockRepository } from "@/lib/mock/repository";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import { planContactAction } from "@/lib/brands/contact-actions";
import type { ContactAction } from "@/lib/schemas";
import type { ExhibitorGraph } from "@/lib/types";
import { runPenguinEvent, type PenguinDeps, type PenguinMessage, type PostInput } from "./handle";
import { createMemoryPenguinStore } from "./store";
import { handlePenguinConfirm } from "./button";
import { PENGUIN_CONFIRM_YES } from "./format";
import { recentLines, runPenguinChatJob, type RecentMessage } from "./chat";
import { CHAT_ACK_LINE, CHAT_FALLBACK_LINE } from "./intent";
import { DRAFTING_LINE, PENGUIN_CHAT_JOB, PENGUIN_DRAFT_JOB } from "./job";

const TODAY = "2026-09-20";
const FAIR = "exh_magok_livingmarket_2026";
const CH = "C0YEONRAK1";
const TED = "UTED";
const PARTNER = "UPARTNER";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

async function act(repo: MockRepository, pid: string, action: ContactAction, handle?: string) {
  const graph = await repo.loadExhibitorGraph();
  const s = subjectsFromGraph(graph, [pid])[0];
  const store = await getOutreachStore(repo);
  const prev = (await store.read([s])).get(pid)!;
  const plan = planContactAction(prev.view, action, { today: TODAY, handle, logs: prev.logs });
  if (!plan.ok) throw new Error(plan.reason);
  await store.apply(s, plan, "ted@roam");
}

async function stateOf(repo: MockRepository, pid: string) {
  const graph = await repo.loadExhibitorGraph();
  const s = subjectsFromGraph(graph, [pid])[0];
  return (await (await getOutreachStore(repo)).read([s])).get(pid)!;
}

async function statusOf(repo: MockRepository, pid: string) {
  const graph = await repo.loadExhibitorGraph();
  const s = subjectsFromGraph(graph, [pid])[0];
  return (await (await getOutreachStore(repo)).read([s])).get(pid)!.view.status;
}

/** 일미터: 답장 받음(답 안 한 연락 1건). */
async function setup(intents: (string | Error)[]) {
  const repo = new MockRepository();
  await repo.loadExhibitorGraph();
  const graph = (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;
  graph.exhibitors.push({ id: "ex_il", canonicalName: "일미터" });
  graph.participants.push({ id: "pt_il", exhibitorId: "ex_il", exhibitionId: FAIR, displayName: "일미터" });
  await act(repo, "pt_il", { type: "mark-sent" }, "hello@ilmeter.kr");
  await act(repo, "pt_il", { type: "received", kind: "message", note: "사진 두 장 보내 드릴게요" });

  const posts: PostInput[] = [];
  const updates: { channel: string; ts: string; text: string; blocks?: unknown[] }[] = [];
  let n = 0;
  const deps: PenguinDeps = {
    repo,
    store: createMemoryPenguinStore(),
    post: async (p) => {
      posts.push(p);
      return { ts: `900.${++n}` };
    },
    approvers: [TED, PARTNER],
    asideUserId: "UASIDE",
    today: TODAY,
    nowMs: Date.UTC(2026, 8, 20, 1),
  };
  const queue = [...intents];
  const prompts: string[] = [];
  const readIntent = vi.fn(async (prompt: string) => {
    prompts.push(prompt);
    const next = queue.shift();
    if (next === undefined) throw new Error("의도가 더 없음");
    if (next instanceof Error) throw next;
    return next;
  });
  const recent = vi.fn(async (): Promise<RecentMessage[]> => []);
  /** 맥 워커 대신: 대화 잡을 집어 처리한다. */
  const drainChat = async () => {
    for (let job = await repo.claimJob("test", [PENGUIN_CHAT_JOB]); job; job = await repo.claimJob("test", [PENGUIN_CHAT_JOB])) {
      await runPenguinChatJob(job, { ...deps, readIntent, recent, update: async (u) => void updates.push(u) });
    }
  };
  return { repo, deps, posts, updates, readIntent, prompts, recent, drainChat };
}

let evN = 0;
const say = (deps: PenguinDeps, m: Partial<PenguinMessage> & { text: string }) =>
  runPenguinEvent(`Ev${++evN}`, { user: PARTNER, ts: `100.${evN}`, threadTs: null, channel: CH, ...m }, deps);

describe("대화로 읽기", () => {
  it("'그래 답장 초안 써봐'는 번호를 지어내지 않고 되묻고, '2'라고 하면 그 초안을 쓴다", async () => {
    const { deps, posts, updates, repo, prompts, drainChat } = await setup([
      '{"intent":"draft","nos":[]}',
      '{"intent":"draft","nos":[2]}',
    ]);
    await deps.store.saveList(CH, "200.0", [
      { no: 1, participantId: "pt_x", exhibitionId: FAIR, name: "두유라이크", exhibitionName: "새해 준비상점" },
      { no: 2, participantId: "pt_il", exhibitionId: FAIR, name: "타임맵", exhibitionName: "새해 준비상점" },
      { no: 3, participantId: "pt_y", exhibitionId: FAIR, name: "키므 & 더로바", exhibitionName: "새해 준비상점" },
    ]);

    expect(await say(deps, { text: "그래 답장 초안 써봐" })).toBe("chat");
    expect(posts.at(-1)!.text).toBe(CHAT_ACK_LINE);
    await drainChat();
    // 첫 답은 "잠깐만요" 글을 바꾼다.
    expect(updates).toEqual([{ channel: CH, ts: "900.1", text: "어느 곳 답장을 쓸까요? 1 두유라이크, 2 타임맵, 3 키므 & 더로바", blocks: undefined }]);
    expect(prompts[0]).toContain("2 타임맵(새해 준비상점)");
    expect(await repo.listJobs({ type: PENGUIN_DRAFT_JOB })).toHaveLength(0);

    await say(deps, { text: "2번이요" });
    await drainChat();
    expect(updates.at(-1)!.text).toBe(DRAFTING_LINE);
    const drafts = await repo.listJobs({ type: PENGUIN_DRAFT_JOB });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].payload).toMatchObject({ mode: "draft", participantId: "pt_il", listNo: 2 });
  });

  it("상태를 바꾸는 말은 묻지 않고 바로 바꾼다(되돌리기는 관리자 보드 기록에서)", async () => {
    const { deps, updates, repo, drainChat } = await setup(['{"intent":"status","nos":[1],"status":"허락"}']);
    await say(deps, { text: "목록", ts: "300.0" });
    expect(await say(deps, { text: "일미터는 허락해 줬어요", threadTs: "300.0" })).toBe("chat");
    await drainChat();
    expect(updates.at(-1)!.text).toBe("1번 일미터 상태를 허락으로 바꿨어요.");
    expect(updates.at(-1)!.blocks).toBeUndefined();
    expect(await statusOf(repo, "pt_il")).toBe("granted");
    // 자동 변경은 penguin: 기록이라 관리자 보드에 되돌리기가 붙는다.
    const st = await stateOf(repo, "pt_il");
    const last = [...st.logs].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
    expect(last.actor).toMatch(/^penguin:/);
    // 연락 받음 체크는 펭귄이 바꾸기 전부터 켜져 있었다(답장 받음 기록) → 되돌려도 그대로 둔다.
    expect(last.summary).toBe("상태 바꿈: 답장 → 허락");
    expect(penguinStatusUndo("granted", st.logs)).toMatchObject({ from: "replied", to: "granted", replyCheckOff: false });
  });

  it("펭귄이 연락 받음 체크를 새로 켰으면 기록에 남겨 되돌리기가 그것도 끈다", async () => {
    const { deps, repo, drainChat } = await setup(['{"intent":"status","nos":[1],"status":"허락"}']);
    await act(repo, "pt_il", { type: "toggle-check", key: "reply-received", on: false });
    await say(deps, { text: "목록", ts: "302.0" });
    await say(deps, { text: "일미터는 허락해 줬어요", threadTs: "302.0" });
    await drainChat();
    const st = await stateOf(repo, "pt_il");
    expect(st.view.checklist["reply-received"]).toBeTruthy();
    expect(penguinStatusUndo("granted", st.logs)).toMatchObject({ from: "replied", replyCheckOff: true });
  });

  it("예전에 올라간 상태 확인 [네]는 지금도 승인자만 누를 수 있다", async () => {
    const { deps, repo } = await setup([]);
    await say(deps, { text: "목록", ts: "310.0" });
    const value = JSON.stringify({ k: "status", pid: "pt_il", no: 1, name: "일미터", word: "거절" });
    const message = { text: "1 일미터를 거절로 기록할까요?", blocks: [] };
    const outsider = await handlePenguinConfirm({ actionId: PENGUIN_CONFIRM_YES, value, userId: "USTRANGER", message, nowMs: deps.nowMs, deps });
    expect(outsider).toMatchObject({ response_type: "ephemeral" });
    expect(await statusOf(repo, "pt_il")).toBe("replied");
    await handlePenguinConfirm({ actionId: PENGUIN_CONFIRM_YES, value, userId: TED, message, nowMs: deps.nowMs, deps });
    expect(await statusOf(repo, "pt_il")).toBe("declined");
  });

  it("정규식 명령은 지금처럼 바로 실행한다(대화 잡도 확인도 없다)", async () => {
    const { deps, posts, repo, readIntent } = await setup([]);
    await say(deps, { text: "목록", ts: "320.0" });
    expect(await say(deps, { user: TED, text: "1 허락", threadTs: "320.0" })).toBe("status");
    expect(posts.at(-1)!.text).toBe("1번 일미터 상태를 허락으로 바꿨어요.");
    expect(await statusOf(repo, "pt_il")).toBe("granted");
    // 사람이 친 명령은 slack: 기록이고 되돌리기를 달지 않는다(보드에는 "슬랙에서 바꿈").
    expect(penguinStatusUndo("granted", (await stateOf(repo, "pt_il")).logs)).toBeNull();
    expect(await repo.listJobs({ type: PENGUIN_CHAT_JOB })).toHaveLength(0);
    expect(readIntent).not.toHaveBeenCalled();
  });

  it("초안 스레드의 명령 아닌 말은 지금처럼 고칠 지시로 간다(대화 잡이 아니다)", async () => {
    const { deps, repo } = await setup([]);
    await say(deps, { text: "목록", ts: "330.0" });
    await deps.store.createDraft({
      channel: CH,
      threadTs: "330.0",
      listNo: 1,
      participantId: "pt_il",
      exhibitionId: FAIR,
      brand: "일미터",
      kind: "email",
      recipient: "hello@ilmeter.kr",
      subject: null,
      body: "안녕하세요.",
      warnings: [],
      createdBy: "slack:UTED",
    });
    expect(await say(deps, { text: "더 짧게 써 줘", threadTs: "330.0" })).toBe("revise");
    expect(await repo.listJobs({ type: PENGUIN_CHAT_JOB })).toHaveLength(0);
  });

  it("모델이 실패하거나 모양이 틀리면 그 자리에 '못 알아들었어요'", async () => {
    for (const bad of [new Error("120초 안에 답이 없었어요"), "네 알겠어요"]) {
      (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
      const { deps, updates, repo, drainChat } = await setup([bad]);
      await say(deps, { text: "음 그거 어떻게 됐지" });
      await drainChat();
      expect(updates.at(-1)!.text).toBe(CHAT_FALLBACK_LINE);
      const [job] = await repo.listJobs({ type: PENGUIN_CHAT_JOB });
      expect(job.status).toBe("failed");
    }
  });

  it("대답 말은 브랜드 규칙으로 거른다", async () => {
    const { deps, updates, drainChat } = await setup(['{"intent":"chat","text":"전시회 준비·연락은 제가 챙길게요"}']);
    await say(deps, { text: "고마워 펭귄" });
    await drainChat();
    expect(updates.at(-1)!.text).toBe("박람회 준비, 연락은 제가 챙길게요");
  });
});

describe("최근 대화 맥락", () => {
  it("Aside 새 연락 글은 내용을 넣지 않고, 잠깐만요 글은 뺀다", () => {
    const lines = recentLines(
      [
        { ts: "1", user: TED, text: "[Aside] [새 연락]\n종류: 메일\n보낸 곳: a@b.kr\n본문 비밀" },
        { ts: "1b", user: TED, text: "[Aside]\n보냄" },
        { ts: "2", user: "UOTHER", text: "[새 연락]\n받은 글" },
        { ts: "3", botId: "B1", text: CHAT_ACK_LINE },
        { ts: "4", botId: "B1", text: "답 안 한 연락 2건이에요." },
        { ts: "5", user: TED, text: "응" },
      ],
      { ackTs: "3" },
    );
    expect(lines).toEqual([
      { who: "봇", text: "(Aside가 올린 연락 글, 내용 생략)" },
      { who: "봇", text: "(Aside가 올린 연락 글, 내용 생략)" },
      { who: "봇", text: "(Aside가 올린 연락 글, 내용 생략)" },
      { who: "펭귄", text: "답 안 한 연락 2건이에요." },
      { who: "사람", text: "응" },
    ]);
  });
});
