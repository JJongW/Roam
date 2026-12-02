// 어드민 할 일 달력의 칸 계산. 순수 — 날짜는 전부 KST 'YYYY-MM-DD' 문자열이다(dates.ts와 같은 기준).
//
// 한 달 = 그달 1일이 든 주의 일요일부터 마지막 날이 든 주의 토요일까지(4~6주).
// 박람회 기간은 주마다 막대로 자른다(주를 넘으면 다음 주에 이어진다). 겹치는 막대는 줄(lane)을 나눠 쌓는다.
// 할 일은 마감일 칸에 들어간다.
import { addDays, daysBetween } from "./dates";

export interface CalendarFair {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
}

export interface CalendarDay<T> {
  date: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  tasks: T[];
}

export interface CalendarBar {
  fairId: string;
  name: string;
  /** 주 안의 첫 칸과 끝 칸(0 = 일요일, 6 = 토요일, 끝 칸 포함). */
  start: number;
  end: number;
  /** 몇 번째 줄인지(0부터). */
  lane: number;
  /** 지난주에서 이어졌나, 다음 주로 이어지나. 막대 끝을 둥글게 할지 정한다. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

export interface CalendarWeek<T> {
  days: CalendarDay<T>[];
  bars: CalendarBar[];
  /** 이 주 막대 줄 수. */
  lanes: number;
}

const MONTH = /^(\d{4})-(\d{2})$/;

/** 주소의 ?month=2026-12를 읽는다. 틀리면 오늘의 달. */
export function monthParam(raw: string | undefined | null, today: string): string {
  const m = raw ? MONTH.exec(raw) : null;
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return raw!;
  return today.slice(0, 7);
}

/** 달 넘기기. shiftMonth('2026-12', 1) = '2027-01'. */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** '2026-12' → '2026년 12월'. */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${y}년 ${m}월`;
}

/** 요일(0 = 일요일). */
function weekday(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function lastDayOfMonth(month: string): string {
  return addDays(`${shiftMonth(month, 1)}-01`, -1);
}

/** 달력에 보이는 첫날(일요일)과 끝날(토요일). 할 일을 이 범위로 읽는다. */
export function gridRange(month: string): { from: string; to: string } {
  const first = `${month}-01`;
  const last = lastDayOfMonth(month);
  return { from: addDays(first, -weekday(first)), to: addDays(last, 6 - weekday(last)) };
}

export function monthGrid<T extends { dueOn: string }>(
  month: string,
  today: string,
  fairs: CalendarFair[],
  tasks: T[],
): CalendarWeek<T>[] {
  const { from, to } = gridRange(month);
  const byDay = new Map<string, T[]>();
  for (const t of tasks) {
    if (t.dueOn < from || t.dueOn > to) continue;
    const list = byDay.get(t.dueOn) ?? [];
    list.push(t);
    byDay.set(t.dueOn, list);
  }
  const weeks: CalendarWeek<T>[] = [];
  const count = (daysBetween(from, to) + 1) / 7;
  for (let w = 0; w < count; w += 1) {
    const ws = addDays(from, w * 7);
    const we = addDays(ws, 6);
    const days: CalendarDay<T>[] = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(ws, i);
      return { date, day: Number(date.slice(8, 10)), inMonth: date.slice(0, 7) === month, isToday: date === today, tasks: byDay.get(date) ?? [] };
    });

    // 이 주에 걸친 박람회. 먼저 시작한 것, 같으면 긴 것을 위 줄에.
    const spans = fairs
      .map((f) => ({ f, s: f.startDate.slice(0, 10), e: (f.endDate || f.startDate).slice(0, 10) }))
      .filter(({ s, e }) => s <= we && e >= ws)
      .sort((a, b) => a.s.localeCompare(b.s) || b.e.localeCompare(a.e) || a.f.name.localeCompare(b.f.name));
    const laneEnds: number[] = []; // 줄마다 마지막으로 찬 칸
    const bars: CalendarBar[] = [];
    for (const { f, s, e } of spans) {
      const start = s < ws ? 0 : daysBetween(ws, s);
      const end = e > we ? 6 : daysBetween(ws, e);
      let lane = laneEnds.findIndex((last) => last < start);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      bars.push({ fairId: f.id, name: f.name, start, end, lane, continuesBefore: s < ws, continuesAfter: e > we });
    }
    weeks.push({ days, bars, lanes: laneEnds.length });
  }
  return weeks;
}
