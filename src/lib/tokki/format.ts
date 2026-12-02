// 달력토끼 메시지 문장과 블록. 순수, LLM 없음(2026-12-02 Ted).
//
// 틀: 첫 줄 "무엇이 몇 건", 아래 한 줄씩, 끝에 Ted가 할 일 하나. 인사말, 이모지, 감탄 없음.
// 줄머리는 "-"(브랜드 규칙상 가운뎃점을 쓰지 않는다). 추천안 메시지만 번호("1.")를 붙인다 — 스레드 답장이 번호로 고친다.
// 할 일 줄마다 [다 했어요] [하루 미루기] 버튼이 붙는다. 버튼 처리는 lib/tokki/button.ts.
import { slackEscape } from "@/lib/articles/slack";
import { addDays, daysBetween, md, periodLabel } from "./dates";
import type { RecipeStep } from "./recipe";
import type { FairEvent, SlotSections, TokkiSlot } from "./slots";
import type { Exhibition, OpsTask } from "@/lib/types";

export const TOKKI_DONE = "tokki_done";
// 버튼 글자는 [하루 미루기](12-02 Ted)지만 이름과 action_id는 그대로 둔다 — 이미 보낸 메시지의 버튼이 이 값으로 계속 들어온다.
export const TOKKI_TOMORROW = "tokki_tomorrow";
/** [다 했어요]를 누른 줄에만 붙는 [되돌리기](12-02 Ted "다했어요를 눌렀을 때 취소도 가능하게"). 처음 보내는 메시지엔 없다. */
export const TOKKI_UNDO = "tokki_undo";
const LINE_BLOCK = "tokki_line:";
const ACT_BLOCK = "tokki_act:";

/** 버튼이 붙는 줄 수 상한. 슬랙 메시지는 블록 50개까지라 줄마다 두 블록이면 20줄이 안전하다. 넘는 줄은 글로만 싣는다. */
export const TOKKI_MAX_BUTTON_LINES = 20;

type Block = Record<string, unknown>;
export type FairNames = Map<string, string>;

/** 마감 표시. 오늘, 내일은 말로, 지난 마감은 며칠 지났는지 붙인다. 쉼표를 넣지 않는다(줄 끝을 바꿀 때 기댄다). */
export function dueLabel(dueOn: string, today: string): string {
  const d = daysBetween(today, dueOn);
  if (d === 0) return "오늘까지";
  if (d === 1) return "내일까지";
  if (d < 0) return `${md(dueOn)}까지(${-d}일 지남)`;
  return `${md(dueOn)}까지`;
}

/** 줄머리: "- 문구전 카드뉴스 기획" 또는 "2. 카드뉴스 기획". */
export function taskHead(task: Pick<OpsTask, "title" | "exhibitionId">, opts: { fairNames?: FairNames; no?: number | null }): string {
  const fair = task.exhibitionId ? opts.fairNames?.get(task.exhibitionId) : undefined;
  const lead = opts.no != null ? `${opts.no}. ` : "- ";
  return `${lead}${fair ? `${slackEscape(fair)} ` : ""}${slackEscape(task.title)}`;
}

export function doneLine(head: string, userId?: string): string {
  return `~${head}~ 다 했어요${userId ? `(<@${userId}>)` : ""}`;
}

export function openLine(head: string, dueOn: string, today: string): string {
  return `${head}, ${dueLabel(dueOn, today)}`;
}

/** 버튼 value. 누른 뒤 서버가 같은 줄을 다시 쓰려고 줄머리를 함께 싣는다(서버가 박람회 이름을 다시 읽지 않게). */
export interface ButtonValue {
  id: string;
  h: string;
}

/** 슬랙 버튼 value는 2000자까지. 넘으면 JSON을 자르지 않고 줄머리를 줄인다(자른 JSON은 서버가 읽지 못해 버튼이 조용히 안 돈다). */
export const BUTTON_VALUE_MAX = 2000;

