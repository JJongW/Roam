import "server-only";
// 초안 대기열. Vercel(/api/slack/events)이 넣고 맥 워커(worker/penguin.ts)가 집어 claude -p로 쓴다.
// 설계: docs/decisions/2026-12-02_우편펭귄-대화.md "초안(맥의 claude -p)"
//
// 표는 워커 잡 큐 job(0052)을 그대로 쓴다(type = "penguin_draft"). 마이그레이션이 없다.
//  - 집기는 claim_job RPC(for update skip locked)라 원자적이다. 같은 요청을 두 번 처리하지 않는다.
//  - 다시 하기는 job의 attempts, max_attempts, run_after가 맡는다(finishJob).
//  - 상시 워커(kr.roam.worker)는 WORKER_TYPES로 자기 종류만 집어 이 잡을 건드리지 않는다.
// payload에는 참조(출전 id, 스레드, 초안 id)와 Ted가 쓴 고칠 지시만 둔다. 받은 글 원문과 메일 주소는
// 펭귄 표(0080, RLS)에만 있고 워커가 집은 뒤 다시 읽는다(context.ts).
import { z } from "zod";
import type { Repository } from "@/lib/repositories/types";
import type { Job } from "@/lib/types";
import { checkDraft } from "./check";
import { DraftUnavailableError, type DraftWriter } from "./claude";
import { buildDraftContext, type ContextDeps } from "./context";
import { draftMessage } from "./format";
import { draftUserPrompt, reviseUserPrompt } from "./prompt";
import type { PenguinStore } from "./store";

export const PENGUIN_DRAFT_JOB = "penguin_draft";
/** 처음 한 번 + 다시 두 번. job.max_attempts로 들어간다. */
export const PENGUIN_JOB_MAX_ATTEMPTS = 3;
/** 다시 하기 전 쉬는 시간(시도 횟수 × 이 값). 빠른 답이 필요해 짧게 둔다. */
export const PENGUIN_RETRY_BASE_MS = 15_000;
/** Vercel이 큐에 넣고 바로 스레드에 다는 한 줄. */
export const DRAFTING_LINE = "초안 쓰는 중이에요.";

const base = {
  channel: z.string().min(1),
  threadTs: z.string().min(1),
  requestedBy: z.string().min(1),
};

export const penguinJobSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("draft"),
    ...base,
    participantId: z.string().min(1),
    exhibitionId: z.string().min(1),
    listNo: z.number().int().nullable(),
  }),
  z.object({
    mode: z.literal("revise"),
    ...base,
    draftId: z.string().min(1),
    instruction: z.string().min(1).max(500),
  }),
]);

export type PenguinJob = z.infer<typeof penguinJobSchema>;

/**
 * 대화 읽기 잡(2026-12-02 Ted, 결정 1-A 대체). 명령으로 안 읽힌 말을 맥 워커가 claude -p로 읽어 의도를 고른다(chat.ts).
 * payload에는 사람이 쓴 그 한 줄과 스레드 참조만 둔다. 목록, 초안, 최근 대화는 워커가 집은 뒤 읽는다.
 */
export const PENGUIN_CHAT_JOB = "penguin_chat";

export const penguinChatJobSchema = z.object({
  channel: z.string().min(1),
  /** 사람이 쓴 글의 스레드(채널 글이면 null). */
  threadTs: z.string().min(1).nullable(),
  /** 사람이 쓴 글의 ts. 답은 threadTs ?? messageTs 스레드에 단다. */
  messageTs: z.string().min(1),
  requestedBy: z.string().min(1),
  text: z.string().min(1).max(1000),
  /** Vercel이 바로 단 "잠깐만요, 읽어 볼게요." 글. 워커의 첫 답이 이 글을 바꾼다. */
  ackTs: z.string().min(1).nullable(),
});

export type PenguinChatJob = z.infer<typeof penguinChatJobSchema>;

/** 대화 잡은 다시 하지 않는다. 늦게 온 답은 대화를 헷갈리게 해서, 실패하면 그 자리에 다시 써 달라고 한다. */
export async function enqueuePenguinChatJob(repo: Pick<Repository, "enqueueJob">, job: PenguinChatJob): Promise<Job> {
  return repo.enqueueJob({ type: PENGUIN_CHAT_JOB, payload: job, maxAttempts: 1 });
}

export async function enqueuePenguinJob(repo: Pick<Repository, "enqueueJob">, job: PenguinJob): Promise<Job> {
  return repo.enqueueJob({ type: PENGUIN_DRAFT_JOB, payload: job, maxAttempts: PENGUIN_JOB_MAX_ATTEMPTS });
}

