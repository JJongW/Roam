// 새 박람회 추천안(제안 상태)의 슬랙 블록. 순수, LLM 없음.
//
// 2026-12-02 Ted "템플릿을 캘린더랑 일정이 다 있고, 이거를 조정하거나 선택할 수 있게":
//   맨 위 틀 고르기(static_select) → 고르면 아래 목록이 그 틀로 바뀐다.
//   단계마다 넣기/빼기(checkboxes)와 마감(datepicker) → 바꾸면 그 자리에서 다시 그린다.
//   [확정](12-22까지 [고른 것 확정]) → 그때 할 일(open)이 되고 메시지는 [완료] [미루기]가 달린 목록(format.ts formatRecommendation)으로 바뀐다.
// 버튼 처리는 lib/tokki/plan-action.ts(Vercel /api/slack/interactions), 스레드 답장은 lib/tokki/poll.ts(맥)다.
//
// 슬랙 상한(https://docs.slack.dev/reference/block-kit/blocks, 2026-12 확인):
//   메시지 블록 50개, actions 블록 요소 25개, checkboxes 옵션 10개, static_select 옵션 100개,
//   option text와 description 75자, option value 150자, block_id와 action_id 255자, section 글 3000자.
// 줄마다 actions 블록 하나(체크박스 옵션 하나 + 날짜 하나)라 체크박스 10개 상한에 걸리지 않는다.
// 블록 수 = 머리 1 + 틀 고르기 1 + 줄 n + 넘친 줄 글 1 + 안내 1 + 확정 1. 줄은 TOKKI_MAX_PLAN_ROWS(40)까지 고르기를 달고
// 넘는 줄은 글로만 싣는다(어드민이나 스레드 답장으로 고친다). 40 + 5 = 45 ≤ 50.
import { slackEscape } from "@/lib/articles/slack";
import { md, periodLabel } from "./dates";
import { stepLabel } from "./templates";
import type { Exhibition, OpsFairPlan, OpsTask, OpsTemplate } from "@/lib/types";

export const TOKKI_TEMPLATE = "tokki_tpl";
export const TOKKI_PICK = "tokki_pick";
export const TOKKI_DUE = "tokki_due";
export const TOKKI_CONFIRM = "tokki_confirm";

const PLAN_BLOCK = "tokki_plan:";
const STEP_BLOCK = "tokki_step:";
const CONFIRM_BLOCK = "tokki_confirm:";

/** 고르기(체크박스와 날짜)를 다는 줄 수 상한. 위 블록 계산을 보라. */
export const TOKKI_MAX_PLAN_ROWS = 40;
/** static_select 옵션 상한. 틀이 이보다 많으면 순서 앞쪽만 싣는다(지금 고른 틀은 늘 싣는다). */
export const TOKKI_MAX_TEMPLATE_OPTIONS = 100;
export const SLACK_MAX_BLOCKS = 50;
const OPTION_TEXT_MAX = 75;

export const planBlockId = (fairId: string) => `${PLAN_BLOCK}${fairId}`;
export const stepBlockId = (taskId: string) => `${STEP_BLOCK}${taskId}`;
export const confirmBlockId = (fairId: string) => `${CONFIRM_BLOCK}${fairId}`;

/** block_id → 무엇의 id인지. 모르는 모양이면 null. */
export function parsePlanBlockId(blockId: string | undefined): { kind: "plan" | "step" | "confirm"; id: string } | null {
  if (!blockId) return null;
  for (const [prefix, kind] of [
    [PLAN_BLOCK, "plan"],
    [STEP_BLOCK, "step"],
    [CONFIRM_BLOCK, "confirm"],
  ] as const) {
    if (blockId.startsWith(prefix) && blockId.length > prefix.length) return { kind, id: blockId.slice(prefix.length) };
  }
  return null;
}

type Block = Record<string, unknown>;

const plain = (text: string) => ({ type: "plain_text", text: cut(text, OPTION_TEXT_MAX) || " " });
const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) || " " } });

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** 줄 설명: 틀 단계면 "D-30", 손으로 더한 줄이면 어디서 더했는지. */
function rowDescription(task: OpsTask, template: OpsTemplate | null): string {
  const owner = task.assignee ? `, 담당 ${task.assignee}` : "";
  if (task.source === "auto") {
    const s = template?.steps.find((x) => x.key === task.recipeKey);
    return `${s ? stepLabel(s) : "틀 단계"}${owner}`;
  }
  return `${task.source === "slack" ? "스레드로 더함" : "어드민에서 더함"}${owner}`;
}

const rowTitle = (task: OpsTask) => `${task.slackNo ?? "-"}. ${task.title}`;

function rowBlock(task: OpsTask, template: OpsTemplate | null): Block {
  const option = { text: plain(rowTitle(task)), value: task.id, description: plain(rowDescription(task, template)) };
  return {
    type: "actions",
    block_id: stepBlockId(task.id),
    elements: [
      { type: "checkboxes", action_id: TOKKI_PICK, options: [option], ...(task.picked ? { initial_options: [option] } : {}) },
      { type: "datepicker", action_id: TOKKI_DUE, initial_date: task.dueOn, placeholder: plain("마감") },
    ],
  };
}

