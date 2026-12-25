// 지표부엉이의 하루 한 번 회차와 이미 보낸 회차 요약. 순수 — 시각은 인자로 받는다.
//
// 상태는 맥 파일 하나(OWL_STATE_FILE)에 둔다. 소식참새, 점검비버와 같은 이유다(보내는 곳이 맥 하나, 운영 DB에 쓰지 않음).
import { addDays, kstHour, kstToday } from "@/lib/tokki/dates";

/** 보내는 시각(KST 시). 근거는 결정 문서 "시각". */
export const OWL_HOUR = 9;

/** 잠들어 빠진 날을 몇 날까지 묶나. 그보다 오래 빠졌으면 최근 이만큼만 싣는다. */
export const MAX_CATCHUP_DAYS = 7;

/** 요약을 보낸 박람회 id를 몇 개까지 남기나. */
export const SUMMARIZED_KEEP = 200;

/** 이미 실은 목록에 없는 이름을 몇 개까지 남기나. */
export const KNOWN_UNKNOWN_KEEP = 200;

export interface OwlState {
  version: 1;
  /** 마지막으로 끝낸 회차(보고 날, KST). 그 회차는 전날 지표를 실었다. */
  lastSlot: string | null;
  /** 회차 요약을 이미 보낸 박람회 id. */
  summarized: string[];
  /** 아침 브리핑 점검 줄에 이미 실은 목록에 없는 이름("플랫폼:이름", briefing.ts unknownKey). 다음 날 또 나와도 새 발견으로 쓰지 않는다. */
  knownUnknown?: string[];
}

export const EMPTY_OWL_STATE: OwlState = { version: 1, lastSlot: null, summarized: [] };

export function parseOwlState(raw: unknown): OwlState {
  const r = raw as Partial<OwlState> | null;
  if (!r || r.version !== 1) return { ...EMPTY_OWL_STATE, summarized: [] };
  return {
    version: 1,
    lastSlot: typeof r.lastSlot === "string" ? r.lastSlot : null,
    summarized: Array.isArray(r.summarized) ? r.summarized.filter((x): x is string => typeof x === "string") : [],
    ...(Array.isArray(r.knownUnknown) ? { knownUnknown: r.knownUnknown.filter((x): x is string => typeof x === "string").slice(-KNOWN_UNKNOWN_KEEP) } : {}),
  };
}

/** 지금 시각에서 가장 최근에 지난 9시 회차의 날짜. 9시 전이면 어제 회차다. */
export function latestSlot(nowMs: number): string {
  const today = kstToday(nowMs);
  return kstHour(nowMs) >= OWL_HOUR ? today : addDays(today, -1);
}

/** 이번에 돌 회차. 이미 끝냈으면 null. 잠들어 놓친 회차는 깨어난 뒤 한 번, 가장 최근 회차로 돈다. */
export function dueSlot(state: OwlState, nowMs: number): string | null {
  const slot = latestSlot(nowMs);
  if (state.lastSlot && state.lastSlot >= slot) return null;
  return slot;
}

/**
 * 이 회차가 실을 지표 날들(오래된 것부터). 마지막이 회차 전날이다.
 * 지난 회차(lastSlot)는 lastSlot - 1까지 실었으니 lastSlot부터 싣는다. 처음이면 전날 하루.
 */
export function reportDays(state: OwlState, slot: string): string[] {
  const last = addDays(slot, -1);
  let first = state.lastSlot ?? last;
  const floor = addDays(last, -(MAX_CATCHUP_DAYS - 1));
  if (first < floor) first = floor;
  if (first > last) first = last;
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

export function rememberSummarized(list: string[], ids: string[]): string[] {
  const merged = [...list.filter((k) => !ids.includes(k)), ...ids];
  return merged.slice(-SUMMARIZED_KEEP);
}
