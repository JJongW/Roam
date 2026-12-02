// 지표부엉이가 박람회별로 싣는 범위와 시작, 끝 판정. 순수 — 날짜는 KST 'YYYY-MM-DD'.
//
// 보고 날(T)은 보고를 보내는 아침, 지표 날(D)은 그 전날(T = D + 1)이다. 단계("2일 남음", "3일째")는 D 기준,
// "오늘 시작" 줄만 T 기준이다(보고를 읽는 아침에 시작하는 박람회).
import { addDays, daysBetween } from "@/lib/tokki/dates";

/** "곧 열리는" 범위: 지표 날부터 이만큼 안에 시작하는 박람회. */
export const UPCOMING_DAYS = 7;

export interface FairLite {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
}

/** 지표 날(day) 기준 단계. 줄에 실린 숫자가 그날 것이라 단계도 그날로 센다. */
export type FairPhase = { kind: "upcoming"; daysLeft: number } | { kind: "running"; dayN: number; last: boolean };

const day10 = (s: string) => s.slice(0, 10);

/** 지표 날 기준 박람회 단계. 이미 끝났거나(끝난 날 < day) 7일 넘게 남았으면 null. */
export function fairPhase(fair: FairLite, day: string): FairPhase | null {
  const start = day10(fair.startDate);
  const end = day10(fair.endDate);
  if (end < day) return null;
  if (start > day) {
    const daysLeft = daysBetween(day, start);
    return daysLeft <= UPCOMING_DAYS ? { kind: "upcoming", daysLeft } : null;
  }
  return { kind: "running", dayN: daysBetween(start, day) + 1, last: end === day };
}

export function phaseLabel(p: FairPhase): string {
  if (p.kind === "upcoming") return `${p.daysLeft}일 남음`;
  return p.last ? `${p.dayN}일째, 마지막 날` : `${p.dayN}일째`;
}

/** 지표 날의 보고에 박람회별로 싣는 것: 그날 진행 중이었거나 7일 안에 열리는 것. 시작이 이른 순. */
export function openFairs(fairs: FairLite[], day: string): { fair: FairLite; phase: FairPhase }[] {
  return fairs
    .map((fair) => ({ fair, phase: fairPhase(fair, day) }))
    .filter((x): x is { fair: FairLite; phase: FairPhase } => x.phase !== null)
    .sort((a, b) => day10(a.fair.startDate).localeCompare(day10(b.fair.startDate)) || a.fair.name.localeCompare(b.fair.name));
}

/** 보고 날에 시작하는 박람회(제목 아래 "오늘 시작" 줄). */
export function startingToday(fairs: FairLite[], day: string): FairLite[] {
  const today = addDays(day, 1);
  return fairs.filter((f) => day10(f.startDate) === today);
}

/**
 * 회차 요약을 보낼 박람회: 끝난 날이 [fromDay, toDay] 안이고 아직 요약을 안 보낸 것.
 * 평소엔 fromDay = toDay = 어제(끝난 다음 날 아침). 잠들어 빠진 날이 있으면 그 기간에 끝난 것도 같이.
 */
export function endedFairsToSummarize(fairs: FairLite[], fromDay: string, toDay: string, done: Set<string>): FairLite[] {
  return fairs
    .filter((f) => {
      const end = day10(f.endDate);
      return end >= fromDay && end <= toDay && !done.has(f.id);
    })
    .sort((a, b) => day10(a.endDate).localeCompare(day10(b.endDate)) || a.name.localeCompare(b.name));
}
