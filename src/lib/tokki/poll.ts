// 달력토끼 읽기 한 회차: 새 박람회 추천안과 추천안 스레드 답장 반영.
// 저장소, 슬랙, 시각, 상태 저장은 인자로 받는다(worker/tokki.ts가 맥에서 부르고, 테스트는 mock 저장소와 가짜 슬랙으로 돈다).
import { kstStamp } from "@/lib/slack/ack";
import type { SlackClient } from "@/lib/slack/client";
import { kstToday } from "./dates";
import { recommendTasks } from "./recipe";
import { parseReply, planReply, TOKKI_REPLY_HELP } from "./reply";
import { editedReply, formatRecommendation } from "./format";
import { pickNewFairs, threadsToWatch, tsAfter, type TokkiPollState } from "./state";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition, OpsTask } from "@/lib/types";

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

/** dry-run에서 DB 없이 추천안 모양을 보이려고 만드는 가짜 행. */
function previewTasks(fair: Exhibition, rec: ReturnType<typeof recommendTasks>): OpsTask[] {
  return rec.tasks.map((t, i) => ({
    id: `dry-${i + 1}`,
    title: t.title,
    dueOn: t.dueOn,
    exhibitionId: fair.id,
    assignee: null,
    status: "open",
    source: "auto",
    recipeKey: t.recipeKey,
    slackTs: null,
    slackNo: i + 1,
    doneAt: null,
    doneBy: null,
    createdAt: "",
    updatedAt: "",
  }));
}

export async function announceFair(deps: PollDeps, fair: Exhibition, state: TokkiPollState): Promise<void> {
  const { repo, slack } = deps;
  const today = kstToday(deps.nowMs);
  const rec = recommendTasks(fair, today);
  if (deps.dryRun) {
    const msg = formatRecommendation({ fair, tasks: previewTasks(fair, rec), skipped: rec.skipped, today });
    await slack.postMessage({ text: msg.text, blocks: msg.blocks });
    return;
  }
  await repo.createOpsTasks(rec.tasks);
  // 이번에 만든 것만이 아니라 아직 슬랙에 안 실린 추천 전부. 지난번에 만들고 보내다 죽었어도 여기서 이어 보낸다.
  const pending = (await repo.listOpsTasks({ exhibitionId: fair.id })).filter((t) => t.source === "auto" && !t.slackTs);
  if (pending.length) {
    pending.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    const numbered = pending.map((t, i) => ({ ...t, slackNo: i + 1 }));
    const msg = formatRecommendation({ fair, tasks: numbered, skipped: rec.skipped, today });
    const posted = await slack.postMessage({ text: msg.text, blocks: msg.blocks });
    for (const t of numbered) await repo.updateOpsTask(t.id, { slackTs: posted.ts, slackNo: t.slackNo });
    state.threads[posted.ts] = {
      exhibitionId: fair.id,
      channel: posted.channel,
      postedOn: today,
      lastReplyTs: posted.ts,
      skipped: rec.skipped.map((s) => s.title),
    };
    deps.log("추천안 보냄", { fair: fair.slug, tasks: numbered.length, ts: posted.ts });
  } else {
    deps.log("추천안 건너뜀 — 이미 슬랙에 실린 박람회", { fair: fair.slug });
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
        const what = parsed.line ? `못 알아들은 줄: "${parsed.line}". ` : "";
        await slack.postMessage({ channel: thread.channel, threadTs: ts, text: `${what}${TOKKI_REPLY_HELP}` });
      } else {
        const plan = planReply(parsed.commands, await repo.listOpsTasks({ slackTs: ts }));
        if (!plan.ok) {
          await slack.postMessage({ channel: thread.channel, threadTs: ts, text: plan.message });
        } else if (!deps.dryRun) {
          for (const op of plan.ops) {
            if (op.kind === "update") await repo.updateOpsTask(op.taskId, { dueOn: op.dueOn }, `slack:${m.user}`);
            else if (op.kind === "delete") await repo.deleteOpsTask(op.taskId);
            else
              await repo.createOpsTasks([
                { title: op.title, dueOn: op.dueOn, exhibitionId: thread.exhibitionId, source: "slack", slackTs: ts, slackNo: op.slackNo },
              ]);
          }
          // 원 메시지를 지금 할 일로 다시 그리고, 스레드에 고친 것을 한 줄로 단다.
          const fair = fairs.find((f) => f.id === thread.exhibitionId);
          if (fair) {
            const msg = formatRecommendation({
              fair,
              tasks: await repo.listOpsTasks({ slackTs: ts }),
              skipped: (thread.skipped ?? []).map((title) => ({ title })),
              today,
              editedNote: `${kstStamp(deps.nowMs)}에 스레드 답장으로 고쳤어요.`,
            });
            await slack.updateMessage({ channel: thread.channel, ts, text: msg.text, blocks: msg.blocks });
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
  deps.save(state);
  return state;
}
