// 지표부엉이 숫자 세기. 순수 — 저장소가 준 줄을 받아 날짜(KST)와 플랫폼으로 나눠 센다.
//
// 숫자 정의(결정 문서 "숫자 정의"와 같다):
// - 하루 = KST 0시부터 다음 0시까지, 서버가 받은 시각(created_at) 기준.
// - 사람(기기) = anon_id. 웹과 iOS 모두 로그인 없이 쓰므로 계정이 아니라 설치(브라우저) 단위로 센다.
// - 지도 연 사람 = map_load_result를 보낸 기기 수(성공, 실패 모두. 지도를 열려고 한 사람).
// - 하트 = heart_add 수(스낵바 되돌리기로 다시 남긴 것 undo:true는 뺀다).
// - 다녀왔어요 = visit_mark 수.
// - 검색 사용 = search_submit을 보낸 기기 수.
// - 로그인 = login_complete를 보낸 기기 수. 괄호 안 "제안"은 login_prompt_shown을 본 기기 수.
// - 새 사용자 = 그날 만든 계정(app_user). provider로 플랫폼을 가른다.
// - 새 기기 = 그날 이벤트가 있고 앞선 30일 동안 이벤트가 없던 기기.
// - 다시 온 비율 1일 = 전날 새 기기 중 그날 다시 이벤트가 있는 기기 / 전날 새 기기.
// - 다시 온 비율 7일 = 7일 전 새 기기 중 그 뒤 7일 안에(그날까지) 다시 이벤트가 있는 기기 / 7일 전 새 기기.
import { addDays, kstToday } from "@/lib/tokki/dates";
import type { AppEventStat, NewAccount } from "@/lib/types";
import { EVENTS_BY_PLATFORM, METRIC_EVENTS, OWL_PLATFORMS, WATCH_EVENTS, type OwlPlatform } from "./events";

/** 새 기기를 가를 때 얼마나 뒤를 보나. */
export const NEW_DEVICE_LOOKBACK_DAYS = 30;

export type PerPlatform<T> = Record<OwlPlatform, T>;

/** KST 날짜의 0시(ISO). */
export function kstDayStart(day: string): string {
  return new Date(`${day}T00:00:00+09:00`).toISOString();
}

export function kstDayOf(iso: string): string {
  return kstToday(Date.parse(iso));
}

function isOwlPlatform(p: string): p is OwlPlatform {
  return p === "web" || p === "ios";
}

/** 기기 열쇠. anon_id가 없는 줄(옛 모양)은 계정으로, 둘 다 없으면 세지 않는다. */
function deviceKey(e: AppEventStat): string | null {
  return e.anonId ?? (e.userId ? `u:${e.userId}` : null);
}

export interface DayCounts {
  mapOpen: number;
  heart: number;
  visit: number;
  search: number;
  loginDone: number;
  loginPrompt: number;
  /** 그날 받은 이벤트 수(이름 상관없이). */
  total: number;
  byName: Record<string, number>;
}

const emptyCounts = (): DayCounts => ({ mapOpen: 0, heart: 0, visit: 0, search: 0, loginDone: 0, loginPrompt: 0, total: 0, byName: {} });

