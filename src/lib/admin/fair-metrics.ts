// 관리자 지표 화면(행사 하나를 깊게, 2026-12-07 Ted PRD 인터뷰 4, 8, 시안 A)의 계산. 순수 — 날짜는 KST 'YYYY-MM-DD'.
// 숫자는 지표부엉이와 같은 함수(lib/owl/metrics.ts)로 센다. 같은 이름에 다른 숫자가 나오지 않게 여기서 새로 세지 않는다.
// 결정 기록: docs/decisions/2026-12-07_관리자-개편-3단계-지표.md
import { addDays, daysBetween, kstToday } from "@/lib/tokki/dates";
import { DEFAULT_THRESHOLDS, type MetricThresholds } from "./metric-thresholds";
import { countEvents, kstDayOf, mapLoadFailure, peopleFunnel, type PeopleFunnel, type Ratio } from "@/lib/owl/metrics";
import type { AppEventStat } from "@/lib/types";

/** 날짜별 추이: 개막 7일 전부터 끝난 뒤 3일까지. */
export const SERIES_BEFORE_DAYS = 7;
export const SERIES_AFTER_DAYS = 3;

// 나빠짐 기준 숫자는 metric-thresholds.ts 한 곳에 있다(2026-12-08 Ted PRD 인터뷰 14, 관리자에서 바꿈).

export interface FairDates {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
}

const d10 = (s: string) => s.slice(0, 10);
const endOf = (f: FairDates) => d10(f.endDate || f.startDate);

export type FairPhaseKind = "before" | "during" | "after";
export const PHASE_LABEL: Record<FairPhaseKind, string> = { before: "개막 전", during: "기간 중", after: "끝난 뒤" };

export function phaseOn(fair: FairDates, day: string): FairPhaseKind {
  if (day < d10(fair.startDate)) return "before";
  if (day > endOf(fair)) return "after";
  return "during";
}

/** 머리 줄의 단계 문장. */
export function stageText(fair: FairDates, today: string): string {
  const p = phaseOn(fair, today);
  if (p === "before") return `개막까지 ${daysBetween(today, d10(fair.startDate))}일 남았어요`;
  if (p === "during") return `기간 중 ${daysBetween(d10(fair.startDate), today) + 1}일째예요`;
  return `끝난 지 ${daysBetween(endOf(fair), today)}일이에요`;
}

/** 읽을 기간: 개막 7일 전부터 끝난 뒤 3일까지, 오늘을 넘지 않는다. to는 마지막 날(포함). */
export function fairWindow(fair: FairDates, today: string): { from: string; to: string } {
  const from = addDays(d10(fair.startDate), -SERIES_BEFORE_DAYS);
  const last = addDays(endOf(fair), SERIES_AFTER_DAYS);
  return { from, to: last < today ? last : today };
}

export const ratio = (num: number, den: number): Ratio => ({ num, den });
export const rate = (r: Ratio): number | null => (r.den > 0 ? r.num / r.den : null);
export const pct = (r: Ratio): string => {
  const v = rate(r);
  return v === null ? "기록 없음" : `${(v * 100).toFixed(1)}%`;
};

function between(events: AppEventStat[], from: string, to: string) {
  return events.filter((e) => {
    const d = kstDayOf(e.createdAt);
    return d >= from && d <= to;
  });
}

/** 기간 중(개막부터 끝날 때까지, 오늘까지) 줄. 핵심 지표와 퍼널은 이 기간으로 센다. */
export function duringFair(events: AppEventStat[], fair: FairDates, today: string): AppEventStat[] {
  const end = endOf(fair) < today ? endOf(fair) : today;
  return between(events, d10(fair.startDate), end);
}

/** 개막 후 n일(개막 날 포함) 줄. 행사끼리 비교할 때 쓴다. */
export function firstDays(events: AppEventStat[], fair: FairDates, n: number): AppEventStat[] {
  return between(events, d10(fair.startDate), addDays(d10(fair.startDate), n - 1));
}

/**
 * 직전 행사: 이 행사 개막 전에 끝난 행사 가운데 가장 늦게 끝난 것. 같은 날 끝났으면 늦게 시작한 것.
 */
export function previousFair<T extends FairDates>(fair: FairDates, all: T[]): T | null {
  const start = d10(fair.startDate);
  const before = all.filter((f) => f.id !== fair.id && endOf(f) < start);
  before.sort((a, b) => endOf(b).localeCompare(endOf(a)) || d10(b.startDate).localeCompare(d10(a.startDate)));
  return before[0] ?? null;
}

/**
 * 비교 날수: 개막 후 같은 날수로 맞춘다(Ted 12-07). 이 행사가 지난 날수(개막 날 포함, 기간을 넘지 않음)와
 * 직전 행사 기간 가운데 짧은 쪽. 아직 개막 전이면 null(비교하지 않는다).
 */
export function compareDays(fair: FairDates, prev: FairDates, today: string): number | null {
  if (today < d10(fair.startDate)) return null;
  const lastSeen = endOf(fair) < today ? endOf(fair) : today;
  const elapsed = daysBetween(d10(fair.startDate), lastSeen) + 1;
  const prevLen = daysBetween(d10(prev.startDate), endOf(prev)) + 1;
  return Math.max(1, Math.min(elapsed, prevLen));
}

