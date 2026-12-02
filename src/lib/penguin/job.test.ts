import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import { planContactAction } from "@/lib/brands/contact-actions";
import type { ContactAction } from "@/lib/schemas";
import type { ExhibitorGraph, Job } from "@/lib/types";
import { DraftUnavailableError, type DraftWriter } from "./claude";
import { enqueuePenguinJob, PENGUIN_DRAFT_JOB, PENGUIN_JOB_MAX_ATTEMPTS, runPenguinJob, type PenguinJob } from "./job";
import { createMemoryPenguinStore } from "./store";
import type { PostInput } from "./handle";

const TODAY = "2026-09-20";
const FAIR = "exh_magok_livingmarket_2026";
const CH = "C0YEONRAK1";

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

async function setup(writeDraft: DraftWriter) {
  const repo = new MockRepository();
  await repo.loadExhibitorGraph();
  const graph = (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;
  graph.exhibitors.push({ id: "ex_il", canonicalName: "일미터" });
  graph.participants.push({ id: "pt_il", exhibitorId: "ex_il", exhibitionId: FAIR, displayName: "일미터" });
  await act(repo, "pt_il", { type: "mark-sent" }, "hello@ilmeter.kr");
  await act(repo, "pt_il", { type: "received", kind: "message", note: "사진 두 장 보내 드릴게요" });
  const posts: PostInput[] = [];
  let n = 0;
  const store = createMemoryPenguinStore();
  const deps = {
    repo,
    store,
    today: TODAY,
    writeDraft,
    post: async (p: PostInput) => {
      posts.push(p);
      return { ts: `900.${++n}` };
    },
  };
  /** 다시 하기 백오프(run_after)를 건너뛰고 바로 집는다. */
  const claimNow = async (): Promise<Job | null> => {
    for (const j of await repo.listJobs({ type: PENGUIN_DRAFT_JOB })) j.runAfter = new Date(0).toISOString();
    return repo.claimJob("test", [PENGUIN_DRAFT_JOB]);
  };
  return { repo, store, deps, posts, claimNow };
}

const DRAFT: PenguinJob = { mode: "draft", channel: CH, threadTs: "300.0", requestedBy: "UTED", participantId: "pt_il", exhibitionId: FAIR, listNo: 1 };

describe("대기열에 넣기와 집어 오기", () => {
  it("penguin_draft 종류로 세 번까지 넣고, 펭귄 종류만 한 번 집힌다", async () => {
    const { repo } = await setup(vi.fn());
    await repo.enqueueJob({ type: "enrichment_draft", payload: {} });
    const job = await enqueuePenguinJob(repo, DRAFT);
    expect(job).toMatchObject({ type: PENGUIN_DRAFT_JOB, status: "queued", maxAttempts: PENGUIN_JOB_MAX_ATTEMPTS, payload: DRAFT });
    const claimed = await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]);
    expect(claimed).toMatchObject({ id: job.id, status: "running", attempts: 1, claimedBy: "mac" });
    // 이미 집은 잡은 다시 집히지 않고, 다른 종류는 펭귄 워커가 집지 않는다.
    expect(await repo.claimJob("mac", [PENGUIN_DRAFT_JOB])).toBeNull();
    expect((await repo.listJobs({ type: "enrichment_draft" }))[0].status).toBe("queued");
  });
});