/** 기간(여러 날) 안의 줄을 플랫폼별로 센다. 고유 기기 수는 기간 전체에서 한 번. */
export function countEvents(events: AppEventStat[]): PerPlatform<DayCounts> {
  const out: PerPlatform<DayCounts> = { web: emptyCounts(), ios: emptyCounts() };
  const sets: PerPlatform<Record<"mapOpen" | "search" | "loginDone" | "loginPrompt", Set<string>>> = {
    web: { mapOpen: new Set(), search: new Set(), loginDone: new Set(), loginPrompt: new Set() },
    ios: { mapOpen: new Set(), search: new Set(), loginDone: new Set(), loginPrompt: new Set() },
  };
  for (const e of events) {
    if (!isOwlPlatform(e.platform)) continue;
    const c = out[e.platform];
    const s = sets[e.platform];
    c.total += 1;
    c.byName[e.name] = (c.byName[e.name] ?? 0) + 1;
    const key = deviceKey(e);
    if (e.name === METRIC_EVENTS.heart && !e.undo) c.heart += 1;
    if (e.name === METRIC_EVENTS.visit) c.visit += 1;
    if (!key) continue;
    if (e.name === METRIC_EVENTS.mapOpen) s.mapOpen.add(key);
    if (e.name === METRIC_EVENTS.search) s.search.add(key);
    if (e.name === METRIC_EVENTS.loginDone) s.loginDone.add(key);
    if (e.name === METRIC_EVENTS.loginPrompt) s.loginPrompt.add(key);
  }
  for (const p of OWL_PLATFORMS) {
    out[p].mapOpen = sets[p].mapOpen.size;
    out[p].search = sets[p].search.size;
    out[p].loginDone = sets[p].loginDone.size;
    out[p].loginPrompt = sets[p].loginPrompt.size;
  }
  return out;
}

/** 그날(KST) 줄만. exhibitionId를 주면 그 박람회 줄만. */
export function eventsOn(events: AppEventStat[], day: string, exhibitionId?: string): AppEventStat[] {
  return events.filter((e) => kstDayOf(e.createdAt) === day && (!exhibitionId || e.exhibitionId === exhibitionId));
}

export function countDay(events: AppEventStat[], day: string, exhibitionId?: string): PerPlatform<DayCounts> {
  return countEvents(eventsOn(events, day, exhibitionId));
}

/**
 * 계정의 플랫폼. 웹 Google은 "google", iOS는 "apple_ios", "google_ios"(api/auth/{apple,google}).
 * 닉네임 계정(provider 없음)은 웹에서만 만든다(/api/auth/login, iOS는 부르지 않는다).
 */
export function accountPlatform(provider: string | null): OwlPlatform | null {
  if (!provider) return "web";
  if (provider.endsWith("_ios")) return "ios";
  if (provider === "google") return "web";
  return null;
}

export interface AccountCounts extends PerPlatform<number> {
  /** provider로 가르지 못한 계정. */
  other: number;
}

export function countAccounts(accounts: NewAccount[], day?: string): AccountCounts {
  const out: AccountCounts = { web: 0, ios: 0, other: 0 };
  for (const a of accounts) {
    if (day && kstDayOf(a.createdAt) !== day) continue;
    const p = accountPlatform(a.provider);
    if (p) out[p] += 1;
    else out.other += 1;
  }
  return out;
}

/** 기기마다 이벤트가 있던 날(KST)들. */
function activeDays(events: AppEventStat[]): PerPlatform<Map<string, Set<string>>> {
  const out: PerPlatform<Map<string, Set<string>>> = { web: new Map(), ios: new Map() };
  for (const e of events) {
    if (!isOwlPlatform(e.platform)) continue;
    const key = deviceKey(e);
    if (!key) continue;
    const m = out[e.platform];
    const day = kstDayOf(e.createdAt);
    const set = m.get(key) ?? new Set<string>();
    set.add(day);
    m.set(key, set);
  }
  return out;
}

function isNewOn(days: Set<string>, day: string): boolean {
  if (!days.has(day)) return false;
  const from = addDays(day, -NEW_DEVICE_LOOKBACK_DAYS);
  for (const d of days) if (d >= from && d < day) return false;
  return true;
}

/** 그날 새 기기 수. events는 그날 앞 30일을 품어야 한다. */
export function countNewDevices(events: AppEventStat[], day: string): PerPlatform<number> {
  const act = activeDays(events);
  const out: PerPlatform<number> = { web: 0, ios: 0 };
  for (const p of OWL_PLATFORMS) for (const days of act[p].values()) if (isNewOn(days, day)) out[p] += 1;
  return out;
}

export interface Ratio {
  num: number;
  den: number;
}