export interface PenguinJobDeps extends ContextDeps {
  store: PenguinStore;
  post: (input: { channel: string; threadTs: string; text: string; blocks?: unknown[] }) => Promise<{ ts: string }>;
  writeDraft: DraftWriter;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type JobOutcome = "drafted" | "revised" | "skipped" | "retry" | "failed";

/** 사람에게 보일 이유. 우리가 만든 이유(DraftUnavailableError)만 그대로 쓰고, 나머지는 뭉뚱그린다(내부 오류 문구가 새지 않게). */
function reasonOf(e: unknown): string {
  if (e instanceof DraftUnavailableError) return e.message;
  return "처리 중 오류";
}

/** 집은 잡 하나를 끝까지 처리하고 finishJob까지 부른다. 던지지 않는다. */
export async function runPenguinJob(job: Job, deps: PenguinJobDeps): Promise<JobOutcome> {
  const log = deps.log ?? (() => {});
  const parsed = penguinJobSchema.safeParse(job.payload);
  if (!parsed.success) {
    // 스레드를 모르니 슬랙엔 못 남긴다. finishJob이 남은 횟수만큼 다시 넣지만 매번 여기서 끝나 곧 failed가 된다.
    log("잡 모양이 틀림", { jobId: job.id });
    await deps.repo.finishJob(job.id, { ok: false, error: "payload 모양이 틀림", retryAfterMs: 0 });
    return "failed";
  }
  const p = parsed.data;
  try {
    const r = p.mode === "draft" ? await draft(p, deps) : await revise(p, deps);
    await deps.repo.finishJob(job.id, { ok: true, result: r.result });
    return r.outcome;
  } catch (e) {
    const reason = reasonOf(e);
    log("초안 실패", { jobId: job.id, attempt: job.attempts, max: job.maxAttempts, reason, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    const last = job.attempts >= job.maxAttempts;
    if (last) {
      await deps.post({ channel: p.channel, threadTs: p.threadTs, text: `초안을 못 썼어요(${reason}).` }).catch((err) =>
        log("실패 알림을 못 올림", { jobId: job.id, error: err instanceof Error ? err.message : String(err) }),
      );
    }
    await deps.repo.finishJob(job.id, { ok: false, error: reason, retryAfterMs: PENGUIN_RETRY_BASE_MS * job.attempts });
    return last ? "failed" : "retry";
  }
}

type Done = { outcome: JobOutcome; result: Record<string, unknown> };

async function draft(p: Extract<PenguinJob, { mode: "draft" }>, deps: PenguinJobDeps): Promise<Done> {
  const c = await buildDraftContext(p.participantId, p.exhibitionId, deps);
  if (typeof c === "string") {
    // 큐에서 기다리는 사이 현황판이 바뀌었다. 다시 해도 같으니 이유를 남기고 끝낸다.
    await deps.post({ channel: p.channel, threadTs: p.threadTs, text: `초안을 못 썼어요(${c.replace(/\.$/, "")}).` });
    return { outcome: "skipped", result: { skipped: c } };
  }
  const body = await deps.writeDraft(draftUserPrompt(c.ctx));
  const warnings = checkDraft(body, c.protectedTerms);
  const row = await deps.store.createDraft({
    channel: p.channel,
    threadTs: p.threadTs,
    listNo: p.listNo,
    participantId: p.participantId,
    exhibitionId: p.exhibitionId,
    brand: c.ctx.brand,
    kind: c.kind,
    recipient: c.recipient,
    subject: c.subject,
    body,
    warnings,
    createdBy: `slack:${p.requestedBy}`,
  });
  const m = draftMessage({ id: row.id, no: p.listNo, brand: row.brand, kind: row.kind, recipient: row.recipient, body, warnings });
  const posted = await deps.post({ channel: p.channel, threadTs: p.threadTs, text: m.text, blocks: m.blocks });
  await deps.store.updateDraft(row.id, { messageTs: posted.ts });
  return { outcome: "drafted", result: { draftId: row.id } };
}

async function revise(p: Extract<PenguinJob, { mode: "revise" }>, deps: PenguinJobDeps): Promise<Done> {
  const current = await deps.store.getDraft(p.draftId);
  if (!current || current.status !== "draft") {
    // 기다리는 사이 넘기거나 버렸다. 고친 초안이 넘긴 것과 달라지면 안 되니 고치지 않는다.
    await deps.post({ channel: p.channel, threadTs: p.threadTs, text: "이미 넘기거나 버린 초안이라 고치지 않았어요." });
    return { outcome: "skipped", result: { skipped: current ? current.status : "no-draft" } };
  }
  const c = await buildDraftContext(current.participantId, current.exhibitionId, deps);
  if (typeof c === "string") {
    await deps.post({ channel: p.channel, threadTs: p.threadTs, text: `초안을 못 썼어요(${c.replace(/\.$/, "")}).` });
    return { outcome: "skipped", result: { skipped: c } };
  }
  // 받는 곳은 첫 초안 그대로(고치는 사이 바뀌지 않게). 지난 초안은 집은 지금의 본문(먼저 들어온 고치기가 반영된 것).
  const ctx = { ...c.ctx, kind: current.kind, recipient: current.recipient };
  const body = await deps.writeDraft(reviseUserPrompt(ctx, current.body, p.instruction));
  const warnings = checkDraft(body, c.protectedTerms);
  await deps.store.updateDraft(current.id, { body, warnings });
  const m = draftMessage({
    id: current.id,
    no: current.listNo,
    brand: current.brand,
    kind: current.kind,
    recipient: current.recipient,
    body,
    warnings,
    revised: true,
  });
  const posted = await deps.post({ channel: p.channel, threadTs: p.threadTs, text: m.text, blocks: m.blocks });
  await deps.store.updateDraft(current.id, { messageTs: posted.ts });
  return { outcome: "revised", result: { draftId: current.id } };
}
