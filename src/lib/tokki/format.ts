// 달력토끼 메시지 문장과 블록. 순수, LLM 없음(2026-12-02 Ted).
//
// 2026-12-22 Ted 결정(봇 기획서 01 §5.4, §6): 짧은 해요체, 인사말과 꾸밈말과 이모지 없음, 라벨과 버튼은 명사.
// 9시 브리핑 한 통(지남, 오늘, 박람회, 이번 주), 18시 내일 마감, 마감 3일 지남 에스컬. 끝에 붙던 "할 일: …해 주세요" 줄은 뺐다.
// 줄머리는 "-"(가운뎃점을 쓰지 않는다). 추천안 메시지만 번호("1.")를 붙인다 — 스레드 답장이 번호로 고친다.
// 할 일 줄마다 [완료] [미루기] 버튼이 붙고, 담당 멘션은 줄 끝에 붙는다(멘션 규칙은 lib/slack/mentions.ts, 여기는 받은 글만 붙인다).
// 버튼 처리는 lib/tokki/button.ts.
import { slackEscape } from "@/lib/articles/slack";
import { addDays, daysBetween, md, periodLabel } from "./dates";
import type { RecipeStep } from "./recipe";
import type { Briefing, FairEvent } from "./slots";
import type { Exhibition, OpsTask } from "@/lib/types";

export const TOKKI_DONE = "tokki_done";
// 버튼 글자는 [미루기](12-22)지만 action_id는 그대로 둔다 — 이미 보낸 메시지의 버튼이 이 값으로 계속 들어온다.
export const TOKKI_TOMORROW = "tokki_tomorrow";
/** [완료]를 누른 줄에만 붙는 [되돌리기]. 처음 보내는 메시지엔 없다. */
export const TOKKI_UNDO = "tokki_undo";
const LINE_BLOCK = "tokki_line:";
const ACT_BLOCK = "tokki_act:";

/** 버튼 글자(기획서 00 §6 공통 어휘). */
export const TOKKI_LABEL = { done: "완료", tomorrow: "미루기", undo: "되돌리기" } as const;

/** 버튼이 붙는 줄 수 상한. 슬랙 메시지는 블록 50개까지라 줄마다 두 블록이면 20줄이 안전하다. 넘는 줄은 글로만 싣는다. */
export const TOKKI_MAX_BUTTON_LINES = 20;

type Block = Record<string, unknown>;
export type FairNames = Map<string, string>;
/** 담당 → 멘션 글("<@U1>"). 부를 사람이 없으면 빈 글. 워커가 lib/slack/mentions.ts로 만든다. */
export type MentionOf = (assignee: string | null) => string;
const noMention: MentionOf = () => "";

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