describe("초안 잡 처리", () => {
  it("초안을 쓰고 검사해 버튼과 함께 스레드에 올리고 잡을 끝낸다", async () => {
    const writeDraft = vi.fn<DraftWriter>(async () => "안녕하세요! 일미터님!\n사진·글 감사합니다.");
    const { repo, store, deps, posts } = await setup(writeDraft);
    await enqueuePenguinJob(repo, DRAFT);
    const job = (await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]))!;
    expect(await runPenguinJob(job, deps)).toBe("drafted");
    expect(writeDraft.mock.calls[0][0]).toContain("받는 곳: 메일 hello@ilmeter.kr");
    expect(posts).toHaveLength(1);
    expect(posts[0].text).toContain("1번 일미터 답장 초안이에요.");
    expect(posts[0].text).toContain("주의: 가운뎃점(·)이 들어 있어요");
    expect(posts[0].threadTs).toBe("300.0");
    const draft = await store.latestDraftInThread(CH, "300.0", ["draft"]);
    expect(draft).toMatchObject({ messageTs: "900.1", createdBy: "slack:UTED", listNo: 1 });
    expect((await repo.listJobs({ type: PENGUIN_DRAFT_JOB }))[0]).toMatchObject({ status: "done", result: { draftId: draft!.id } });
  });

  it("실패하면 다시 하고(스레드엔 안 남김), 세 번째에 되면 초안 하나만 올린다", async () => {
    const writeDraft = vi
      .fn<DraftWriter>()
      .mockRejectedValueOnce(new DraftUnavailableError("120초 안에 답이 없었어요"))
      .mockRejectedValueOnce(new DraftUnavailableError("claude가 실패했어요(종료 코드 1)"))
      .mockResolvedValueOnce("안녕하세요. 답장 드립니다.");
    const { repo, deps, posts, claimNow } = await setup(writeDraft);
    await enqueuePenguinJob(repo, DRAFT);
    expect(await runPenguinJob((await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]))!, deps)).toBe("retry");
    const [afterOne] = await repo.listJobs({ type: PENGUIN_DRAFT_JOB });
    expect(afterOne).toMatchObject({ status: "queued", attempts: 1, lastError: "120초 안에 답이 없었어요" });
    // 백오프 중에는 집히지 않는다.
    expect(await repo.claimJob("mac", [PENGUIN_DRAFT_JOB])).toBeNull();
    expect(posts).toEqual([]);
    expect(await runPenguinJob((await claimNow())!, deps)).toBe("retry");
    expect(await runPenguinJob((await claimNow())!, deps)).toBe("drafted");
    expect(writeDraft).toHaveBeenCalledTimes(3);
    expect(posts).toHaveLength(1);
    expect(posts[0].text).toContain("답장 초안이에요");
  });

  it("세 번 다 실패하면 스레드에 이유를 남기고 실패로 둔다", async () => {
    const writeDraft = vi.fn<DraftWriter>(async () => {
      throw new DraftUnavailableError("120초 안에 답이 없었어요");
    });
    const { repo, deps, posts, claimNow } = await setup(writeDraft);
    await enqueuePenguinJob(repo, DRAFT);
    const outcomes = [];
    for (let job = await claimNow(); job; job = await claimNow()) outcomes.push(await runPenguinJob(job, deps));
    expect(outcomes).toEqual(["retry", "retry", "failed"]);
    expect(posts).toEqual([{ channel: CH, threadTs: "300.0", text: "초안을 못 썼어요(120초 안에 답이 없었어요)." }]);
    expect((await repo.listJobs({ type: PENGUIN_DRAFT_JOB }))[0]).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("우리가 만든 이유가 아닌 오류는 내용을 스레드에 내보내지 않는다", async () => {
    const writeDraft = vi.fn<DraftWriter>(async () => {
      throw new Error("connect ECONNREFUSED db.internal:5432 password=…");
    });
    const { repo, deps, posts, claimNow } = await setup(writeDraft);
    await enqueuePenguinJob(repo, DRAFT);
    for (let job = await claimNow(); job; job = await claimNow()) await runPenguinJob(job, deps);
    expect(posts.at(-1)!.text).toBe("초안을 못 썼어요(처리 중 오류).");
  });

  it("고치기: 집을 때의 초안 본문과 지시로 다시 쓰고, 기다리는 사이 넘긴 초안은 고치지 않는다", async () => {
    const writeDraft = vi.fn<DraftWriter>(async () => "안녕하세요. 짧게 고쳤습니다.");
    const { repo, store, deps, posts } = await setup(writeDraft);
    const draft = await store.createDraft({
      channel: CH,
      threadTs: "300.0",
      listNo: 1,
      participantId: "pt_il",
      exhibitionId: FAIR,
      brand: "일미터",
      kind: "email",
      recipient: "hello@ilmeter.kr",
      subject: null,
      body: "지난 초안 본문",
      warnings: [],
      createdBy: "slack:UTED",
    });
    const revise: PenguinJob = { mode: "revise", channel: CH, threadTs: "300.0", requestedBy: "UTED", draftId: draft.id, instruction: "더 짧게" };
    await enqueuePenguinJob(repo, revise);
    expect(await runPenguinJob((await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]))!, deps)).toBe("revised");
    expect(writeDraft.mock.calls[0][0]).toContain("지난 초안 본문");
    expect(writeDraft.mock.calls[0][0]).toContain("더 짧게");
    expect(posts.at(-1)!.text).toContain("답장 초안(고친 것)이에요");
    expect((await store.getDraft(draft.id))!.body).toBe("안녕하세요. 짧게 고쳤습니다.");

    await store.updateDraft(draft.id, { status: "handed" });
    await enqueuePenguinJob(repo, revise);
    expect(await runPenguinJob((await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]))!, deps)).toBe("skipped");
    expect(posts.at(-1)!.text).toBe("이미 넘기거나 버린 초안이라 고치지 않았어요.");
    expect(writeDraft).toHaveBeenCalledTimes(1);
  });

  it("payload 모양이 틀리면 claude를 부르지 않는다", async () => {
    const writeDraft = vi.fn<DraftWriter>();
    const { repo, deps, posts } = await setup(writeDraft);
    await repo.enqueueJob({ type: PENGUIN_DRAFT_JOB, payload: { mode: "draft", channel: CH } });
    expect(await runPenguinJob((await repo.claimJob("mac", [PENGUIN_DRAFT_JOB]))!, deps)).toBe("failed");
    expect(writeDraft).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
  });
});