export interface FairNumbers {
  funnel: PeopleFunnel;
  /** 하트 남긴 사람 / 지도 연 사람. */
  heartRate: Ratio;
  /** 다녀왔어요 남긴 사람 / 하트 남긴 사람. */
  visitRate: Ratio;
  /** 지도 열기 실패 / 지도 연 시도(둘 다 iOS만). */
  mapFail: Ratio;
}

export function fairNumbers(events: AppEventStat[]): FairNumbers {
  const funnel = peopleFunnel(events);
  return {
    funnel,
    heartRate: ratio(funnel.heart, funnel.mapOpen),
    visitRate: ratio(funnel.visit, funnel.heart),
    mapFail: mapLoadFailure(events),
  };
}

export interface Comparison {
  prevName: string;
  days: number;
  cur: FairNumbers;
  prev: FairNumbers;
}

/** 직전 행사와 개막 후 같은 날수로 맞춘 숫자. 직전 행사가 없거나 개막 전이면 null. */
export function compareWithPrevious(
  fair: FairDates,
  events: AppEventStat[],
  prev: FairDates | null,
  prevEvents: AppEventStat[] | null,
  today: string,
): Comparison | null {
  if (!prev || !prevEvents) return null;
  const days = compareDays(fair, prev, today);
  if (days === null) return null;
  return { prevName: prev.name, days, cur: fairNumbers(firstDays(events, fair, days)), prev: fairNumbers(firstDays(prevEvents, prev, days)) };
}

export interface SeriesMarker {
  /** ours: 우리가 한 일(카드뉴스 게시, 앱 새 버전), outside: 바깥 변화(개막, 폐막). */
  kind: "ours" | "outside";
  label: string;
}

/** 점 색(토큰). 우리가 한 일은 primary, 바깥 변화는 warning. 차트와 범례가 같이 쓴다. */
export const MARKER_COLOR = { ours: "var(--primary)", outside: "var(--warning)" } as const;

export interface SeriesPoint {
  day: string;
  phase: FairPhaseKind;
  /** 그날 지도 연 사람(웹과 iOS 합, 지표부엉이 countEvents). */
  mapOpen: number;
  /** 직전 행사의 같은 날(개막 후 같은 날수로 맞춘 날) 지도 연 사람. 직전 행사가 없거나 그날이 그 행사 범위 밖이면 null. */
  prevMapOpen: number | null;
  markers: SeriesMarker[];
}

/** 앱 새 버전 점: 그 버전 iOS 기록이 처음 보인 날. 읽은 기간 첫날에 이미 보인 버전은 그 전에 나온 것이라 점을 찍지 않는다. */
export function firstSeenVersions(events: AppEventStat[], from: string): { day: string; label: string }[] {
  const first = new Map<string, string>();
  for (const e of events) {
    if (e.platform !== "ios" || !e.appVersion) continue;
    const d = kstDayOf(e.createdAt);
    const seen = first.get(e.appVersion);
    if (!seen || d < seen) first.set(e.appVersion, d);
  }
  return [...first]
    .filter(([, d]) => d > from)
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .map(([v, d]) => ({ day: d, label: `iOS ${v} 처음 보임` }));
}

/**
 * 날짜별 지도 연 사람과 점. posts는 이 행사 카드뉴스 편의 올린 시각.
 * 점: 개막과 폐막(바깥 변화), 카드뉴스 게시와 앱 새 버전(우리가 한 일). prevMapOpen은 alignPrevious가 채운다.
 */
export function dailySeries(
  events: AppEventStat[],
  fair: FairDates,
  today: string,
  posts: { title: string; postedAt: string }[],
  releases: { day: string; label: string }[] = [],
): SeriesPoint[] {
  const { from, to } = fairWindow(fair, today);
  const byDay = new Map<string, AppEventStat[]>();
  for (const e of events) {
    const d = kstDayOf(e.createdAt);
    byDay.set(d, [...(byDay.get(d) ?? []), e]);
  }
  const out: SeriesPoint[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const c = countEvents(byDay.get(d) ?? []);
    const markers: SeriesMarker[] = [];
    if (d === d10(fair.startDate)) markers.push({ kind: "outside", label: "개막" });
    if (d === endOf(fair) && endOf(fair) !== d10(fair.startDate)) markers.push({ kind: "outside", label: "폐막" });
    for (const p of posts) if (kstDayOf(p.postedAt) === d) markers.push({ kind: "ours", label: `카드뉴스 게시: ${p.title}` });
    for (const r of releases) if (r.day === d) markers.push({ kind: "ours", label: r.label });
    out.push({ day: d, phase: phaseOn(fair, d), mapOpen: c.web.mapOpen + c.ios.mapOpen, prevMapOpen: null, markers });
  }
  return out;
}

/**
 * 직전 행사 선(Ted 12-08 PRD 인터뷰 15): 이 행사 개막 후 n일째 날에 직전 행사 개막 후 n일째 날 값을 놓는다.
 * 개막 전 날도 같은 날수만큼 앞으로 맞춘다. 직전 행사 범위(개막 7일 전부터 끝난 뒤 3일) 밖이면 null.
 */
