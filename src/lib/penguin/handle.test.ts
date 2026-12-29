import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import { planContactAction } from "@/lib/brands/contact-actions";
import type { ContactAction } from "@/lib/schemas";
import type { ExhibitorGraph } from "@/lib/types";
import { runPenguinEvent, VOC_MAIL_REPLY, type PenguinDeps, type PenguinMessage, type PostInput } from "./handle";
import type { VocMail } from "@/lib/types";
import { createMemoryPenguinStore } from "./store";
import { decidePenguinDraft, handlePenguinButton } from "./button";
import { PENGUIN_DISCARD, PENGUIN_SEND } from "./format";
import { runPenguinMorning } from "./morning";
import type { DraftWriter } from "./claude";
import { DRAFTING_LINE, PENGUIN_CHAT_JOB, PENGUIN_DRAFT_JOB, runPenguinJob } from "./job";
import { CHAT_ACK_LINE } from "./intent";

const TODAY = "2026-09-20";
const FAIR = "exh_magok_livingmarket_2026";
const CH = "C0YEONRAK1";
const TED = "UTED";
const PARTNER = "UPARTNER";
const ASIDE = "UASIDE";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  vi.useRealTimers();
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

/** 일미터: 메일로 보냄 → 답장 받음(답 안 한 연락). 들요다: 인스타로 보냄만(브랜드가 답할 차례). */
async function setup(opts: { writeDraft?: DraftWriter; asideUserId?: string | null } = {}) {
  const repo = new MockRepository();
  await repo.loadExhibitorGraph();
  const graph = (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;
  graph.exhibitors.push({ id: "ex_il", canonicalName: "일미터" }, { id: "ex_dy", canonicalName: "들요다" });
  graph.participants.push(
    { id: "pt_il", exhibitorId: "ex_il", exhibitionId: FAIR, displayName: "일미터" },
    { id: "pt_dy", exhibitorId: "ex_dy", exhibitionId: FAIR, displayName: "들요다" },
  );
  await act(repo, "pt_il", { type: "mark-sent" }, "hello@ilmeter.kr");
  await act(repo, "pt_il", { type: "received", kind: "message", note: "사진 두 장 보내 드릴게요" });
  await act(repo, "pt_dy", { type: "mark-sent" }, "@d_yodada");

  const posts: PostInput[] = [];
  let n = 0;
  const writeDraft =
    opts.writeDraft === undefined ? vi.fn<(p: string) => Promise<string>>(async () =>"안녕하세요! 일미터님!\n답장 주셔서 감사합니다.\n보내 주신 사진으로 소개하겠습니다.") : opts.writeDraft;
  const deps: PenguinDeps = {
    repo,
    store: createMemoryPenguinStore(),
    post: async (p) => {
      posts.push(p);
      return { ts: `900.${++n}` };
    },
    approvers: [TED, PARTNER],
    asideUserId: opts.asideUserId === undefined ? ASIDE : opts.asideUserId,
    today: TODAY,
    nowMs: Date.UTC(2026, 8, 20, 1),
  };
  /** 맥 워커 대신: 대기열의 초안 잡을 집어 가짜 writeDraft로 처리한다. */
  const drain = async () => {
    for (let job = await repo.claimJob("test", [PENGUIN_DRAFT_JOB]); job; job = await repo.claimJob("test", [PENGUIN_DRAFT_JOB])) {
      await runPenguinJob(job, { repo, store: deps.store, post: deps.post, writeDraft, today: TODAY });
    }
  };
  return { repo, deps, posts, writeDraft, drain };
}

let evN = 0;
const say = (deps: PenguinDeps, m: Partial<PenguinMessage> & { text: string }, eventId = `Ev${++evN}`) =>
  runPenguinEvent(eventId, { user: TED, ts: `100.${evN}`, threadTs: null, channel: CH, ...m }, deps);

/** 다음 기록이 앞 기록보다 뒤 시각이 되게 시계를 1초 민다(같은 시각이면 받은 말을 뒤로 보기 때문, contact-actions.ts lastExchange). */
function later() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 1000);
}

