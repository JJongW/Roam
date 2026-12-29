// 우편펭귄이 #연락에 올리는 글. 순수. 문장은 틀에 사실만 채운다(LLM 없음, 슬랙 봇 공통 규칙).
// 해요체, 가운뎃점 없음, "전시" 없음(브랜드 규칙). 초안 본문만 Claude가 쓴 합니다체다.
import { slackEscape } from "@/lib/articles/slack";
import { kstStamp } from "@/lib/slack/ack";
import { ASIDE_KIND_LABEL, recipientLabel, type AsideKind } from "./aside";
import { confirmQuestion, encodeConfirm, type ConfirmAction } from "./intent";
import type { UnansweredItem } from "./pick";
import type { PenguinListItem } from "./store";

export const PENGUIN_SEND = "penguin_send";
export const PENGUIN_EDIT = "penguin_edit";
export const PENGUIN_DISCARD = "penguin_discard";
export const PENGUIN_ACTIONS = [PENGUIN_SEND, PENGUIN_EDIT, PENGUIN_DISCARD] as const;
/** 대화로 읽은 상태 바꾸기의 확인 [네] [아니요](intent.ts). */
export const PENGUIN_CONFIRM_YES = "penguin_confirm_yes";
export const PENGUIN_CONFIRM_NO = "penguin_confirm_no";
export const PENGUIN_CONFIRM_ACTIONS = [PENGUIN_CONFIRM_YES, PENGUIN_CONFIRM_NO] as const;
const CONFIRM_BLOCK = "penguin_confirm";

/** 목록에 보이는 줄 수. 넘으면 "외 N건". */
export const LIST_MAX = 30;

const mmdd = (iso: string) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

export function listItems(items: UnansweredItem[]): PenguinListItem[] {
  return items.map((it, i) => ({
    no: i + 1,
    participantId: it.participantId,
    exhibitionId: it.exhibitionId,
    name: it.name,
    exhibitionName: it.exhibitionName,
  }));
}

/** 답 안 한 연락 목록. 첫 줄 "무엇이 몇 건", 한 줄씩 항목, 끝에 할 일 하나. */
export function listText(items: UnansweredItem[], opts: { morning?: boolean } = {}): string {
  if (!items.length) return "답 안 한 연락이 없어요.";
  const head = opts.morning ? `오늘 아침 답 안 한 연락 ${items.length}건이에요.` : `답 안 한 연락 ${items.length}건이에요.`;
  const lines = items.slice(0, LIST_MAX).map((it, i) => {
    const last = it.lastLog ? ` ${mmdd(it.lastLog.occurredAt)} ${slackEscape(it.lastLog.summary.slice(0, 60))}` : "";
    return `\`${i + 1}\` ${slackEscape(it.name)}(${slackEscape(it.exhibitionName)}) ${it.reasons.join(", ")}.${last}`;
  });
  const more = items.length > LIST_MAX ? [`외 ${items.length - LIST_MAX}건은 현황판에서 봐요.`] : [];
  return [head, ...lines, ...more, "`2 초안`처럼 번호와 함께 쓰시면 답장 초안을 써요."].join("\n");
}

/** 아침 목록이 지난 목록과 같은 출전들일 때 올리는 한 줄(같은 목록을 매일 다시 올리지 않으려고, 2026-12-28 Ted). */
export const sameListText = (n: number) => `오늘 아침 답 안 한 연락은 지난 목록과 같은 ${n}건이에요. \`목록\`으로 다시 볼 수 있어요.`;

/** 두 목록이 같은 출전들인가(순서는 보지 않는다). */
export function sameParticipants(a: Pick<PenguinListItem, "participantId">[], b: Pick<PenguinListItem, "participantId">[]): boolean {
  const x = new Set(a.map((i) => i.participantId));
  const y = new Set(b.map((i) => i.participantId));
  return x.size === y.size && [...x].every((id) => y.has(id));
}

export interface DraftView {
  id: string;
  no: number | null;
  brand: string;
  kind: AsideKind;
  recipient: string;
  body: string;
  warnings: string[];
  revised?: boolean;
}