export function encodeButtonValue(v: ButtonValue): string {
  const full = JSON.stringify(v);
  if (full.length <= BUTTON_VALUE_MAX) return full;
  let h = v.h.slice(0, Math.max(0, v.h.length - (full.length - BUTTON_VALUE_MAX)));
  while (h && JSON.stringify({ id: v.id, h }).length > BUTTON_VALUE_MAX) h = h.slice(0, -1);
  return JSON.stringify({ id: v.id, h });
}

export function decodeButtonValue(raw: string | undefined): ButtonValue | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ButtonValue>;
    return typeof v.id === "string" && typeof v.h === "string" ? { id: v.id, h: v.h } : null;
  } catch {
    return null;
  }
}

export const lineBlockId = (taskId: string) => `${LINE_BLOCK}${taskId}`;
export const actBlockId = (taskId: string) => `${ACT_BLOCK}${taskId}`;

const button = (actionId: string, text: string, value: string): Block => ({
  type: "button",
  action_id: actionId,
  text: { type: "plain_text", text },
  value,
});

/** 열린 줄의 버튼 줄: [다 했어요] [하루 미루기]. */
export function openActions(taskId: string, value: string): Block {
  return {
    type: "actions",
    block_id: actBlockId(taskId),
    elements: [button(TOKKI_DONE, "다 했어요", value), button(TOKKI_TOMORROW, "하루 미루기", value)],
  };
}

/** [다 했어요]를 누른 줄의 버튼 줄: [되돌리기] 하나. 블록 수는 열린 줄과 같다(상한 계산이 그대로 맞는다). */
export function undoActions(taskId: string, value: string): Block {
  return { type: "actions", block_id: actBlockId(taskId), elements: [button(TOKKI_UNDO, "되돌리기", value)] };
}

/**
 * 할 일 한 줄의 블록. 열린 할 일은 줄 아래 버튼 둘, 끝낸 할 일은 줄만.
 * 끝낸 줄을 새로 그릴 때(추천안을 스레드 답장으로 다시 그릴 때)는 [되돌리기]를 달지 않는다 — 되돌리기는 방금 누른 사람의 실수를 바로잡는 자리이고,
 * 오래전에 끝낸 할 일은 어드민 할 일의 [다시 열기]로 연다.
 */
export function taskBlocks(task: OpsTask, head: string, today: string, withButtons: boolean): Block[] {
  const done = task.status === "done";
  const line: Block = {
    type: "section",
    block_id: lineBlockId(task.id),
    text: { type: "mrkdwn", text: done ? doneLine(head) : openLine(head, task.dueOn, today) },
  };
  if (done || !withButtons) return [line];
  return [line, openActions(task.id, encodeButtonValue({ id: task.id, h: head }))];
}

export interface TokkiMessage {
  text: string;
  blocks: Block[];
}

const section = (text: string, blockId?: string): Block => ({
  type: "section",
  ...(blockId ? { block_id: blockId } : {}),
  text: { type: "mrkdwn", text: text.slice(0, 2900) || " " },
});

/** 줄 목록을 블록으로. 앞 TOKKI_MAX_BUTTON_LINES줄만 버튼을 달고 나머지는 한 덩어리 글로. */
function linesToBlocks(
  rows: { task: OpsTask; head: string }[],
  today: string,
  budget: { left: number },
): { blocks: Block[]; text: string[] } {
  const blocks: Block[] = [];
  const text: string[] = [];
  const rest: string[] = [];
  for (const r of rows) {
    const line = r.task.status === "done" ? doneLine(r.head) : openLine(r.head, r.task.dueOn, today);
    text.push(line);
    if (budget.left > 0) {
      blocks.push(...taskBlocks(r.task, r.head, today, true));
      budget.left -= 1;
    } else {
      rest.push(line);
    }
  }
  if (rest.length) blocks.push(section(`${rest.join("\n")}\n(버튼은 위 ${TOKKI_MAX_BUTTON_LINES}줄까지만 달려요. 나머지는 어드민 할 일에서 고쳐 주세요.)`));
  return { blocks, text };
}

