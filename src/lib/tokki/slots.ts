// 시각별 알림(8시, 12시, 18시 KST) — 어느 회차를 보낼지와 그 회차에 실을 할 일. 순수.
//
// 세 번이 같은 목록이면 안 읽게 되니 역할을 나눈다(2026-12-02 Ted):
//   8시  오늘 할 일(마감이 오늘부터 사흘 안)과 그중 오늘 마감, 박람회 일정
//   12시 아직 안 끝난 오늘 마감
//   18시 오늘 마감인데 안 끝난 일과 내일 할 일
// 지난 마감(어제 이전인데 열린 것)은 "오늘 마감" 쪽에 함께 싣는다 — 안 끝났으면 오늘 해야 하는 일이다.
import { addDays, daysBetween, kstHour, kstToday } from "./dates";
import type { Exhibition, OpsTask } from "@/lib/types";

export const TOKKI_SLOTS = [8, 12, 18] as const;
export type TokkiSlot = (typeof TOKKI_SLOTS)[number];

/** 8시 "오늘 할 일"이 앞으로 며칠 안 마감까지 보나. 오늘 포함 사흘(오늘, 내일, 모레). */
export const TOKKI_AHEAD_DAYS = 2;

/**
 * 지금 보낼 회차. 오늘 지난 회차 중 가장 늦은 것 하나만, 아직 안 보냈을 때만.
 * 맥이 8시와 12시에 잠들어 있다가 13시에 깨면 12시 회차 하나만 보낸다(8시 목록은 12시 목록에 거의 다 들어 있다).
 * 아직 8시 전이면 null.
 */
export function pickSlot(nowMs: number, sentToday: readonly number[]): TokkiSlot | null {
  const hour = kstHour(nowMs);
  const passed = TOKKI_SLOTS.filter((s) => s <= hour);
  const latest = passed[passed.length - 1];
  if (latest === undefined || sentToday.includes(latest)) return null;
  return latest;
}

export interface SlotSections {
  /** 8시: 마감이 오늘부터 TOKKI_AHEAD_DAYS일 뒤까지(지난 것 포함). 12시, 18시: 오늘까지(지난 것 포함). */
  due: OpsTask[];
  /** 18시만: 내일 마감. */
  tomorrow: OpsTask[];
}

/** 열린 할 일 중 그 회차에 실을 것. 마감순. */
export function selectForSlot(slot: TokkiSlot, open: OpsTask[], today: string): SlotSections {
  const live = open.filter((t) => t.status === "open").sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const tomorrow = addDays(today, 1);
  if (slot === 8) return { due: live.filter((t) => t.dueOn <= addDays(today, TOKKI_AHEAD_DAYS)), tomorrow: [] };
  const due = live.filter((t) => t.dueOn <= today);
  if (slot === 12) return { due, tomorrow: [] };
  return { due, tomorrow: live.filter((t) => t.dueOn === tomorrow) };
}

/** 박람회 일정 한 줄. 8시 회차에만 싣는다. */
export interface FairEvent {
  fair: Pick<Exhibition, "id" | "name" | "startDate" | "endDate">;
  /** 7, 1, 0 = 시작까지 남은 날. "last" = 오늘이 마지막 날. */
  when: 7 | 1 | 0 | "last";
}

/** 일정 알림을 하는 날: 시작 이레 전, 하루 전, 시작일, 마지막 날(하루짜리면 시작일만). */
export function fairEvents(fairs: Pick<Exhibition, "id" | "name" | "startDate" | "endDate">[], today: string): FairEvent[] {
  const out: FairEvent[] = [];
  for (const fair of fairs) {
    const start = fair.startDate.slice(0, 10);
    const end = (fair.endDate || fair.startDate).slice(0, 10);
    const until = daysBetween(today, start);
    if (until === 7 || until === 1 || until === 0) out.push({ fair, when: until });
    else if (end === today && start < today) out.push({ fair, when: "last" });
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

/**
 * 회차를 처리했다고 적는다. 그 회차 이전 회차도 같이 적는다 — 13시에 12시를 보냈으면 8시는 늦게라도 따로 보내지 않는다.
 * 보낼 게 없어 안 보낸 회차도 처리한 것으로 적는다(같은 회차를 다시 계산하지 않게).
 */
export function markSent(state: SlotState, slot: TokkiSlot, nowMs: number): SlotState {
  const today = kstToday(nowMs);
  const prior = state.date === today ? state.sent : [];
  const sent = [...new Set([...prior, ...TOKKI_SLOTS.filter((s) => s <= slot)])].sort((a, b) => a - b);
  return { version: 1, date: today, sent };
}
