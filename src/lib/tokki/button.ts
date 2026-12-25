// 달력토끼 [완료] [미루기] [되돌리기] 버튼(글자는 12-22에 기획서 공통 어휘로 바꿨고 action_id는 그대로). /api/slack/interactions가 tokki 앱 서명일 때만 부른다.
//
// 저장소와 시각은 인자로 받는다(테스트에서 mock 저장소로 돈다).
// 누른 사람이 승인자(SLACK_APPROVER_USER_IDS)여야 상태가 바뀐다. 아니면 누른 사람에게만 보이는 한 줄로 알린다.
// 메시지 바꾸기는 response_url(replace_original)로 한다 — 서버에 봇 토큰이 없다.
// [완료]를 누르면 그 줄이 취소선과 "완료(누른 사람)"으로, 버튼이 [되돌리기] 하나로 바뀌고, [되돌리기]를 누르면 열린 줄과 [완료] [미루기]로 돌아온다.
// 이미 완료한 할 일의 [완료]는 먼저 누른 쪽만 유효하다(기획서 01 §10): 메시지는 그대로 두고 누른 사람에게만 알린다.
import { kstToday } from "./dates";
import {
  TOKKI_DONE,
  TOKKI_TOMORROW,
  TOKKI_UNDO,
  actBlockId,
  decodeButtonValue,
  doneLine,
  encodeButtonValue,
  lineBlockId,
  openActions,
  openLine,
  tomorrowDue,
  undoActions,
} from "./format";
import type { Repository } from "@/lib/repositories/types";
import type { OpsTask } from "@/lib/types";

type Block = Record<string, unknown> & { block_id?: string };

const ephemeral = (text: string) => ({ response_type: "ephemeral", replace_original: false, text });

/**
 * 원래 메시지에서 그 할 일 줄만 바꾼다. actions를 주면 그 줄의 버튼 줄을 이것으로 바꾼다
 * (버튼 줄이 없으면 줄 바로 아래에 넣는다). 줄 블록을 못 찾으면 null.
 */
export function rewriteTaskLine(
  message: { text?: string; blocks?: unknown[] } | undefined,
  taskId: string,
  line: string,
  actions?: Block,
): { replace_original: true; text: string; blocks: unknown[] } | null {
  const blocks = (message?.blocks ?? []) as Block[];
  const lineId = lineBlockId(taskId);
  if (!blocks.some((b) => b.block_id === lineId)) return null;
  const hasActions = blocks.some((b) => b.block_id === actBlockId(taskId));
  const next: unknown[] = [];
  for (const b of blocks) {
    if (b.block_id === lineId) {
      next.push({ ...b, text: { type: "mrkdwn", text: line } });
      if (actions && !hasActions) next.push(actions);
    } else if (actions && b.block_id === actBlockId(taskId)) {
      next.push(actions);
    } else {
      next.push(b);
    }
  }
  return { replace_original: true, text: message?.text ?? "", blocks: next };
}

/** 조용히 끝나는 길의 이유. 값과 비밀값은 남기지 않는다(Vercel 로그에서 버튼 무반응을 찾으려고). */
function warn(reason: string, extra: Record<string, unknown>) {
  console.warn("[slack] tokki 버튼", { reason, ...extra });
}

export type TokkiTaskAction = "done" | "tomorrow" | "undo";

/**
 * 할 일 하나의 상태 바꾸기. 슬랙 버튼(handleTokkiButton)과 관리자 소통 화면의 할 일 칸이 같이 부른다(2026-12-07 PRD 인터뷰 12).
 * 메시지 바꾸기와 누른 사람 확인은 부르는 쪽이 한다.
 */