function fairEventLine(e: FairEvent): string {
  const name = slackEscape(e.fair.name);
  const period = periodLabel(e.fair.startDate.slice(0, 10), (e.fair.endDate || e.fair.startDate).slice(0, 10));
  if (e.when === "last") return `- ${name} 오늘이 마지막 날이에요(${period})`;
  if (e.when === 0) return `- ${name} 오늘 시작해요(${period})`;
  if (e.when === 1) return `- ${name} 내일 시작해요(${period})`;
  return `- ${name} ${e.when}일 뒤 시작해요(${period})`;
}

/**
 * 시각별 알림 한 통. 실을 게 없으면 null(보내지 않는다 — 빈 알림은 다음 알림을 안 읽게 만든다).
 * 박람회 일정은 8시에만 싣는다.
 */
export function formatSlotMessage(input: {
  slot: TokkiSlot;
  sections: SlotSections;
  events: FairEvent[];
  today: string;
  fairNames: FairNames;
  adminUrl: string;
}): TokkiMessage | null {
  const { slot, sections, today, fairNames } = input;
  const events = slot === 8 ? input.events : [];
  if (!sections.due.length && !sections.tomorrow.length && !events.length) return null;
  const budget = { left: TOKKI_MAX_BUTTON_LINES };
  const rows = (list: OpsTask[]) => list.map((task) => ({ task, head: taskHead(task, { fairNames }) }));

  const heads: string[] = [];
  let footer: string;
  if (slot === 8) {
    const dueToday = sections.due.filter((t) => t.dueOn <= today).length;
    if (sections.due.length) heads.push(`오늘 할 일 ${sections.due.length}건${dueToday ? `(오늘까지 ${dueToday}건)` : ""}`);
    if (events.length) heads.push(`박람회 일정 ${events.length}건`);
    footer = sections.due.length
      ? "할 일: 끝낸 줄은 [다 했어요], 오늘 못 할 줄은 [하루 미루기]를 눌러 주세요."
      : `할 일: 준비할 게 생기면 <${input.adminUrl}|어드민 할 일>에 더해 주세요.`;
  } else if (slot === 12) {
    heads.push(`아직 안 끝난 오늘 마감 ${sections.due.length}건`);
    footer = "할 일: 오늘 안에 못 끝낼 줄은 [하루 미루기]를 눌러 주세요.";
  } else {
    if (sections.due.length) heads.push(`오늘 마감인데 안 끝난 일 ${sections.due.length}건`);
    if (sections.tomorrow.length) heads.push(`내일 할 일 ${sections.tomorrow.length}건`);
    footer = sections.due.length
      ? "할 일: 끝낸 줄은 [다 했어요], 남은 줄은 [하루 미루기]로 정리해 주세요."
      : "할 일: 내일 할 일을 미리 봐 두세요.";
  }

  const blocks: Block[] = [section(`*${heads.join(", ")}*`)];
  const text: string[] = [heads.join(", ")];
  const add = (sub: string | null, list: OpsTask[]) => {
    if (!list.length) return;
    if (sub) {
      blocks.push(section(`*${sub}*`));
      text.push(sub);
    }
    const r = linesToBlocks(rows(list), today, budget);
    blocks.push(...r.blocks);
    text.push(...r.text);
  };
  if (slot === 18) {
    // 18시는 두 덩어리라 소제목으로 나눈다. 한 덩어리뿐이면 첫 줄이 곧 소제목이다.
    const both = sections.due.length > 0 && sections.tomorrow.length > 0;
    add(both ? "오늘 마감" : null, sections.due);
    add(both ? "내일 할 일" : null, sections.tomorrow);
  } else {
    add(null, sections.due);
  }
  if (events.length) {
    const lines = events.map(fairEventLine);
    const sub = sections.due.length ? "*박람회 일정*\n" : "";
    blocks.push(section(`${sub}${lines.join("\n")}`));
    text.push(...(sub ? ["박람회 일정"] : []), ...lines);
  }
  blocks.push(section(footer));
  text.push(footer);
  return { text: text.join("\n"), blocks };
}

