// 달력토끼 [다 했어요] [내일로] 버튼. /api/slack/interactions가 tokki 앱 서명일 때만 부른다.
//
// 저장소와 시각은 인자로 받는다(테스트에서 mock 저장소로 돈다).
// 누른 사람이 승인자(SLACK_APPROVER_USER_IDS)여야 상태가 바뀐다. 아니면 누른 사람에게만 보이는 한 줄로 알린다.
// 메시지 바꾸기는 response_url(replace_original)로 한다 — 서버에 봇 토큰이 없다.
import { kstToday } from "./dates";
import {
  TOKKI_DONE,
  TOKKI_TOMORROW,
  actBlockId,
  decodeButtonValue,
  doneLine,
  lineBlockId,
  openLine,
  tomorrowDue,
} from "./format";
import type { Repository } from "@/lib/repositories/types";

type Block = Record<string, unknown> & { block_id?: string };

const ephemeral = (text: string) => ({ response_type: "ephemeral", replace_original: false, text });

/** 원래 메시지에서 그 할 일 줄만 바꾼다. done이면 버튼 줄도 걷는다. */
export function rewriteTaskLine(
  message: { text?: string; blocks?: unknown[] } | undefined,
  taskId: string,
  line: string,
  removeButtons: boolean,
): { replace_original: true; text: string; blocks: unknown[] } | null {
  const blocks = (message?.blocks ?? []) as Block[];
  if (!blocks.some((b) => b.block_id === lineBlockId(taskId))) return null;
  const next = blocks
    .filter((b) => !(removeButtons && b.block_id === actBlockId(taskId)))
    .map((b) => (b.block_id === lineBlockId(taskId) ? { ...b, text: { type: "mrkdwn", text: line } } : b));
  return { replace_original: true, text: message?.text ?? "", blocks: next };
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
  const v = decodeButtonValue(input.value);
  if (!v) return null;
  if (!input.approvers.includes(input.userId)) {
    return ephemeral("이 버튼으로 할 일을 바꿀 수 있는 사람이 아니에요. 어드민 할 일에서 고쳐 주세요.");
  }
  const task = await input.repo.getOpsTask(v.id);
  if (!task) return ephemeral("지워진 할 일이에요.");
  const today = kstToday(input.nowMs);
  const actor = `slack:${input.userId}`;

  if (input.actionId === TOKKI_DONE) {
    if (task.status !== "done") await input.repo.updateOpsTask(task.id, { status: "done" }, actor);
    return rewriteTaskLine(input.message, task.id, doneLine(v.h, input.userId), true) ?? ephemeral("다 했어요로 바꿨어요.");
  }
  if (input.actionId === TOKKI_TOMORROW) {
    if (task.status === "done") return ephemeral("이미 다 한 할 일이에요.");
    const dueOn = tomorrowDue(task.dueOn, today);
    const updated = await input.repo.updateOpsTask(task.id, { dueOn }, actor);
    if (!updated) return ephemeral("지워진 할 일이에요.");
    return rewriteTaskLine(input.message, task.id, openLine(v.h, dueOn, today), false) ?? ephemeral("마감을 미뤘어요.");
  }
  return null;
}