export async function tokkiTaskAction(
  repo: Pick<Repository, "updateOpsTask">,
  task: OpsTask,
  action: TokkiTaskAction,
  actor: string,
  today: string,
): Promise<{ ok: true; task: OpsTask } | { ok: false; reason: "gone" | "already-done" }> {
  if (action === "done") {
    if (task.status === "done") return { ok: true, task };
    const updated = await repo.updateOpsTask(task.id, { status: "done" }, actor);
    return updated ? { ok: true, task: updated } : { ok: false, reason: "gone" };
  }
  if (action === "undo") {
    // 할 일 상태는 open과 done 둘뿐이다(OpsTaskStatus). open으로 돌리면 doneAt, doneBy도 지워진다.
    if (task.status === "open") return { ok: true, task };
    const updated = await repo.updateOpsTask(task.id, { status: "open" }, actor);
    return updated ? { ok: true, task: updated } : { ok: false, reason: "gone" };
  }
  if (task.status === "done") return { ok: false, reason: "already-done" };
  const updated = await repo.updateOpsTask(task.id, { dueOn: tomorrowDue(task.dueOn, today) }, actor);
  return updated ? { ok: true, task: updated } : { ok: false, reason: "gone" };
}

export async function handleTokkiButton(input: {
  repo: Repository;
  actionId: string;
  value: string | undefined;
  userId: string;
  approvers: string[];
  message: { text?: string; blocks?: unknown[] } | undefined;
  nowMs: number;
}): Promise<Record<string, unknown> | null> {
  const { actionId } = input;
  const v = decodeButtonValue(input.value);
  if (!v) {
    warn("value를 읽지 못함", { actionId, valueLength: input.value?.length ?? 0 });
    return null;
  }
  if (!input.approvers.includes(input.userId)) {
    warn("승인자가 아님", { actionId, userId: input.userId, approverCount: input.approvers.length });
    return ephemeral("이 버튼으로 할 일을 바꿀 수 있는 사람이 아니에요. 어드민 할 일에서 고쳐요.");
  }
  const task = await input.repo.getOpsTask(v.id);
  if (!task) {
    warn("할 일이 없음", { actionId, taskId: v.id });
    return ephemeral("지워진 할 일이에요.");
  }
  // 제안 줄(0081)은 아직 할 일이 아니다. 지금 메시지엔 이 버튼이 달리지 않지만 옛 메시지나 흉내 낸 요청을 막는다.
  if (task.status === "proposed") {
    warn("제안 상태", { actionId, taskId: task.id });
    return ephemeral("아직 확정 전인 제안이에요. 추천안에서 [확정]을 먼저 눌러요.");
  }
  const today = kstToday(input.nowMs);
  const actor = `slack:${input.userId}`;
  const value = encodeButtonValue(v);
  const rewrite = (line: string, actions: Block | undefined, fallback: string) => {
    const r = rewriteTaskLine(input.message, task.id, line, actions);
    if (!r) {
      warn("메시지에서 그 줄을 못 찾음", { actionId, taskId: task.id, blockCount: input.message?.blocks?.length ?? null });
      return ephemeral(fallback);
    }
    return r;
  };

  const mention = v.m ?? "";
  if (actionId === TOKKI_DONE) {
    if (task.status === "done") return ephemeral("이미 완료한 할 일이에요.");
    await tokkiTaskAction(input.repo, task, "done", actor, today);
    return rewrite(doneLine(v.h, input.userId), undoActions(task.id, value), "완료로 바꿨어요.");
  }
  if (actionId === TOKKI_UNDO) {
    const r = await tokkiTaskAction(input.repo, task, "undo", actor, today);
    if (!r.ok) {
      warn("할 일이 없음", { actionId, taskId: task.id });
      return ephemeral("지워진 할 일이에요.");
    }
    return rewrite(openLine(v.h, r.task.dueOn, today, mention), openActions(task.id, value), "다시 열었어요.");
  }
  if (actionId === TOKKI_TOMORROW) {
    const r = await tokkiTaskAction(input.repo, task, "tomorrow", actor, today);
    if (!r.ok) return ephemeral(r.reason === "already-done" ? "이미 완료한 할 일이에요." : "지워진 할 일이에요.");
    return rewrite(openLine(v.h, r.task.dueOn, today, mention), undefined, "하루 미뤘어요.");
  }
  warn("모르는 버튼", { actionId });
  return null;
}