/** 새 박람회 추천안(번호 붙은 목록). 스레드 답장으로 고친 뒤에도 이 함수로 다시 그려 chat.update한다. */
export function formatRecommendation(input: {
  fair: Pick<Exhibition, "name" | "startDate" | "endDate" | "venue">;
  tasks: OpsTask[];
  skipped: Pick<RecipeStep, "title">[];
  today: string;
  /** 스레드로 고친 뒤 다시 그릴 때 끝에 붙는 한 줄. */
  editedNote?: string;
  /** 제안을 확정한 뒤(0081): 첫 줄의 틀 이름과 "언제 확정했어요" 한 줄. 없으면 0079 모양 그대로. */
  confirmed?: { templateName: string | null; note: string };
}): TokkiMessage {
  const { fair, today } = input;
  // 제안 줄(확정 전)은 싣지 않는다. 확정하면 넣은 줄은 open이 되고 뺀 줄은 지워진다.
  const tasks = input.tasks.filter((t) => t.status !== "proposed").sort((a, b) => (a.slackNo ?? 0) - (b.slackNo ?? 0));
  const head = input.confirmed
    ? `새 박람회 1건, 할 일 ${tasks.length}건 확정${input.confirmed.templateName ? `(${slackEscape(input.confirmed.templateName)})` : ""}`
    : `새 박람회 1건, 할 일 추천 ${tasks.length}건`;
  const period = periodLabel(fair.startDate.slice(0, 10), (fair.endDate || fair.startDate).slice(0, 10));
  const where = [period, fair.venue?.trim()].filter(Boolean).join(", ");
  const fairLine = `${slackEscape(fair.name)}(${slackEscape(where)})`;
  const blocks: Block[] = [section(`*${head}*\n${fairLine}`)];
  const text: string[] = [head, fairLine];
  const r = linesToBlocks(
    tasks.map((task) => ({ task, head: taskHead(task, { no: task.slackNo }) })),
    today,
    { left: TOKKI_MAX_BUTTON_LINES },
  );
  blocks.push(...r.blocks);
  text.push(...r.text);
  const notes: string[] = [];
  if (input.skipped.length) {
    notes.push(`마감이 이미 지난 단계 ${input.skipped.length}건은 뺐어요(${input.skipped.map((s) => s.title).join(", ")}).`);
  }
  if (input.confirmed) notes.push(input.confirmed.note);
  if (input.editedNote) notes.push(input.editedNote);
  notes.push("할 일: 마감이 다르면 이 스레드에 `2 12/10`처럼 답해 주세요. 빼려면 `3 빼기`, 더하려면 `+ 할 일 12/12`예요.");
  blocks.push(section(notes.join("\n")));
  text.push(...notes);
  return { text: text.join("\n"), blocks };
}

/** 스레드에 다는 짧은 확인. "고쳤어요: 2번 마감 12/10, 3번 뺌". */
export function editedReply(summary: string[]): string {
  return `고쳤어요: ${summary.join(", ")}`;
}

/**
 * 하루 미루기: 마감이 오늘 이후면 그 마감에서 하루 미룬다(앞당기지 않는다).
 * 마감이 오늘이거나 이미 지났으면 오늘부터 하루 미룬다(오늘+1, 12-02 Ted) — 지난 마감에서 하루만 미루면 여전히 지난 날이라 누른 뜻(오늘 못 해요)과 맞지 않는다.
 */
export function tomorrowDue(dueOn: string, today: string): string {
  return addDays(dueOn > today ? dueOn : today, 1);
}
