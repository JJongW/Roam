// 달력토끼 보내는 시각과 실을 것. 순수.
//
// 2026-12-22 Ted 결정(봇 기획서 01 §5.4, 공통 규칙 00 §2, 4):
//   9시  아침 브리핑 한 통: 지난 마감(오래된 순), 오늘 마감, 박람회 일정, 이번 주 미리보기. 실을 게 없으면 보내지 않는다.
//        같은 회차에 마감 3일 지난 할 일은 따로 한 통씩 두 사람을 불러 알린다(에스컬). 3일마다 다시.
//   18시 내일 마감(D-1)인 열린 할 일만, 있을 때만.
// 같은 할 일은 하루 두 번까지(브리핑 1 + 상황 1): 에스컬은 지난 마감, D-1은 내일 마감이라 한 할 일이 둘 다에 걸리지 않는다.
// 12시 회차와 고정 시각 전체 알림은 없앴다.
import { addDays, daysBetween, kstHour, kstToday } from "./dates";
import type { Exhibition, OpsFairPlan, OpsTask } from "@/lib/types";

export const TOKKI_SLOTS = [9, 18] as const;
export type TokkiSlot = (typeof TOKKI_SLOTS)[number];

/** 이번 주 미리보기가 보는 날 수. 내일부터 엿새 뒤까지(오늘 포함 이레). */
export const TOKKI_WEEK_DAYS = 6;
/** 박람회 일정에 싣는 시작 전 날 수. 이레 안에 시작하는 박람회. */
export const TOKKI_FAIR_AHEAD_DAYS = 7;
/** 에스컬 기준(기획서 기본값): 마감이 이 날 수만큼 지나면 알리고, 그 뒤로 이 간격마다 다시 알린다. */
export const TOKKI_ESCALATE_DAYS = 3;

/**
 * 지금 보낼 회차들. 오늘 지난 회차 가운데 아직 안 보낸 것 전부, 이른 순.
 * 9시와 18시는 싣는 것이 달라서(브리핑과 D-1) 맥이 9시에 잠들었다가 19시에 깨면 둘 다 보낸다(기획서 01 §10 "당일 분 바로 1회").
 */
export function pickSlots(nowMs: number, sentToday: readonly number[]): TokkiSlot[] {
  const hour = kstHour(nowMs);
  return TOKKI_SLOTS.filter((s) => s <= hour && !sentToday.includes(s));
}

export interface Briefing {
  /** 마감이 지난 열린 할 일, 오래된 순. */
  overdue: OpsTask[];
  /** 오늘 마감. */
  today: OpsTask[];
  /** 내일부터 TOKKI_WEEK_DAYS일 뒤까지, 마감순. 버튼 없이 한 줄씩. */
  week: OpsTask[];
}

const byDue = (a: OpsTask, b: OpsTask) => a.dueOn.localeCompare(b.dueOn) || a.createdAt.localeCompare(b.createdAt);

/** 9시 브리핑에 실을 할 일. 열린 할 일만(제안과 끝낸 것은 뺀다). */
export function selectBriefing(open: OpsTask[], today: string): Briefing {
  const live = open.filter((t) => t.status === "open").sort(byDue);
  const weekEnd = addDays(today, TOKKI_WEEK_DAYS);
  return {
    overdue: live.filter((t) => t.dueOn < today),
    today: live.filter((t) => t.dueOn === today),
    week: live.filter((t) => t.dueOn > today && t.dueOn <= weekEnd),
  };
}

/** 18시 D-1: 내일 마감인 열린 할 일. */
export function selectDueSoon(open: OpsTask[], today: string): OpsTask[] {
  const tomorrow = addDays(today, 1);
  return open.filter((t) => t.status === "open" && t.dueOn === tomorrow).sort(byDue);
}

/** 마감에서 며칠 지났나(오늘 마감이면 0, 아직이면 음수). */
export const daysOverdue = (dueOn: string, today: string) => daysBetween(dueOn, today);

/**
 * 오늘 에스컬할 할 일: 마감이 TOKKI_ESCALATE_DAYS일 지난 날, 그 뒤로 같은 간격마다(3, 6, 9일…).
 * 상태 없이 날짜만으로 정해서 같은 날 두 번 돌아도 같은 목록이다(메시지는 upsert라 겹치지 않는다).
 */
export function selectEscalations(open: OpsTask[], today: string): OpsTask[] {
  return open
    .filter((t) => {
      if (t.status !== "open") return false;
      const d = daysOverdue(t.dueOn, today);
      return d >= TOKKI_ESCALATE_DAYS && d % TOKKI_ESCALATE_DAYS === 0;
    })
    .sort(byDue);
}

/** 박람회 일정 한 줄. */
export interface FairEvent {
  fair: Pick<Exhibition, "id" | "name" | "startDate" | "endDate">;
  /** 시작까지 남은 날(0 = 오늘 시작), "on" = 진행 중, "last" = 오늘이 마지막 날. */
  when: number | "on" | "last";
}

/**
 * 브리핑의 박람회 일정: 할 일을 확정한 박람회 가운데 이레 안에 시작하거나 진행 중인 것.
 * 확정 전(제안)이거나 제안이 없는 박람회는 싣지 않는다(기획서 01 §5.1 "선별 전 박람회는 싣지 않는다").
 */
export function fairEvents(
  fairs: Pick<Exhibition, "id" | "name" | "startDate" | "endDate">[],
  plans: Pick<OpsFairPlan, "exhibitionId" | "status">[],
  today: string,
): FairEvent[] {
  const confirmed = new Set(plans.filter((p) => p.status === "confirmed").map((p) => p.exhibitionId));
  const out: FairEvent[] = [];
  for (const fair of fairs) {
    if (!confirmed.has(fair.id)) continue;
    const start = fair.startDate.slice(0, 10);
    const end = (fair.endDate || fair.startDate).slice(0, 10);
    const until = daysBetween(today, start);
    if (until >= 0 && until <= TOKKI_FAIR_AHEAD_DAYS) out.push({ fair, when: until });
    else if (start < today && end === today) out.push({ fair, when: "last" });
    else if (start < today && today < end) out.push({ fair, when: "on" });
  }
  return out.sort((a, b) => a.fair.startDate.localeCompare(b.fair.startDate));
}

/** 오늘 보낸 회차 기록. 날짜가 바뀌면 비운다. */
export interface SlotState {
  version: 1;
  date: string | null;
  sent: number[];
}

export const EMPTY_SLOT_STATE: SlotState = { version: 1, date: null, sent: [] };

export function parseSlotState(raw: unknown): SlotState {
  const r = raw as Partial<SlotState> | null;
  if (!r || r.version !== 1 || !Array.isArray(r.sent)) return { ...EMPTY_SLOT_STATE };
  return { version: 1, date: typeof r.date === "string" ? r.date : null, sent: r.sent.filter((x) => typeof x === "number") };
}

/** 오늘 이미 보낸 회차. 기록이 어제 것이면 빈 목록. */
export function sentToday(state: SlotState, nowMs: number): number[] {
  return state.date === kstToday(nowMs) ? state.sent : [];
}

/** 회차 하나를 처리했다고 적는다. 보낼 게 없어 안 보낸 회차도 처리한 것으로 적는다(같은 회차를 다시 계산하지 않게). */
export function markSent(state: SlotState, slot: TokkiSlot, nowMs: number): SlotState {
  const today = kstToday(nowMs);
  const prior = state.date === today ? state.sent : [];
  const sent = [...new Set([...prior, slot])].sort((a, b) => a - b);
  return { version: 1, date: today, sent };
}
