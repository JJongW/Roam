import type { BrandContactStatus } from "@/lib/types";
import { CONTACT_STATUS_LABEL } from "@/lib/brands/contact";
import type { DraftStatus, PenguinDraft, PenguinInbound } from "@/lib/penguin/store";
import type { LogItem } from "@/lib/brands/outreach-store";

/**
 * 관리자 연락 보드의 Aside 요청함(2026-12-07 Ted, PRD 인터뷰 7, 시안 A).
 * to-aside.md(요청과 처리 줄)와 revisions.md(브랜드 답장 원문)를 우편펭귄 표(0080)로 대신한다.
 * - 요청: penguin_draft. 펭귄이 쓴 답장 초안을 Aside에 넘긴 것(handed)이 열린 요청, Aside가 보냄(sent)이 처리 줄이다.
 * - 답장 원문: penguin_inbound. Aside가 #연락에 올린 원문 그대로. 고치지 않는다.
 * 현황판 기록(brand_outreach_log)에는 요지만 남으니 원문은 여기서만 본다. 같은 데이터를 두 벌로 두지 않는다.
 */

export interface AsideFeed {
  drafts: PenguinDraft[];
  inbound: PenguinInbound[];
}

export const DRAFT_STATUS_VIEW: Record<DraftStatus, string> = {
  draft: "초안 검토 중",
  handed: "열린 요청",
  sent: "Aside가 보냄",
  discarded: "버림",
};

/** 열린 요청(Aside에 넘겼는데 아직 보냄 답이 없음)이 먼저, 그다음 최근 것부터. 버린 초안은 뺀다. */
export function asideRequests(drafts: PenguinDraft[]): PenguinDraft[] {
  return drafts
    .filter((d) => d.status !== "discarded")
    .sort((a, b) => Number(b.status === "handed") - Number(a.status === "handed") || b.createdAt.localeCompare(a.createdAt));
}

export const openRequestCount = (drafts: PenguinDraft[]) => drafts.filter((d) => d.status === "handed").length;

export function feedFor(feed: AsideFeed | null, participantId: string): AsideFeed | null {
  if (!feed) return null;
  return {
    drafts: asideRequests(feed.drafts.filter((d) => d.participantId === participantId)),
    inbound: feed.inbound.filter((i) => i.participantId === participantId),
  };
}

// ─── 우편펭귄 상태 바꾸기 되돌리기 ──────────────────────────────────────────

const STATUS_BY_LABEL = new Map((Object.entries(CONTACT_STATUS_LABEL) as [BrandContactStatus, string][]).map(([s, label]) => [label, s]));
/** 펭귄이 상태를 바꾸며 "연락 받음" 체크를 새로 켰을 때 기록 문장 끝에 붙는다(handle.ts). 켜기 전부터 켜져 있었으면 붙지 않는다. */
export const REPLY_CHECK_ON = ", 연락 받음 체크도 켬";
const STATUS_CHANGE = /^상태 바꿈: (.+?) → (.+?)(, 연락 받음 체크도 켬)?$/;

/**
 * 기록을 남긴 쪽(handle.ts actorOf, autoActorOf와 같은 모양).
 * - penguin:<슬랙 id>: 우편펭귄이 대화를 읽고 묻지 않고 바꾼 것(자동). 되돌리기 대상.
 * - slack:<슬랙 id>: 사람이 슬랙에서 친 명령(`2 허락`)이나 확인 [네]. 사람이 고른 것이라 되돌리기를 달지 않는다.
 */
export const isPenguinAutoActor = (actor: string | null) => !!actor?.startsWith("penguin:");
export const isSlackCommandActor = (actor: string | null) => !!actor?.startsWith("slack:");

/** 상태 바꿈 기록 아래 작은 글. 펭귄 자동 변경에만 "묻지 않고"를 붙인다(헤더 결정 12-07). */
export function statusChangeNote(log: Pick<LogItem, "summary" | "actor">): string | null {
  if (!STATUS_CHANGE.test(log.summary)) return null;
  if (isPenguinAutoActor(log.actor)) return "우편펭귄이 묻지 않고 바꿨어요";
  if (isSlackCommandActor(log.actor)) return "슬랙에서 바꿈";
  return null;
}

export interface StatusUndo {
  logId: string;
  from: BrandContactStatus;
  to: BrandContactStatus;
  /** 펭귄이 그때 켠 "연락 받음" 체크도 끈다. 펭귄이 켜기 전부터 켜져 있었으면 false(그대로 둔다). */
  replyCheckOff: boolean;
}

/**
 * 되돌릴 수 있는 우편펭귄 상태 바꾸기(2026-12-07 Ted: "묻지 않고 자동으로 바꾸고, 틀리면 되돌리기 버튼").
 * 되돌리기는 펭귄이 바꾼 것을 전부 되돌린다(헤더 결정 12-07 반복 2): 상태, 그리고 그때 새로 켠 "연락 받음" 체크.
 * 되돌리기는 하나만: 이 출전의 가장 최근 상태 바꾸기가 우편펭귄 자동 변경이고, 지금 상태가 그때 바꾼 상태 그대로일 때만.
 * 사람이 슬랙에서 친 명령은 되돌리기를 달지 않는다.
 * 되돌리면 관리자 이름으로 새 "상태 바꿈" 기록이 남아 다시 되돌릴 수 없다. 받은 연락 기록이 답장으로 올린 상태는
 * 기록 문장에 이전 상태가 없어 되돌리지 않는다.
 */
export function penguinStatusUndo(status: BrandContactStatus, logs: LogItem[]): StatusUndo | null {
  const last = [...logs].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).find((l) => STATUS_CHANGE.test(l.summary));
  if (!last || !isPenguinAutoActor(last.actor)) return null;
  const [, fromLabel, toLabel, checkOn] = STATUS_CHANGE.exec(last.summary)!;
  const from = STATUS_BY_LABEL.get(fromLabel);
  const to = STATUS_BY_LABEL.get(toLabel);
  if (!from || !to || to !== status) return null;
  return { logId: last.id, from, to, replyCheckOff: !!checkOn };
}