async function logsOf(repo: MockRepository, pid: string) {
  const graph = await repo.loadExhibitorGraph();
  const s = subjectsFromGraph(graph, [pid])[0];
  return (await (await getOutreachStore(repo)).read([s])).get(pid)!;
}

describe("누가 말할 수 있나", () => {
  it("승인자도 Aside도 아니면 무시하고 아무것도 올리지 않는다", async () => {
    const { deps, posts } = await setup();
    expect(await say(deps, { user: "USTRANGER", text: "목록" })).toBe("ignored-speaker");
    expect(posts).toEqual([]);
  });

  it("같은 event_id는 한 번만 처리한다", async () => {
    const { deps, posts } = await setup();
    expect(await say(deps, { text: "목록" }, "EvSame")).toBe("list");
    expect(await say(deps, { text: "목록" }, "EvSame")).toBe("duplicate");
    expect(posts).toHaveLength(1);
  });

  it("명령으로 안 읽히는 말은 잠깐만요 한 줄을 달고 대화 잡으로 넘긴다(맥 워커가 읽는다)", async () => {
    const { deps, posts, repo } = await setup();
    expect(await say(deps, { user: PARTNER, text: "오늘 뭐 해?" })).toBe("chat");
    expect(posts).toHaveLength(1);
    expect(posts[0].text).toBe(CHAT_ACK_LINE);
    expect(posts[0].threadTs).toBe(`100.${evN}`);
    const jobs = await repo.listJobs({ type: PENGUIN_CHAT_JOB });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].maxAttempts).toBe(1);
    expect(jobs[0].payload).toEqual({
      channel: CH,
      threadTs: null,
      messageTs: `100.${evN}`,
      requestedBy: PARTNER,
      text: "오늘 뭐 해?",
      ackTs: "900.1",
    });
  });

  it("`도움말`은 지금처럼 쓸 수 있는 명령을 한 줄로", async () => {
    const { deps, posts } = await setup();
    expect(await say(deps, { text: "도움말" })).toBe("help");
    expect(posts[0].text).toContain("`목록`");
  });
});

