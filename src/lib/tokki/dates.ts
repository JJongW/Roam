// 달력토끼가 쓰는 날짜 계산. 순수 — 날짜는 전부 KST 'YYYY-MM-DD' 문자열로 다룬다.
// 시각 대신 날짜만 쓰는 이유: 마감과 박람회 날짜가 DB에 date로 있고, 하루 경계는 KST다(todayISO와 같은 기준).

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_MS = 9 * 60 * 60 * 1000;

/** KST 오늘. lib/exhibition/current.ts의 todayISO와 같은 식이다. */
export function kstToday(nowMs: number): string {
  return new Date(nowMs + KST_MS).toISOString().slice(0, 10);
}

/** KST 지금 시(0~23). */
export function kstHour(nowMs: number): number {
  return new Date(nowMs + KST_MS).getUTCHours();
}

function toUtcMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** 날짜에 n일을 더한다(음수면 뺀다). */
export function addDays(iso: string, n: number): string {
  return new Date(toUtcMs(iso) + n * DAY_MS).toISOString().slice(0, 10);
}

/** b - a 날짜 수. */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

/** '2026-12-10' → '12/10'. */
export function md(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}/${d}`;
}

/** 박람회 기간 '12/4~12/7'. 하루짜리면 '12/4'. */
export function periodLabel(start: string, end: string): string {
  return start === end ? md(start) : `${md(start)}~${md(end)}`;
}

/** 달과 날이 실제로 있는 날인가(2/30 같은 것을 거른다). */
function validMonthDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "12/10"처럼 해 없이 쓴 날짜를 어느 해로 볼지. 올해로 봐서 오늘보다 60일 넘게 지났으면 다음 해다. */
export const PAST_YEAR_WINDOW_DAYS = 60;

/**
 * 해 없는 달/날 → 'YYYY-MM-DD'. 없는 날이면 null.
 * 예: 오늘 12/20에 "1/5"는 다음 해 1/5, 오늘 12/2에 "11/30"은 올해 11/30(이틀 지난 마감도 적을 수 있다).
 */
export function resolveMonthDay(month: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    if (!validMonthDay(y, month, day)) continue;
    const iso = `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (y === year && daysBetween(iso, today) > PAST_YEAR_WINDOW_DAYS) continue;
    return iso;
  }
  return null;
}