function templateSelect(fairId: string, templates: OpsTemplate[], currentId: string | null): Block {
  let list = templates.slice(0, TOKKI_MAX_TEMPLATE_OPTIONS);
  const current = templates.find((t) => t.id === currentId);
  if (current && !list.includes(current)) list = [...list.slice(0, TOKKI_MAX_TEMPLATE_OPTIONS - 1), current];
  const opt = (t: OpsTemplate) => ({ text: plain(`${t.name}(${t.steps.length}단계)`), value: t.id });
  return {
    type: "actions",
    block_id: planBlockId(fairId),
    elements: [
      {
        type: "static_select",
        action_id: TOKKI_TEMPLATE,
        placeholder: plain("틀 고르기"),
        options: list.map(opt),
        ...(current ? { initial_option: opt(current) } : {}),
      },
    ],
  };
}

export interface ProposalMessage {
  text: string;
  blocks: Block[];
}

/**
 * 제안 상태의 추천안. tasks는 이 박람회 제안 줄(넣은 것과 뺀 것 모두). 번호(slackNo)순으로 싣는다.
 * 첫 줄 "무엇이 몇 건", 끝에 Ted가 할 일 하나(달력토끼 메시지 틀).
 */
export function formatProposal(input: {
  fair: Pick<Exhibition, "id" | "name" | "startDate" | "endDate" | "venue">;
  plan: Pick<OpsFairPlan, "templateId" | "skipped">;
  templates: OpsTemplate[];
  tasks: OpsTask[];
  /** 스레드 답장으로 고친 뒤 다시 그릴 때 붙는 한 줄. */
  editedNote?: string;
}): ProposalMessage {
  const { fair, plan } = input;
  const tasks = input.tasks
    .filter((t) => t.status === "proposed")
    .sort((a, b) => (a.slackNo ?? 0) - (b.slackNo ?? 0) || a.dueOn.localeCompare(b.dueOn));
  const template = input.templates.find((t) => t.id === plan.templateId) ?? null;
  const picked = tasks.filter((t) => t.picked).length;

  const head = `새 박람회 1건, 할 일 제안 ${tasks.length}건(고른 것 ${picked}건)`;
  const period = periodLabel(fair.startDate.slice(0, 10), (fair.endDate || fair.startDate).slice(0, 10));
  const where = [period, fair.venue?.trim()].filter(Boolean).join(", ");
  const fairLine = `${slackEscape(fair.name)}(${slackEscape(where)})`;
  const tplLine = template ? `틀: ${slackEscape(template.name)}` : "틀: 고른 틀이 지워졌어요. 아래에서 다시 골라요.";

  const blocks: Block[] = [section(`*${head}*\n${fairLine}\n${tplLine}`)];
  const text: string[] = [head, fairLine, tplLine];
  if (input.templates.length) blocks.push(templateSelect(fair.id, input.templates, plan.templateId));

  const shown = tasks.slice(0, TOKKI_MAX_PLAN_ROWS);
  const rest = tasks.slice(TOKKI_MAX_PLAN_ROWS);
  for (const t of shown) {
    blocks.push(rowBlock(t, template));
    text.push(`${t.picked ? "[넣음]" : "[뺌]"} ${rowTitle(t)}, ${md(t.dueOn)}까지`);
  }
  if (rest.length) {
    const lines = rest.map((t) => `${slackEscape(rowTitle(t))}, ${md(t.dueOn)}까지${t.picked ? "" : "(뺌)"}`);
    blocks.push(section(`${lines.join("\n")}\n(고르기는 위 ${TOKKI_MAX_PLAN_ROWS}줄까지만 달려요. 나머지는 어드민 할 일이나 스레드 답장으로 고쳐요.)`));
    text.push(...lines);
  }
  if (!tasks.length) {
    blocks.push(section("이 틀로 만들 단계가 없어요. 마감이 모두 지났거나 틀이 비었어요."));
    text.push("이 틀로 만들 단계가 없어요.");
  }

  const notes: string[] = [];
  if (plan.skipped.length) notes.push(`마감이 이미 지난 단계 ${plan.skipped.length}건은 뺐어요(${plan.skipped.join(", ")}).`);
  if (input.editedNote) notes.push(input.editedNote);
  notes.push("확정 전에는 9시, 18시 알림에 실리지 않아요.");
  notes.push(
    "넣을 단계에 표시하고 마감을 맞춘 뒤 [확정]. 스레드 답장: `2 12/10` 마감, `3 빼기`, `2 @문무` 담당, `+ 할 일 12/12 @Ted` 더하기.",
  );
  blocks.push(section(notes.join("\n")));
  text.push(...notes);

  blocks.push({
    type: "actions",
    block_id: confirmBlockId(fair.id),
    elements: [
      {
        type: "button",
        action_id: TOKKI_CONFIRM,
        style: "primary",
        text: plain("확정"),
        value: fair.id,
        confirm: {
          title: plain("할 일 확정"),
          text: { type: "plain_text", text: `고른 ${picked}건을 할 일로 올려요. 확정하면 틀은 바꿀 수 없어요.` },
          confirm: plain("확정"),
          deny: plain("취소"),
        },
      },
    ],
  });
  return { text: text.join("\n"), blocks };
}
