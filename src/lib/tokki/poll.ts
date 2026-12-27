// 달력토끼 읽기 한 회차: 새 박람회 추천안(제안), 추천안 스레드 답장 반영, 어드민에서 고친 제안을 메시지에 다시 그리기.
// 저장소, 슬랙, 시각, 상태 저장은 인자로 받는다(worker/tokki.ts가 맥에서 부르고, 테스트는 mock 저장소와 가짜 슬랙으로 돈다).
import { kstStamp } from "@/lib/slack/ack";
import type { SlackClient } from "@/lib/slack/client";
import { kstToday } from "./dates";
import { recommendTasks } from "./recipe";
import { parseReply, planReply, TOKKI_REPLY_HELP } from "./reply";
import { editedReply, type TokkiMessage } from "./format";
import { formatProposal } from "./plan-format";
import { planRows, renderPlanMessage, startPlan } from "./plan";
import { pickNewFairs, threadsToWatch, tsAfter, type TokkiPollState } from "./state";
import { defaultTemplate } from "./templates";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition, OpsTask, OpsTemplate } from "@/lib/types";

export interface PollDeps {
  repo: Repository;
  slack: Pick<SlackClient, "postMessage" | "updateMessage" | "replies">;
  nowMs: number;
  /** 슬랙 답장을 반영할 수 있는 사람(SLACK_APPROVER_USER_IDS). 비면 답장을 읽지 않는다. */
  approvers: string[];
  /** true면 DB를 고치지 않는다(보낼 메시지만 slack.postMessage로 — dry-run 클라이언트가 찍는다). */
  dryRun: boolean;
  /** 상태를 파일에 적는다. 한 걸음 끝날 때마다 부른다(중간에 죽어도 끝낸 것은 다시 하지 않게). */
  save: (state: TokkiPollState) => void;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

/** dry-run에서 DB 없이 제안 모양을 보이려고 만드는 가짜 행. */
function previewProposal(fair: Exhibition, templates: OpsTemplate[], today: string): TokkiMessage {
  const tpl = defaultTemplate(templates);
  const rec = tpl ? recommendTasks(fair, today, tpl.steps) : { tasks: [], skipped: [] };
  const tasks: OpsTask[] = rec.tasks.map((t, i) => ({
    id: `dry-${i + 1}`,
    title: t.title,
    dueOn: t.dueOn,
    exhibitionId: fair.id,
    assignee: t.assignee ?? null,
    status: "proposed",
    picked: true,
    source: "auto",
    recipeKey: t.recipeKey,
    slackTs: null,
    slackNo: i + 1,
    doneAt: null,
    doneBy: null,
    createdAt: "",
    updatedAt: "",
  }));
  return formatProposal({ fair, plan: { templateId: tpl?.id ?? null, skipped: rec.skipped.map((s) => s.title) }, templates, tasks });
}

/**
 * 0079 때 만들고 보내다 실패한 추천 할 일(마이그레이션이 확정으로 옮긴 것)에 번호를 붙인다.
 * 0079는 보낼 때 번호를 매겼다. 번호가 없으면 메시지에 실리지 않는다.
 */
async function numberLegacyRows(repo: Repository, fairId: string): Promise<void> {
  const rows = (await repo.listOpsTasks({ exhibitionId: fairId }))
    .filter((t) => t.source === "auto" && !t.slackTs && t.slackNo == null)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  for (const [i, t] of rows.entries()) await repo.updateOpsTask(t.id, { slackNo: i + 1 });
}

/**
 * 새 박람회 추천안. 0081부터는 제안(proposed)으로 올린다: 기본 틀로 제안을 만들고, 고르기가 달린 메시지를 보낸다.
 * 할 일(open)은 [확정] 뒤에 생긴다. 이미 슬랙에 올린 제안(slackTs)은 다시 올리지 않는다.
 * 어드민에서 먼저 틀을 골랐거나 확정했으면 그 제안을 그대로 올린다.
 */
export async function announceFair(deps: PollDeps, fair: Exhibition, state: TokkiPollState): Promise<void> {
  const { repo, slack } = deps;
  const today = kstToday(deps.nowMs);
  if (deps.dryRun) {
    const existing = await repo.getOpsFairPlan(fair.id);
    const msg = existing ? await renderPlanMessage(repo, fair, deps.nowMs) : previewProposal(fair, await repo.listOpsTemplates(), today);
    await slack.postMessage({ text: msg.text, blocks: msg.blocks });
    return;
  }
  const started = await startPlan(repo, fair, today);
  if (!started.ok) throw new Error(started.message);
  const plan = started.plan;
  if (plan.slackTs) {
    deps.log("추천안 건너뜀 — 이미 슬랙에 실린 박람회", { fair: fair.slug });
  } else {
    if (plan.status === "confirmed") await numberLegacyRows(repo, fair.id);
    const msg = await renderPlanMessage(repo, fair, deps.nowMs);
    const posted = await slack.postMessage({ text: msg.text, blocks: msg.blocks });
    const saved = await repo.saveOpsFairPlan(fair.id, { slackTs: posted.ts });
    // 스레드 답장이 메시지 ts로 줄을 찾는다.
    for (const t of await planRows(repo, fair.id)) if (!t.slackTs) await repo.updateOpsTask(t.id, { slackTs: posted.ts });
    state.threads[posted.ts] = {
      exhibitionId: fair.id,
      channel: posted.channel,
      postedOn: today,
      lastReplyTs: posted.ts,
      skipped: saved.skipped,
      renderedAt: saved.updatedAt,
    };
    deps.log("추천안 보냄", { fair: fair.slug, status: saved.status, ts: posted.ts });
  }
  state.fairIds.push(fair.id);
  deps.save(state);
}

/** 스레드 하나의 새 답장을 차례로 반영한다. 답장 하나를 끝낼 때마다 상태를 적는다. */
export async function readThread(deps: PollDeps, ts: string, state: TokkiPollState, fairs: Exhibition[]): Promise<void> {
  const { repo, slack } = deps;
  const today = kstToday(deps.nowMs);
  const thread = state.threads[ts];
  const messages = await slack.replies(thread.channel, ts);
  const fresh = messages
    .filter((m) => m.ts !== ts && !m.bot_id && tsAfter(m.ts, thread.lastReplyTs))
    .sort((a, b) => (tsAfter(a.ts, b.ts) ? 1 : -1));
  for (const m of fresh) {
    // 승인자 답장만 반영한다. 다른 사람 답장은 읽은 것으로만 적는다.
    if (m.user && deps.approvers.includes(m.user)) {
      const parsed = parseReply(m.text ?? "", today);
      if (!parsed.ok) {
        const what = parsed.line ? `못 알아들었어요: "${parsed.line}". ` : "못 알아들었어요. ";
        await slack.postMessage({ channel: thread.channel, threadTs: ts, text: `${what}${TOKKI_REPLY_HELP}` });
      } else {
        const rows = await repo.listOpsTasks({ slackTs: ts });
        const plan = planReply(parsed.commands, rows);
        if (!plan.ok) {
          await slack.postMessage({ channel: thread.channel, threadTs: ts, text: plan.message });
        } else if (!deps.dryRun) {
          // 확정 전 제안(0081)이면: 더한 줄도 제안으로, "빼기"는 지우지 않고 뺀 것으로 둔다(체크박스로 다시 넣을 수 있게).
          const proposing = thread.exhibitionId ? (await repo.getOpsFairPlan(thread.exhibitionId))?.status === "proposed" : false;
          const statusOf = new Map(rows.map((t) => [t.id, t.status]));
          for (const op of plan.ops) {
            if (op.kind === "update") await repo.updateOpsTask(op.taskId, { dueOn: op.dueOn }, `slack:${m.user}`);
            else if (op.kind === "assign") await repo.updateOpsTask(op.taskId, { assignee: op.assignee }, `slack:${m.user}`);
            else if (op.kind === "delete") {
              if (statusOf.get(op.taskId) === "proposed") await repo.updateOpsTask(op.taskId, { picked: false });
              else await repo.deleteOpsTask(op.taskId);
            } else
              await repo.createOpsTasks([
                {
                  title: op.title,
                  dueOn: op.dueOn,
                  exhibitionId: thread.exhibitionId,
                  source: "slack",
                  slackTs: ts,
                  slackNo: op.slackNo,
                  assignee: op.assignee,
                  ...(proposing ? { status: "proposed" as const, picked: true } : {}),
                },
              ]);
          }
          // 원 메시지를 지금 할 일로 다시 그리고, 스레드에 고친 것을 한 줄로 단다.
          const fair = fairs.find((f) => f.id === thread.exhibitionId);
          if (fair) {
            const msg = await renderPlanMessage(repo, fair, deps.nowMs, {
              editedNote: `${kstStamp(deps.nowMs)}에 스레드 답장으로 고쳤어요.`,
              skippedFallback: thread.skipped,
            });
            await slack.updateMessage({ channel: thread.channel, ts, text: msg.text, blocks: msg.blocks });
            const after = await repo.getOpsFairPlan(fair.id);
            if (after) thread.renderedAt = after.updatedAt;
          }
          await slack.postMessage({ channel: thread.channel, threadTs: ts, text: editedReply(plan.summary) });
          deps.log("스레드 반영", { ts, reply: m.ts, ops: plan.ops.length });
        }
      }
    }
    // 중간에 실패하면 던져서 여기 오지 않는다 — 그 답장부터 다음 회차에 다시 본다.
    thread.lastReplyTs = m.ts;
    deps.save(state);
  }
}

export async function runPoll(deps: PollDeps, state: TokkiPollState, fairs: Exhibition[]): Promise<TokkiPollState> {
  const today = kstToday(deps.nowMs);
  // ① 새 박람회. 끝난 박람회는 조용히 본 것으로만 적는다.
  const { announce, quiet } = pickNewFairs(fairs, state, today);
  if (quiet.length) {
    state.fairIds.push(...quiet);
    deps.save(state);
  }
  for (const id of announce) {
    const fair = fairs.find((f) => f.id === id)!;
    try {
      await announceFair(deps, fair, state);
    } catch (e) {
      // 0079 전이거나 보내기 실패. 본 것으로 적지 않아 다음 회차에 다시 한다.
      deps.log("추천안 실패", { fair: fair.slug, error: e instanceof Error ? e.message : String(e) });
    }
  }

  // ② 스레드 답장. 오래된 스레드는 기록에서 뺀다.
  const { watch, keep } = threadsToWatch(state, today);
  state.threads = keep;
  if (!deps.approvers.length) {
    deps.log("SLACK_APPROVER_USER_IDS 없음 — 스레드 답장을 반영하지 않아요");
  } else {
    for (const [ts] of watch) {
      try {
        await readThread(deps, ts, state, fairs);
      } catch (e) {
        deps.log("스레드 읽기 실패", { ts, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  // ③ 어드민에서 고친 제안을 슬랙 메시지에도. 서버엔 봇 토큰이 없어 여기(맥)서 다시 그린다.
  for (const [ts] of watch) {
    try {
      await syncThread(deps, ts, state, fairs);
    } catch (e) {
      deps.log("추천안 다시 그리기 실패", { ts, error: e instanceof Error ? e.message : String(e) });
    }
  }
  deps.save(state);
  return state;
}

/**
 * 제안(ops_fair_plan)이 마지막으로 그린 뒤 바뀌었으면 메시지를 다시 그린다(chat.update).
 * 제안은 틀 고르기, 넣기/빼기, 마감, 줄 더하기, 확정 때만 바뀐다. 확정 뒤 [완료]나 [미루기]는 제안을 건드리지 않아
 * 그 줄의 [되돌리기]를 지우지 않는다.
 * renderedAt이 없는 스레드(0081 전에 보낸 추천안)는 지금 시각만 적고 다시 그리지 않는다 — 옛 메시지를 한꺼번에 바꾸지 않게.
 */
export async function syncThread(deps: PollDeps, ts: string, state: TokkiPollState, fairs: Exhibition[]): Promise<void> {
  const thread = state.threads[ts];
  if (!thread?.exhibitionId) return;
  const plan = await deps.repo.getOpsFairPlan(thread.exhibitionId);
  if (!plan || plan.slackTs !== ts) return;
  if (!thread.renderedAt) {
    thread.renderedAt = plan.updatedAt;
    deps.save(state);
    return;
  }
  if (!(Date.parse(plan.updatedAt) > Date.parse(thread.renderedAt))) return;
  const fair = fairs.find((f) => f.id === thread.exhibitionId);
  if (!fair) return;
  const msg = await renderPlanMessage(deps.repo, fair, deps.nowMs, { skippedFallback: thread.skipped });
  await deps.slack.updateMessage({ channel: thread.channel, ts, text: msg.text, blocks: msg.blocks });
  if (deps.dryRun) return;
  thread.renderedAt = plan.updatedAt;
  deps.save(state);
  deps.log("추천안 다시 그림", { ts, status: plan.status });
}