describe("목록과 상태", () => {
  it("답 안 한 연락만 번호로 보이고, 그 번호로 상태를 바꾼다", async () => {
    const { deps, posts, repo } = await setup();
    await say(deps, { text: "목록", ts: "200.0" });
    expect(posts[0].text).toContain("답 안 한 연락 1건이에요.");
    expect(posts[0].text).toContain("`1` 일미터(2026 마곡리빙마켓) 답장 왔는데 아직 답 안 함.");
    expect(posts[0].text).not.toContain("들요다");
    expect(posts[0].text).not.toMatch(/[·]|전시/);

    expect(await say(deps, { text: "1 허락", threadTs: "200.0" })).toBe("status");
    expect(posts.at(-1)!.text).toBe("1번 일미터 상태를 허락으로 바꿨어요.");
    const st = await logsOf(repo, "pt_il");
    expect(st.view.status).toBe("granted");
    expect(st.logs.find((l) => l.summary === "상태 바꿈: 답장 → 허락")).toMatchObject({ actor: "slack:UTED" });
  });

  it("목록에 없는 번호와 목록 전 번호는 알려 준다", async () => {
    const { deps, posts } = await setup();
    await say(deps, { text: "3 허락" });
    expect(posts.at(-1)!.text).toContain("먼저 `목록`");
    await say(deps, { text: "목록" });
    await say(deps, { text: "3 허락" });
    expect(posts.at(-1)!.text).toContain("3번이 마지막 목록에 없어요");
  });

  it("끝: 답할 차례인 답장은 답할 것 없음으로 남기고 목록에서 빠진다. 상태는 답장 그대로(2026-12-28 Ted)", async () => {
    const { deps, posts, repo } = await setup();
    await say(deps, { text: "목록" });
    later();
    expect(await say(deps, { text: "1 끝" })).toBe("done");
    expect(posts.at(-1)!.text).toBe("1번 일미터 줄에 처리함을 기록했어요. 허락 여부는 아직이라 현황판에는 남아요.");
    const st = await logsOf(repo, "pt_il");
    expect(st.view.status).toBe("replied");
    expect(st.logs.some((l) => l.direction === "internal" && l.kind === "thanks" && l.summary === "답할 것 없음으로 표시")).toBe(true);
    await say(deps, { text: "목록" });
    expect(posts.at(-1)!.text).toBe("답 안 한 연락이 없어요.");
  });

  it("끝: 이미 답한 답장 상태면 허락 여부를 고르라고 하고 바꾸지 않는다", async () => {
    const { deps, posts, repo } = await setup();
    await say(deps, { text: "목록" });
    later();
    await act(repo, "pt_il", { type: "thanks-sent" });
    expect(await say(deps, { text: "1 끝" })).toBe("done");
    expect(posts.at(-1)!.text).toContain("`1 허락`");
    expect((await logsOf(repo, "pt_il")).view.status).toBe("replied");
  });

  it("우리가 답한 뒤의 답장 상태는 목록에 없다(허락 여부만 남음)", async () => {
    const { deps, posts, repo } = await setup();
    later();
    await act(repo, "pt_il", { type: "thanks-sent" });
    await say(deps, { text: "목록" });
    expect(posts.at(-1)!.text).toBe("답 안 한 연락이 없어요.");
  });
});