/**
 * 다시 온 비율. gap 1: 전날 새 기기가 그날 다시 왔나. gap 7: 7일 전 새 기기가 그 뒤 7일 안에(그날까지) 다시 왔나.
 * events는 (그날 - gap - 30일)부터 그날까지를 품어야 한다.
 */
export function retention(events: AppEventStat[], day: string, gap: 1 | 7): PerPlatform<Ratio> {
  const act = activeDays(events);
  const cohortDay = addDays(day, -gap);
  const out: PerPlatform<Ratio> = { web: { num: 0, den: 0 }, ios: { num: 0, den: 0 } };
  for (const p of OWL_PLATFORMS) {
    for (const days of act[p].values()) {
      if (!isNewOn(days, cohortDay)) continue;
      out[p].den += 1;
      const back = [...days].some((d) => d > cohortDay && d <= day);
      if (back) out[p].num += 1;
    }
  }
  return out;
}

export interface ZeroCheck {
  /** 그날 그 플랫폼에서 받은 이벤트가 하나도 없다. */
  allZero: boolean;
  /** 지켜보는 이름(WATCH_EVENTS) 중 0건. allZero면 비운다. */
  zero: string[];
  /** 고정 목록(events.ts)에 없는 이름과 건수. 앱이 새 이름을 보내기 시작했거나 이름이 바뀌었다. */
  unknown: { name: string; count: number }[];
}

export function zeroCheck(counts: PerPlatform<DayCounts>): PerPlatform<ZeroCheck> {
  const out = {} as PerPlatform<ZeroCheck>;
  for (const p of OWL_PLATFORMS) {
    const c = counts[p];
    const known = new Set(EVENTS_BY_PLATFORM[p]);
    out[p] = {
      allZero: c.total === 0,
      zero: c.total === 0 ? [] : WATCH_EVENTS[p].filter((n) => !c.byName[n]),
      unknown: Object.entries(c.byName)
        .filter(([n]) => !known.has(n))
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    };
  }
  return out;
}

export interface RankedBooth {
  boothId: string;
  count: number;
}

/** 박람회 기간의 인기 부스: 부스 카드를 연 기기 수(웹과 iOS 합). */
export function topBoothsByOpen(events: AppEventStat[], limit = 5): RankedBooth[] {
  const m = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.name !== METRIC_EVENTS.boothOpen || !e.boothId || !isOwlPlatform(e.platform)) continue;
    const key = deviceKey(e);
    if (!key) continue;
    const set = m.get(e.boothId) ?? new Set<string>();
    set.add(key);
    m.set(e.boothId, set);
  }
  return rank([...m.entries()].map(([boothId, s]) => ({ boothId, count: s.size })), limit);
}

/** 박람회 기간의 하트 상위: heart_add 수(되돌리기 빼고, 웹과 iOS 합). */
export function topBoothsByHeart(events: AppEventStat[], limit = 5): RankedBooth[] {
  const m = new Map<string, number>();
  for (const e of events) {
    if (e.name !== METRIC_EVENTS.heart || e.undo || !e.boothId || !isOwlPlatform(e.platform)) continue;
    m.set(e.boothId, (m.get(e.boothId) ?? 0) + 1);
  }
  return rank([...m.entries()].map(([boothId, count]) => ({ boothId, count })), limit);
}

function rank(rows: RankedBooth[], limit: number): RankedBooth[] {
  return rows.sort((a, b) => b.count - a.count || a.boothId.localeCompare(b.boothId)).slice(0, limit);
}