/** '2026-12-17' → '12/17(수)'. */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${md(iso)}(${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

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
  return `~${head}~ 완료${userId ? `(<@${userId}>)` : ""}`;
}

export function openLine(head: string, dueOn: string, today: string, mention = ""): string {
  return `${head}, ${dueLabel(dueOn, today)}${mention ? ` ${mention}` : ""}`;
}

/**
 * 버튼 value. 누른 뒤 서버가 같은 줄을 다시 쓰려고 줄머리와 담당 멘션을 함께 싣는다(서버가 박람회 이름과 슬랙 id를 다시 읽지 않게).
 * m은 12-22에 더했다. 그 전에 보낸 메시지의 버튼은 m이 없다.
 */
export interface ButtonValue {
  id: string;
  h: string;
  m?: string;
}

/** 슬랙 버튼 value는 2000자까지. 넘으면 JSON을 자르지 않고 줄머리를 줄인다(자른 JSON은 서버가 읽지 못해 버튼이 조용히 안 돈다). */
export const BUTTON_VALUE_MAX = 2000;

export function encodeButtonValue(v: ButtonValue): string {
  const base = v.m ? { id: v.id, h: v.h, m: v.m } : { id: v.id, h: v.h };
  const full = JSON.stringify(base);
  if (full.length <= BUTTON_VALUE_MAX) return full;
  let h = v.h.slice(0, Math.max(0, v.h.length - (full.length - BUTTON_VALUE_MAX)));
  while (h && JSON.stringify({ ...base, h }).length > BUTTON_VALUE_MAX) h = h.slice(0, -1);
  return JSON.stringify({ ...base, h });
}

export function decodeButtonValue(raw: string | undefined): ButtonValue | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ButtonValue>;
    if (typeof v.id !== "string" || typeof v.h !== "string") return null;
    return typeof v.m === "string" && v.m ? { id: v.id, h: v.h, m: v.m } : { id: v.id, h: v.h };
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

/** 열린 줄의 버튼 줄: [완료] [미루기]. */
export function openActions(taskId: string, value: string): Block {
  return {
    type: "actions",
    block_id: actBlockId(taskId),
    elements: [button(TOKKI_DONE, TOKKI_LABEL.done, value), button(TOKKI_TOMORROW, TOKKI_LABEL.tomorrow, value)],
  };
}

/** [완료]를 누른 줄의 버튼 줄: [되돌리기] 하나. 블록 수는 열린 줄과 같다(상한 계산이 그대로 맞는다). */
export function undoActions(taskId: string, value: string): Block {
  return { type: "actions", block_id: actBlockId(taskId), elements: [button(TOKKI_UNDO, TOKKI_LABEL.undo, value)] };
}

/**
 * 할 일 한 줄의 블록. 열린 할 일은 줄 아래 버튼 둘, 끝낸 할 일은 줄만.
 * 끝낸 줄을 새로 그릴 때(추천안을 스레드 답장으로 다시 그릴 때)는 [되돌리기]를 달지 않는다 — 되돌리기는 방금 누른 사람의 실수를 바로잡는 자리이고,
 * 오래전에 끝낸 할 일은 어드민 할 일의 [다시 열기]로 연다.
 */
export function taskBlocks(task: OpsTask, head: string, today: string, withButtons: boolean, mention = ""): Block[] {
  const done = task.status === "done";
  const line: Block = {
    type: "section",
    block_id: lineBlockId(task.id),
    text: { type: "mrkdwn", text: done ? doneLine(head) : openLine(head, task.dueOn, today, mention) },
  };
  if (done || !withButtons) return [line];
  return [line, openActions(task.id, encodeButtonValue({ id: task.id, h: head, ...(mention ? { m: mention } : {}) }))];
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

/** 줄 목록을 블록으로. 앞 budget.left줄만 버튼을 달고 나머지는 한 덩어리 글로. */
function linesToBlocks(
  rows: { task: OpsTask; head: string; mention?: string }[],
  today: string,
  budget: { left: number },
): { blocks: Block[]; text: string[] } {
  const blocks: Block[] = [];
  const text: string[] = [];
  const rest: string[] = [];
  for (const r of rows) {
    const line = r.task.status === "done" ? doneLine(r.head) : openLine(r.head, r.task.dueOn, today, r.mention);
    text.push(line);
    if (budget.left > 0) {
      blocks.push(...taskBlocks(r.task, r.head, today, true, r.mention));
      budget.left -= 1;
    } else {
      rest.push(line);
    }
  }
  if (rest.length) blocks.push(section(`${rest.join("\n")}\n(버튼은 앞 ${TOKKI_MAX_BUTTON_LINES}줄까지만 달려요. 나머지는 어드민 할 일에서 고쳐요.)`));
  return { blocks, text };
}

export function fairEventLine(e: FairEvent): string {
  const name = slackEscape(e.fair.name);
  const period = periodLabel(e.fair.startDate.slice(0, 10), (e.fair.endDate || e.fair.startDate).slice(0, 10));
  if (e.when === "last") return `- ${name} 오늘 마지막 날(${period})`;
  if (e.when === "on") return `- ${name} 진행 중(${period})`;
  if (e.when === 0) return `- ${name} 오늘 시작(${period})`;
  if (e.when === 1) return `- ${name} 내일 시작(${period})`;
  return `- ${name} ${e.when}일 뒤 시작(${period})`;
}

/**
 * 9시 브리핑 한 통(기획서 01 §5.4 a). 실을 게 없으면 null(보내지 않는다).
 * 순서: 지남(오래된 순, 버튼) → 오늘(버튼) → 박람회 → 이번 주(버튼 없이). 할 일 줄마다 담당 멘션.
 * 반복 운영 일정은 2차라 아직 없다.
 */
export function formatBriefing(input: {
  briefing: Briefing;
  events: FairEvent[];
  today: string;
  fairNames: FairNames;
  mentionOf?: MentionOf;
}): TokkiMessage | null {
  const { briefing: b, events, today, fairNames } = input;
  const mentionOf = input.mentionOf ?? noMention;
  if (!b.overdue.length && !b.today.length && !b.week.length && !events.length) return null;
  const budget = { left: TOKKI_MAX_BUTTON_LINES };
  const rows = (list: OpsTask[]) => list.map((task) => ({ task, head: taskHead(task, { fairNames }), mention: mentionOf(task.assignee) }));

  const title = dayLabel(today);
  const blocks: Block[] = [section(`*${title}*`)];
  const text: string[] = [title];
  const addTasks = (label: string, list: OpsTask[]) => {
    if (!list.length) return;
    const sub = `${label} ${list.length}`;
    blocks.push(section(`*${sub}*`));
    text.push(sub);
    const r = linesToBlocks(rows(list), today, budget);
    blocks.push(...r.blocks);
    text.push(...r.text);
  };
  addTasks("지남", b.overdue);
  addTasks("오늘", b.today);
  if (events.length) {
    const lines = events.map(fairEventLine);
    blocks.push(section(`*박람회*\n${lines.join("\n")}`));
    text.push("박람회", ...lines);
  }
  if (b.week.length) {
    const lines = b.week.map((t) => {
      const mention = mentionOf(t.assignee);
      return `${taskHead(t, { fairNames })}, ${md(t.dueOn)}${mention ? ` ${mention}` : ""}`;
    });
    const sub = `이번 주 ${b.week.length}`;
    blocks.push(section(`*${sub}*\n${lines.join("\n")}`));
    text.push(sub, ...lines);
  }
  return { text: text.join("\n"), blocks };
}

/** 18시 D-1 알림(기획서 01 §5.4 b). 내일 마감인 열린 할 일만. 없으면 null. */
export function formatDueSoon(input: { tasks: OpsTask[]; today: string; fairNames: FairNames; mentionOf?: MentionOf }): TokkiMessage | null {
  if (!input.tasks.length) return null;
  const mentionOf = input.mentionOf ?? noMention;
  const sub = `내일 마감 ${input.tasks.length}`;
  const r = linesToBlocks(
    input.tasks.map((task) => ({ task, head: taskHead(task, { fairNames: input.fairNames }), mention: mentionOf(task.assignee) })),
    input.today,
    { left: TOKKI_MAX_BUTTON_LINES },
  );
  return { text: [sub, ...r.text].join("\n"), blocks: [section(`*${sub}*`), ...r.blocks] };
}

/**
 * 에스컬 한 통(기획서 01 §5.4 c): 마감 N일 지남, 담당과 상대방을 둘 다 부른다(mentions는 워커가 tokki.escalation 규칙으로 만든다).
 * 머리 줄은 따로 두어 [완료]가 줄을 고쳐도 남는다.
 */
export function formatEscalation(input: { task: OpsTask; today: string; fairNames: FairNames; mentions: string }): TokkiMessage {
  const { task, today } = input;
  const days = daysBetween(task.dueOn, today);
  const sub = `마감 ${days}일 지남`;
  const head = taskHead(task, { fairNames: input.fairNames });
  const blocks = [section(`*${sub}*`), ...taskBlocks(task, head, today, true, input.mentions)];
  return { text: `${sub}\n${openLine(head, task.dueOn, today, input.mentions)}`, blocks };
}

/** 에스컬을 다시 알릴 때 그 메시지 스레드에 다는 한 줄(멘션이 있어야 스레드 글이 사람에게 닿는다). */
export function escalationNote(task: Pick<OpsTask, "dueOn">, today: string, mentions: string): string {
  return `${mentions ? `${mentions} ` : ""}마감 ${daysBetween(task.dueOn, today)}일 지남`;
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
  notes.push("스레드 답장: `2 12/10` 마감, `3 빼기`, `2 @문무` 담당, `+ 할 일 12/12 @Ted` 더하기.");
  blocks.push(section(notes.join("\n")));
  text.push(...notes);
  return { text: text.join("\n"), blocks };
}

/** 스레드에 다는 짧은 확인. "고쳤어요: 2번 마감 12/10, 3번 뺌". */
export function editedReply(summary: string[]): string {
  return `고쳤어요: ${summary.join(", ")}`;
}

/**
 * 미루기: 마감이 오늘 이후면 그 마감에서 하루 미룬다(앞당기지 않는다).
 * 마감이 오늘이거나 이미 지났으면 오늘부터 하루 미룬다(오늘+1, 12-02 Ted) — 지난 마감에서 하루만 미루면 여전히 지난 날이라 누른 뜻(오늘 못 해요)과 맞지 않는다.
 */
export function tomorrowDue(dueOn: string, today: string): string {
  return addDays(dueOn > today ? dueOn : today, 1);
}