export function draftHead(d: DraftView): string {
  const no = d.no ? `${d.no}번 ` : "";
  return `${no}${slackEscape(d.brand)} 답장 초안${d.revised ? "(고친 것)" : ""}이에요. 받는 곳: ${ASIDE_KIND_LABEL[d.kind]} ${slackEscape(recipientLabel(d.kind, d.recipient))}`;
}

/** 초안 메시지. 본문은 인용으로, 경고는 그 아래, 버튼 셋. */
export function draftMessage(d: DraftView): { text: string; blocks: unknown[] } {
  const quoted = d.body
    .split("\n")
    .map((l) => `>${slackEscape(l)}`)
    .join("\n");
  const warn = d.warnings.length ? [`주의: ${d.warnings.join(" / ")}`] : [];
  const text = [draftHead(d), quoted, ...warn].join("\n");
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: draftHead(d) } },
    { type: "section", text: { type: "mrkdwn", text: quoted.slice(0, 2900) || " " } },
    ...(warn.length ? [{ type: "context", elements: [{ type: "mrkdwn", text: warn[0].slice(0, 2900) }] }] : []),
    {
      type: "actions",
      block_id: `penguin_draft:${d.id}`,
      elements: [
        { type: "button", action_id: PENGUIN_SEND, style: "primary", text: { type: "plain_text", text: "보내 주세요" }, value: d.id },
        { type: "button", action_id: PENGUIN_EDIT, text: { type: "plain_text", text: "고치기" }, value: d.id },
        { type: "button", action_id: PENGUIN_DISCARD, text: { type: "plain_text", text: "버리기" }, value: d.id },
      ],
    },
  ];
  return { text, blocks };
}

type Block = Record<string, unknown> & { type?: string; block_id?: string };

/** 대화로 읽은 상태 바꾸기를 묻는 글. 버튼 value에 할 일을 담는다(번호가 아니라 출전 id나 초안 id). */
export function confirmMessage(action: ConfirmAction): { text: string; blocks: unknown[] } {
  const text = slackEscape(confirmQuestion(action));
  const value = encodeConfirm(action);
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      {
        type: "actions",
        block_id: CONFIRM_BLOCK,
        elements: [
          { type: "button", action_id: PENGUIN_CONFIRM_YES, style: "primary", text: { type: "plain_text", text: "네" }, value },
          { type: "button", action_id: PENGUIN_CONFIRM_NO, text: { type: "plain_text", text: "아니요" }, value },
        ],
      },
    ],
  };
}

/** 버튼 줄을 걷고 결과 한 줄을 붙인 같은 메시지(response_url replace_original 본문). */
export function settledDraftMessage(
  message: { text?: string; blocks?: unknown[] } | undefined,
  line: string,
): { replace_original: true; text: string; blocks: unknown[] } {
  return settledMessage(message, line, "penguin_draft:");
}

/** 확인 버튼 줄을 걷고 결과 한 줄을 붙인 같은 메시지. */
export function settledConfirmMessage(
  message: { text?: string; blocks?: unknown[] } | undefined,
  line: string,
): { replace_original: true; text: string; blocks: unknown[] } {
  return settledMessage(message, line, CONFIRM_BLOCK);
}

function settledMessage(
  message: { text?: string; blocks?: unknown[] } | undefined,
  line: string,
  blockPrefix: string,
): { replace_original: true; text: string; blocks: unknown[] } {
  const original = (message?.blocks ?? []) as Block[];
  const kept = original.length
    ? original.filter((b) => !(b.type === "actions" && String(b.block_id ?? "").startsWith(blockPrefix)))
    : [{ type: "section", text: { type: "mrkdwn", text: (message?.text ?? "").slice(0, 2900) || " " } }];
  return {
    replace_original: true,
    text: message?.text ?? "",
    blocks: [...kept, { type: "context", elements: [{ type: "mrkdwn", text: line }] }],
  };
}

export const handedLine = (userId: string, nowMs: number) => `Aside에 넘김(<@${userId}>, ${kstStamp(nowMs)})`;
export const discardedLine = (userId: string, nowMs: number) => `버림(<@${userId}>, ${kstStamp(nowMs)})`;