/** 박람회 기간에 지도를 이틀 이상(서로 다른 KST 날짜) 연 기기 / 지도를 연 기기. */
export function mapReturn(events: AppEventStat[]): PerPlatform<Ratio> {
  const out: PerPlatform<Ratio> = { web: { num: 0, den: 0 }, ios: { num: 0, den: 0 } };
  const m: PerPlatform<Map<string, Set<string>>> = { web: new Map(), ios: new Map() };
  for (const e of events) {
    if (e.name !== METRIC_EVENTS.mapOpen || !isOwlPlatform(e.platform)) continue;
    const key = deviceKey(e);
    if (!key) continue;
    const set = m[e.platform].get(key) ?? new Set<string>();
    set.add(kstDayOf(e.createdAt));
    m[e.platform].set(key, set);
  }
  for (const p of OWL_PLATFORMS) {
    for (const days of m[p].values()) {
      out[p].den += 1;
      if (days.size >= 2) out[p].num += 1;
    }
  }
  return out;
}

// ── 사람(기기) 단위 퍼널(관리자 지표 화면, 2026-12-07 Ted PRD 인터뷰 8) ──
// 위의 하트(heart), 다녀왔어요(visit)는 건수다. 지표 화면 퍼널은 같은 기기를 따라 사람으로 센다.
// 이름이 겹치지 않게 화면은 "하트 남긴 사람", "다녀왔어요 남긴 사람"으로 부르고 건수는 보이지 않는다.
// 기기 열쇠는 플랫폼을 붙여 웹과 iOS를 더한다(countEvents를 플랫폼별로 더한 값과 같다).

function platformDevice(e: AppEventStat): string | null {
  if (!isOwlPlatform(e.platform)) return null;
  const key = deviceKey(e);
  return key ? `${e.platform}:${key}` : null;
}

export interface PeopleFunnel {
  /** map_load_result를 보낸 기기. */
  mapOpen: number;
  /** 그 가운데 heart_add(되돌리기 빼고)를 보낸 기기. */
  heart: number;
  /** 그 가운데 visit_mark를 보낸 기기. 하트 없이 다녀왔어요만 남긴 기기는 빠진다. */
  visit: number;
}

export function peopleFunnel(events: AppEventStat[]): PeopleFunnel {
  const map = new Set<string>();
  const heart = new Set<string>();
  const visit = new Set<string>();
  for (const e of events) {
    const k = platformDevice(e);
    if (!k) continue;
    if (e.name === METRIC_EVENTS.mapOpen) map.add(k);
    else if (e.name === METRIC_EVENTS.heart && !e.undo) heart.add(k);
    else if (e.name === METRIC_EVENTS.visit) visit.add(k);
  }
  const heartPeople = [...heart].filter((k) => map.has(k));
  const heartSet = new Set(heartPeople);
  return { mapOpen: map.size, heart: heartPeople.length, visit: [...visit].filter((k) => heartSet.has(k)).length };
}

/**
 * 지도 열기 실패 비율: iOS map_load_result 가운데 props.ok가 false인 건수 / iOS map_load_result 건수(iOS 지도 연 시도).
 * 웹은 성공(ok true)만 보내서 분모에 넣으면 실패 비율이 낮게 보인다. 그래서 분자와 분모 모두 iOS만 센다(헤더 반복 3, 2026-12-07).
 */
export function mapLoadFailure(events: AppEventStat[]): Ratio {
  const out = { num: 0, den: 0 };
  for (const e of events) {
    if (e.name !== METRIC_EVENTS.mapOpen || e.platform !== "ios") continue;
    out.den += 1;
    if (e.loadOk === false) out.num += 1;
  }
  return out;
}

/** 부스마다 하트 남긴 기기 수(되돌리기 빼고, 웹과 iOS 합). topBoothsByHeart(건수)와 다르다. */
export function topBoothsByHeartPeople(events: AppEventStat[], limit = 5): RankedBooth[] {
  const m = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.name !== METRIC_EVENTS.heart || e.undo || !e.boothId) continue;
    const k = platformDevice(e);
    if (!k) continue;
    const set = m.get(e.boothId) ?? new Set<string>();
    set.add(k);
    m.set(e.boothId, set);
  }
  return rank([...m.entries()].map(([boothId, s]) => ({ boothId, count: s.size })), limit);
}