describe("초안과 보내기", () => {
  it("2 초안 → Claude 초안 + 검사 + 버튼, 고칠 말 → 다시 쓰기, 보내 → Aside 형식, 보냄 → 현황판 기록", async () => {
    const writeDraft = vi
      .fn<(p: string) => Promise<string>>()
      .mockResolvedValueOnce("안녕하세요! 일미터님!\n사진·글 모두 감사합니다. 좋아요!")
      .mockResolvedValueOnce("안녕하세요! 일미터님!\n사진과 글 감사합니다.");
    const { deps, posts, repo, drain } = await setup({ writeDraft });
    await say(deps, { text: "목록", ts: "300.0" });
    expect(await say(deps, { text: "1 초안", threadTs: "300.0" })).toBe("draft");
    // Vercel은 Claude를 부르지 않고 대기열에 넣은 뒤 한 줄만 답한다.
    expect(writeDraft).not.toHaveBeenCalled();
    expect(posts.at(-1)).toMatchObject({ text: DRAFTING_LINE, threadTs: "300.0" });
    const [queued] = await repo.listJobs({ type: PENGUIN_DRAFT_JOB });
    expect(queued.payload).toEqual({ mode: "draft", channel: CH, threadTs: "300.0", requestedBy: TED, participantId: "pt_il", exhibitionId: FAIR, listNo: 1 });
    await drain();

    const prompt = writeDraft.mock.calls[0][0];
    expect(prompt).toContain("브랜드: 일미터");
    expect(prompt).toContain("받는 곳: 메일 hello@ilmeter.kr");
    expect(prompt).toContain("브랜드가 보냄: 답장 받음: 사진 두 장 보내 드릴게요");

    const draftPost = posts.at(-1)!;
    expect(draftPost.threadTs).toBe("300.0");
    expect(draftPost.text).toContain("1번 일미터 답장 초안이에요. 받는 곳: 메일 hello@ilmeter.kr");
    expect(draftPost.text).toContain("주의: 가운뎃점(·)이 들어 있어요 / 해요체 문장이 1개");
    const buttons = (draftPost.blocks!.at(-1) as { elements: { action_id: string; text: { text: string } }[] }).elements;
    expect(buttons.map((b) => b.text.text)).toEqual(["보내 주세요", "고치기", "버리기"]);

    // 명령이 아닌 말은 고칠 지시로만 넘긴다.
    expect(await say(deps, { text: "가운뎃점 빼고 더 짧게", threadTs: "300.0" })).toBe("revise");
    expect(posts.at(-1)!.text).toBe(DRAFTING_LINE);
    await drain();
    expect(writeDraft.mock.calls[1][0]).toContain("Ted가 고쳐 달라고 한 점");
    expect(writeDraft.mock.calls[1][0]).toContain("가운뎃점 빼고 더 짧게");
    expect(posts.at(-1)!.text).toContain("답장 초안(고친 것)이에요");
    expect(posts.at(-1)!.text).not.toContain("주의:");

    expect(await say(deps, { text: "보내", threadTs: "300.0" })).toBe("send");
    const handoff = posts.at(-1)!.text;
    expect(handoff.split("\n")[0]).toBe("[보내 주세요] <@UASIDE>");
    expect(handoff).toContain("받는 곳: hello@ilmeter.kr\n브랜드: 일미터");
    expect(handoff).toContain("---\n안녕하세요! 일미터님!\n사진과 글 감사합니다.\n---");

    // 넘긴 뒤 Ted가 다른 말을 해도 초안은 다시 쓰지 않는다.
    expect(await say(deps, { text: "더 길게", threadTs: "300.0" })).toBe("chat");
    expect(writeDraft).toHaveBeenCalledTimes(2);

    expect(await say(deps, { user: ASIDE, aside: true, text: "보냄", threadTs: "300.0" })).toBe("aside-sent");
    expect(posts.at(-1)!.text).toContain("`1 허락`");
    const st = await logsOf(repo, "pt_il");
    const sentLog = st.logs.find((l) => l.summary.startsWith("답장 보냄(우편펭귄 초안, Aside가 보냄)"));
    expect(sentLog).toMatchObject({ direction: "outbound", kind: "message", channel: "email", actor: "slack:UASIDE" });
  });

  it("Aside가 못 보냄이라고 하면 초안으로 돌아가 다시 넘길 수 있다", async () => {
    const { deps, posts, drain } = await setup();
    await say(deps, { text: "목록", ts: "310.0" });
    await say(deps, { text: "1 초안", threadTs: "310.0" });
    await drain();
    await say(deps, { text: "보내", threadTs: "310.0" });
    expect(await say(deps, { user: ASIDE, aside: true, text: "못 보냄: 로그인 풀림", threadTs: "310.0" })).toBe("aside-failed");
    expect(posts.at(-1)!.text).toContain("로그인 풀림");
    expect(await say(deps, { text: "보내", threadTs: "310.0" })).toBe("send");
    expect(posts.at(-1)!.text.startsWith("[보내 주세요]")).toBe(true);
  });

  it("맥 워커가 꺼져 있으면 초안 요청은 대기로 남고, 다른 명령은 그대로 돈다", async () => {
    const { deps, posts, repo, writeDraft } = await setup();
    await say(deps, { text: "목록", ts: "315.0" });
    await say(deps, { text: "1 초안", threadTs: "315.0" });
    expect(posts.at(-1)!.text).toBe(DRAFTING_LINE);
    expect(await say(deps, { text: "1 허락", threadTs: "315.0" })).toBe("status");
    expect(posts.at(-1)!.text).toBe("1번 일미터 상태를 허락으로 바꿨어요.");
    expect((await repo.listJobs({ type: PENGUIN_DRAFT_JOB })).map((j) => j.status)).toEqual(["queued"]);
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it("보낼 곳이 없으면 큐에 넣지 않고 바로 알린다", async () => {
    const { deps, posts, repo } = await setup();
    await say(deps, { text: "목록", ts: "316.0" });
    const graph = (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;
    graph.participants.push({ id: "pt_none", exhibitorId: "ex_il", exhibitionId: "exh_missing", displayName: "없는 곳" });
    await deps.store.saveList(CH, "316.1", [{ no: 1, participantId: "pt_none", exhibitionId: "exh_missing", name: "없는 곳", exhibitionName: "?" }]);
    await say(deps, { text: "1 초안", threadTs: "316.1" });
    expect(posts.at(-1)!.text).toBe("그 박람회를 찾지 못했어요.");
    expect(await repo.listJobs({ type: PENGUIN_DRAFT_JOB })).toEqual([]);
  });

  it("Aside id가 없으면 넘기지 않는다", async () => {
    const { deps, posts, drain } = await setup({ asideUserId: null });
    await say(deps, { text: "목록", ts: "320.0" });
    await say(deps, { text: "1 초안", threadTs: "320.0" });
    await drain();
    await say(deps, { text: "보내", threadTs: "320.0" });
    expect(posts.at(-1)!.text).toContain("SLACK_APPROVER_USER_IDS");
  });

  it("버튼: 승인자만, [보내 주세요]는 넘기는 글을 스레드에 올리고 버튼 줄을 걷는다, [버리기]는 버린다", async () => {
    const { deps, posts, drain } = await setup();
    await say(deps, { text: "목록", ts: "330.0" });
    await say(deps, { text: "1 초안", threadTs: "330.0" });
    await drain();
    const draftPost = posts.at(-1)!;
    const draftId = (draftPost.blocks!.at(-1) as { elements: { value: string }[] }).elements[0].value;
    const base = {
      draftId,
      approvers: deps.approvers,
      message: { text: draftPost.text, blocks: draftPost.blocks },
      channel: CH,
      nowMs: deps.nowMs,
      store: deps.store,
      asideUserId: ASIDE,
      post: deps.post,
    };
    expect(await handlePenguinButton({ ...base, actionId: PENGUIN_SEND, userId: "USTRANGER" })).toMatchObject({
      response_type: "ephemeral",
      text: expect.stringContaining("승인자만"),
    });
    const r = (await handlePenguinButton({ ...base, actionId: PENGUIN_SEND, userId: TED })) as { blocks: { type: string }[] };
    expect(r.blocks.some((b) => b.type === "actions")).toBe(false);
    expect(JSON.stringify(r.blocks)).toContain("Aside에 넘김(<@UTED>");
    expect(posts.at(-1)!.text.startsWith("[보내 주세요] <@UASIDE>")).toBe(true);
    expect(posts.at(-1)!.threadTs).toBe("330.0");
    expect(await handlePenguinButton({ ...base, actionId: PENGUIN_DISCARD, userId: TED })).toMatchObject({
      text: expect.stringContaining("처리됨"),
    });
  });

  it("슬랙과 관리자가 거의 같이 눌러도 먼저 차지한 쪽만 처리하고 글을 올린다(진 쪽은 처리됨)", async () => {
    const { deps, posts, drain } = await setup();
    await say(deps, { text: "목록", ts: "340.0" });
    await say(deps, { text: "1 초안", threadTs: "340.0" });
    await drain();
    const draftPost = posts.at(-1)!;
    const draftId = (draftPost.blocks!.at(-1) as { elements: { value: string }[] }).elements[0].value;
    const before = posts.length;
    const base = {
      draftId,
      approvers: deps.approvers,
      message: { text: draftPost.text, blocks: draftPost.blocks },
      channel: CH,
      nowMs: deps.nowMs,
      store: deps.store,
      asideUserId: ASIDE,
      post: deps.post,
      userId: TED,
    };
    // 둘 다 getDraft에서 draft를 본 뒤 차지하러 간다. 보내기와 버리기가 겨뤄도, 보내기끼리 겨뤄도 하나만 이긴다.
    const [a, b] = await Promise.all([
      decidePenguinDraft({ ...base, actionId: PENGUIN_SEND }),
      decidePenguinDraft({ ...base, actionId: PENGUIN_DISCARD }),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(["lost", "won"]);
    const loser = a.outcome === "lost" ? a : b;
    expect(loser.response).toMatchObject({ text: expect.stringContaining("처리됨") });
    const winnerSent = a.outcome === "won";
    expect(posts.length - before).toBe(winnerSent ? 1 : 0);
    expect((await deps.store.getDraft(draftId))!.status).toBe(winnerSent ? "handed" : "discarded");

    // 이미 처리된 뒤에 다시 보내도 글을 올리지 않는다.
    const again = await decidePenguinDraft({ ...base, actionId: PENGUIN_SEND });
    expect(again.outcome).toBe("lost");
    expect(posts.length - before).toBe(winnerSent ? 1 : 0);
  });

  it("넘기는 글 올리기가 실패하면 다시 검토 중으로 돌린다", async () => {
    const { deps, posts, drain } = await setup();
    await say(deps, { text: "목록", ts: "350.0" });
    await say(deps, { text: "1 초안", threadTs: "350.0" });
    await drain();
    const draftPost = posts.at(-1)!;
    const draftId = (draftPost.blocks!.at(-1) as { elements: { value: string }[] }).elements[0].value;
    await expect(
      decidePenguinDraft({
        draftId,
        approvers: deps.approvers,
        message: undefined,
        channel: CH,
        nowMs: deps.nowMs,
        store: deps.store,
        asideUserId: ASIDE,
        post: async () => Promise.reject(new Error("슬랙 500")),
        userId: TED,
        actionId: PENGUIN_SEND,
      }),
    ).rejects.toThrow("슬랙 500");
    expect((await deps.store.getDraft(draftId))!.status).toBe("draft");
  });
});

describe("Aside 새 연락", () => {
  const INSTA = "[새 연락]\n종류: 인스타\n보낸 곳: @d_yodada\n---\n네 소개해 주셔도 괜찮아요. 사진은 피드에서 골라 쓰세요.";

  it("보낸 곳으로 브랜드를 찾아 현황판에 받은 연락을 남기고, 그 스레드에서 `초안`으로 이어 간다", async () => {
    const { deps, posts, repo, writeDraft, drain } = await setup();
    expect(await say(deps, { user: ASIDE, aside: true, text: INSTA, ts: "400.0" })).toBe("aside-inbound");
    expect(posts.at(-1)!.text).toBe("들요다(2026 마곡리빙마켓) 줄에 받은 인스타로 기록했어요. 이 스레드에 `초안`이라고 쓰시면 답장 초안을 써요.");
    const st = await logsOf(repo, "pt_dy");
    expect(st.view.status).toBe("replied");
    expect(st.logs.some((l) => l.direction === "inbound" && l.summary.includes("인스타: 네 소개해 주셔도 괜찮아요."))).toBe(true);

    expect(await say(deps, { text: "초안", threadTs: "400.0" })).toBe("draft");
    // 받은 글 원문은 job payload에 넣지 않는다(워커가 펭귄 표에서 다시 읽는다).
    const [queued] = await repo.listJobs({ type: PENGUIN_DRAFT_JOB });
    expect(JSON.stringify(queued.payload)).not.toContain("사진은 피드에서");
    await drain();
    const prompt = (writeDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(prompt).toContain("받는 곳: 인스타 DM @d_yodada");
    expect(prompt).toContain("사진은 피드에서 골라 쓰세요.");
  });

  it("`답: 필요 없음`이면 상태를 바꾸지 않고 아침 목록에도 넣지 않는다(2026-12-28 Ted)", async () => {
    const { deps, posts, repo } = await setup();
    const ACK = "[새 연락]\n종류: 인스타\n보낸 곳: @d_yodada\n답: 필요 없음\n---\n감사합니다! 잘 봤어요";
    expect(await say(deps, { user: ASIDE, aside: true, text: ACK, ts: "410.0" })).toBe("aside-inbound");
    expect(posts.at(-1)!.text).toBe("들요다(2026 마곡리빙마켓) 줄에 답할 필요 없는 인스타로 기록했어요. 상태는 그대로예요.");
    const st = await logsOf(repo, "pt_dy");
    expect(st.view.status).toBe("sent");
    expect(
      st.logs.some((l) => l.direction === "inbound" && l.kind === "thanks" && l.summary.includes("답할 필요 없는 연락 받음: 인스타: 감사합니다! 잘 봤어요")),
    ).toBe(true);
    await say(deps, { text: "목록" });
    expect(posts.at(-1)!.text).not.toContain("들요다");
  });

  it("못 찾으면 기록하지 않고 알린다, 형식이 틀리면 무엇이 빠졌는지 알린다", async () => {
    const { deps, posts } = await setup();
    expect(await say(deps, { user: ASIDE, aside: true, text: INSTA.replace("@d_yodada", "@nobody") })).toBe("aside-inbound-rejected");
    expect(posts.at(-1)!.text).toContain("찾지 못했어요");
    expect(await say(deps, { user: ASIDE, aside: true, text: "[새 연락]\n종류: 인스타\n---\n글" })).toBe("aside-inbound-rejected");
    expect(posts.at(-1)!.text).toContain("@인스타계정");
  });

  it("현황판에 없는 메일(브랜드 칸 없음)은 VOC 메일 후보로 두고 현황판에는 남기지 않는다(PRD 인터뷰 16)", async () => {
    const { deps, posts, repo } = await setup();
    const MAIL = "[새 연락]\n종류: 메일\n보낸 곳: visitor@example.com\n제목: 앱 문의\n---\n지도가 안 열려요.";
    expect(await say(deps, { user: ASIDE, aside: true, text: MAIL, ts: "500.0" })).toBe("aside-inbound-voc");
    expect(posts.at(-1)!.text).toBe(VOC_MAIL_REPLY);
    const [m] = (await repo.listUncheckedVocMail(5)) as VocMail[];
    expect(m).toMatchObject({ sender: "visitor@example.com", subject: "앱 문의", body: "지도가 안 열려요.", ts: "500.0" });
    // 같은 글이 다시 와도 한 줄
    expect(await say(deps, { user: ASIDE, aside: true, text: MAIL, ts: "500.0" })).toBe("aside-inbound-voc");
    expect(await repo.listUncheckedVocMail(5)).toHaveLength(1);
  });

  it("브랜드 칸을 적은 메일이 현황판에 없으면 예전처럼 되묻는다", async () => {
    const { deps, posts, repo } = await setup();
    const MAIL = "[새 연락]\n종류: 메일\n보낸 곳: new@brand.kr\n브랜드: 모르는브랜드\n---\n사진 보내 드려요.";
    expect(await say(deps, { user: ASIDE, aside: true, text: MAIL })).toBe("aside-inbound-rejected");
    expect(posts.at(-1)!.text).toContain("찾지 못했어요");
    expect(await repo.listUncheckedVocMail(5)).toEqual([]);
  });

  it("머리말 없는 글은 Aside 글이 아니다(승인자가 아니면 무시)", async () => {
    const { deps, posts } = await setup();
    expect(await say(deps, { user: ASIDE, text: "목록" })).toBe("ignored-speaker");
    expect(posts).toEqual([]);
  });

  it("[Aside] 글이 형식 밖이면 승인자 계정이어도 명령이나 대화로 넘기지 않는다(서로 답하며 돌지 않게)", async () => {
    const { deps, posts, repo } = await setup();
    deps.approvers = [TED, ASIDE];
    expect(await say(deps, { user: ASIDE, aside: true, text: "메일 두 통 확인했어요" })).toBe("ignored-speaker");
    expect(await say(deps, { user: ASIDE, aside: true, text: "목록" })).toBe("ignored-speaker");
    expect(await say(deps, { user: ASIDE, aside: true, text: "고마워요", threadTs: "300.0" })).toBe("ignored-speaker");
    expect(posts).toEqual([]);
    expect(posts.some((p) => p.text === CHAT_ACK_LINE)).toBe(false);
    expect(await repo.listJobs({ type: PENGUIN_CHAT_JOB })).toEqual([]);
  });
});

describe("Aside가 Ted 계정으로 쓸 때(2026-12-22)", () => {
  it("[Aside] 글만 형식으로 읽고, 머리말 없는 Ted 글은 명령으로 읽는다", async () => {
    const { deps, posts } = await setup();
    deps.asideUserId = TED;
    expect(await say(deps, { user: TED, aside: true, text: "목록" })).toBe("ignored-speaker");
    expect(posts).toEqual([]);
    expect(await say(deps, { user: TED, text: "목록" })).not.toBe("ignored-speaker");
    expect(posts.length).toBeGreaterThan(0);
  });
});

describe("아침 한 통", () => {
  it("답 안 한 연락을 올리고, 그 글 스레드에서 같은 번호로 이어 쓴다", async () => {
    const { deps, posts } = await setup();
    const sent: string[] = [];
    const r = await runPenguinMorning({
      repo: deps.repo,
      store: deps.store,
      today: TODAY,
      post: async ({ text }) => {
        sent.push(text);
        return { channel: CH, ts: "500.0" };
      },
    });
    expect(r).toEqual({ count: 1, posted: true, repeated: false });
    expect(sent[0].split("\n")[0]).toBe("오늘 아침 답 안 한 연락 1건이에요.");
    expect(await say(deps, { text: "1 거절", threadTs: "500.0" })).toBe("status");
    expect(posts.at(-1)!.text).toBe("1번 일미터 상태를 거절로 바꿨어요.");
  });

  it("지난 목록과 같은 출전들이면 한 줄만 올린다. `목록`은 전체를 그대로 보여 준다(2026-12-28 Ted)", async () => {
    const { deps, posts } = await setup();
    const sent: string[] = [];
    let ts = 600;
    const run = () =>
      runPenguinMorning({
        repo: deps.repo,
        store: deps.store,
        today: TODAY,
        channel: CH,
        post: async ({ text }) => {
          sent.push(text);
          return { channel: CH, ts: `${++ts}.0` };
        },
      });
    expect(await run()).toEqual({ count: 1, posted: true, repeated: false });
    expect(await run()).toEqual({ count: 1, posted: true, repeated: true });
    expect(sent[1]).toBe("오늘 아침 답 안 한 연락은 지난 목록과 같은 1건이에요. `목록`으로 다시 볼 수 있어요.");
    // 한 줄 글 스레드에서도 같은 번호로 이어진다.
    expect(await say(deps, { text: "1 거절", threadTs: "602.0" })).toBe("status");
    expect(posts.at(-1)!.text).toBe("1번 일미터 상태를 거절로 바꿨어요.");
    await say(deps, { text: "목록" });
    expect(posts.at(-1)!.text).toBe("답 안 한 연락이 없어요.");
  });

  it("목록이 바뀌면 다시 전체를 올린다", async () => {
    const { deps, repo } = await setup();
    const sent: string[] = [];
    const run = () =>
      runPenguinMorning({
        repo: deps.repo,
        store: deps.store,
        today: TODAY,
        channel: CH,
        post: async ({ text }) => {
          sent.push(text);
          return { channel: CH, ts: `${700 + sent.length}.0` };
        },
      });
    await run();
    await act(repo, "pt_dy", { type: "received", kind: "edit-request", note: "소개 글 고쳐 주세요" });
    expect(await run()).toEqual({ count: 2, posted: true, repeated: false });
    expect(sent[1].split("\n")[0]).toBe("오늘 아침 답 안 한 연락 2건이에요.");
  });
});