export function alignPrevious(series: SeriesPoint[], fair: FairDates, prevSeries: SeriesPoint[], prev: FairDates): SeriesPoint[] {
  const prevBy = new Map(prevSeries.map((p) => [p.day, p.mapOpen]));
  const start = d10(fair.startDate);
  return series.map((p) => {
    const prevDay = addDays(d10(prev.startDate), daysBetween(start, p.day));
    return { ...p, prevMapOpen: prevBy.get(prevDay) ?? null };
  });
}

export interface MetricWarning {
  fairId: string;
  /** 종류를 더할 때는 여기에 이름을 하나 더한다. 홈 경고 줄과 지표부엉이 바로 알림은 kind로 하루 한 번을 가른다. */
  kind: "map-fail" | "heart-drop" | "event-gap";
  text: string;
}

/**
 * 나빠짐 판정. 지표 화면, 홈 경고 줄, 지표부엉이 바로 알림이 이 함수 하나를 쓴다.
 * 실패 비율은 기간 중 줄로, 하트 비율은 직전 행사와 개막 후 같은 날수로 맞춰 본다. 기준 숫자는 t(metric-thresholds.ts).
 */
export function metricWarnings(fair: FairDates, during: FairNumbers, cmp: Comparison | null, t: MetricThresholds = DEFAULT_THRESHOLDS): MetricWarning[] {
  const out: MetricWarning[] = [];
  const fail = rate(during.mapFail);
  if (fail !== null && during.mapFail.den >= t.minSample && fail > t.mapFailRate) {
    out.push({
      fairId: fair.id,
      kind: "map-fail",
      text: `${fair.name} 지도 열기 실패 비율이 ${pct(during.mapFail)}예요(실패 ${during.mapFail.num} / iOS 지도 연 시도 ${during.mapFail.den}, 기준 ${pctOf(t.mapFailRate)}, 실패는 iOS 기록만)`,
    });
  }
  if (cmp && cmp.cur.funnel.mapOpen >= t.minSample && cmp.prev.funnel.mapOpen >= t.minSample) {
    const cur = rate(cmp.cur.heartRate);
    const prev = rate(cmp.prev.heartRate);
    if (cur !== null && prev !== null && prev > 0 && cur < prev * (1 - t.heartDrop)) {
      out.push({
        fairId: fair.id,
        kind: "heart-drop",
        text: `${fair.name} 하트 남긴 비율이 ${pct(cmp.cur.heartRate)}로 직전 행사 ${cmp.prevName} ${pct(cmp.prev.heartRate)}보다 ${pctOf(t.heartDrop)} 넘게 낮아요(개막 후 ${cmp.days}일 기준)`,
      });
    }
  }
  return out;
}

const pctOf = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** KST 0시부터 지난 분. */
function kstMinutes(ms: number): number {
  const d = new Date(ms + 9 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const hhmm = (ms: number) => {
  const m = kstMinutes(ms);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/**
 * 이벤트 끊김(Ted 12-08 PRD 인터뷰 14): 행사 기간 중 운영 시간 안에서 지난 eventGapHours시간 동안 그 행사 앱 이벤트가 0건.
 * 지난 시간이 통째로 운영 시간 안일 때만 본다(아침 첫 두 시간, 끝난 뒤에는 보지 않는다).
 * 손님이 적은 행사에서 뜨지 않게, 기간 중 지도 연 사람이 최소 표본 이상인 행사만 본다.
 * events는 그 행사 줄(fairEvents). 다른 행사 줄이 섞여 있으면 빼고 센다.
 */
export function eventGapWarning(fair: FairDates, events: AppEventStat[], during: FairNumbers, nowMs: number, t: MetricThresholds = DEFAULT_THRESHOLDS): MetricWarning | null {
  if (phaseOn(fair, kstToday(nowMs)) !== "during") return null;
  const nowMin = kstMinutes(nowMs);
  if (nowMin - t.eventGapHours * 60 < t.openHour * 60 || nowMin > t.closeHour * 60) return null;
  if (during.funnel.mapOpen < t.minSample) return null;
  const since = nowMs - t.eventGapHours * 3600_000;
  let last = -Infinity;
  for (const e of events) {
    if (e.exhibitionId && e.exhibitionId !== fair.id) continue;
    const at = Date.parse(e.createdAt);
    if (at > nowMs) continue;
    if (at >= since) return null;
    if (at > last) last = at;
  }
  const lastText = Number.isFinite(last) && kstToday(last) === kstToday(nowMs) ? `오늘 마지막 기록 ${hhmm(last)}` : "오늘 기록 없음";
  return {
    fairId: fair.id,
    kind: "event-gap",
    text: `${fair.name} 앱 이벤트가 ${t.eventGapHours}시간 동안 0건이에요(운영 시간 ${t.openHour}시~${t.closeHour}시 안, ${lastText}, 기간 중 지도 연 사람 ${during.funnel.mapOpen}명)`,
  };
}
