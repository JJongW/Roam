// 달력토끼 추천안(제안 상태)의 틀 고르기, 넣기/빼기, 마감, [고른 것 확정]. /api/slack/interactions가 tokki 앱 서명일 때만 부른다.
//
// 저장소와 시각은 인자로 받는다(테스트에서 mock 저장소로 돈다).
// 누른 사람이 승인자(SLACK_APPROVER_USER_IDS)여야 바뀐다. 아니면 누른 사람에게만 보이는 한 줄로 알린다([다 했어요]와 같다).
// 바꾼 뒤 메시지를 지금 DB로 다시 그려 response_url(replace_original)로 바꾼다 — 서버에 봇 토큰이 없다.
// 확정한 제안의 고르기를 누르면(어드민에서 먼저 확정했거나 옛 메시지) 바꾸지 않고 확정 목록으로 다시 그린다.
import { getRepository } from "@/lib/repositories";
import { parseApprovers } from "@/lib/articles/slack";
import { kstToday } from "./dates";
import { TOKKI_CONFIRM, TOKKI_DUE, TOKKI_PICK, TOKKI_TEMPLATE, parsePlanBlockId } from "./plan-format";
import { applyTemplate, confirmPlan, renderPlanMessage, setDue, setPicked, type PlanResult } from "./plan";
import type { Repository } from "@/lib/repositories/types";

export { TOKKI_CONFIRM, TOKKI_DUE, TOKKI_PICK, TOKKI_TEMPLATE };

/** 슬랙 block_actions의 action 한 개(쓰는 칸만). */
export interface PlanActionPayload {
  action_id?: string;
  block_id?: string;
  value?: string;
  selected_option?: { value?: string } | null;
  selected_options?: { value?: string }[];
  selected_date?: string | null;
}

const ephemeral = (text: string) => ({ response_type: "ephemeral", replace_original: false, text });

function warn(reason: string, extra: Record<string, unknown>) {
  console.warn("[slack] tokki 제안", { reason, ...extra });
}

export async function handleTokkiPlanAction(input: {
  repo: Repository;
  action: PlanActionPayload;
  userId: string;
  approvers: string[];
  nowMs: number;
}): Promise<Record<string, unknown> | null> {
  const { repo, action } = input;
  const actionId = action.action_id ?? "";
  const where = parsePlanBlockId(action.block_id);
  if (!where) {
    warn("block_id를 읽지 못함", { actionId });
    return null;
  }
  if (!input.approvers.includes(input.userId)) {
    warn("승인자가 아님", { actionId, userId: input.userId, approverCount: input.approvers.length });
    return ephemeral("이 메시지로 할 일을 고를 수 있는 사람이 아니에요. 어드민 할 일에서 고쳐 주세요.");
  }

  // 어느 박람회인가: 줄이면 그 할 일의 박람회, 아니면 block_id 자체.
  let fairId = where.id;
  if (where.kind === "step") {
    const task = await repo.getOpsTask(where.id);
    if (!task?.exhibitionId) {
      warn("할 일이 없음", { actionId, taskId: where.id });
      return ephemeral("지워진 줄이에요. 다른 줄을 고르면 목록이 새로 그려져요.");
    }
    fairId = task.exhibitionId;
  }
  const { data: fairs } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });
  const fair = fairs.find((f) => f.id === fairId);
  if (!fair) {
    warn("박람회가 없음", { actionId, fairId });
    return ephemeral("지워진 박람회예요.");
  }

  const today = kstToday(input.nowMs);
  const actor = `slack:${input.userId}`;
  let result: PlanResult;
  if (actionId === TOKKI_TEMPLATE) {
    const tplId = action.selected_option?.value;
    if (!tplId) return null;
    result = await applyTemplate(repo, fair, tplId, today);
  } else if (actionId === TOKKI_PICK && where.kind === "step") {
    result = await setPicked(repo, fair.id, where.id, (action.selected_options ?? []).length > 0);
  } else if (actionId === TOKKI_DUE && where.kind === "step") {
    const date = action.selected_date ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    result = await setDue(repo, fair.id, where.id, date);
  } else if (actionId === TOKKI_CONFIRM) {
    result = await confirmPlan(repo, fair.id, actor);
  } else {
    warn("모르는 고르기", { actionId, kind: where.kind });
    return null;
  }
  // 줄이 없거나 제안이 없으면 메시지를 그대로 두고 알린다. 이미 확정이면 확정 목록으로 다시 그린다(고르기가 사라진다).
  if (!result.ok && result.reason !== "confirmed") {
    warn("바꾸지 못함", { actionId, reason: result.reason, fairId });
    return ephemeral(result.message);
  }
  const msg = await renderPlanMessage(repo, fair, input.nowMs);
  return { replace_original: true, text: msg.text, blocks: msg.blocks };
}

/** /api/slack/interactions HANDLERS가 부르는 모양. 저장소, 승인자, 시각을 여기서 채운다. */
export async function runTokkiPlanAction(
  p: { user?: { id?: string } },
  act: { action_id?: string; value?: string },
): Promise<Record<string, unknown> | null> {
  return handleTokkiPlanAction({
    repo: await getRepository(),
    action: act as PlanActionPayload,
    userId: p.user?.id ?? "",
    approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
    nowMs: Date.now(),
  });
}
