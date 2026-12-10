/**
 * 관리자 위쪽 행사 고르기의 거르기와 묶기(2026-12-09 Ted).
 * - 고르기에 새해 준비상점이 안 보였다. 시작일 늦은 순으로만 세워 아직 열지 않은 다음 해 행사가 위를 채웠고,
 *   목록이 창 높이에서 잘려 아래 행사로 갈 길이 없었다.
 * - 박람회가 쌓이면 긴 목록은 안 된다. 그래서 검색형으로 바꾼다.
 *   검색어가 없으면 진행 중, 다가오는(가까운 순), 최근 끝난(끝난 지 30일 안, 최근 순)만 보이고
 *   그보다 오래된 행사는 개수만 알린다. 검색하면 이름과 slug로 모두 찾는다.
 *   지금 고른 행사가 기본 목록에 없으면 맨 위에 "고른 행사"로 둔다.
 * 날짜는 YYYY-MM-DD 글자이고 오늘은 KST(`todayISO`)를 받는다.
 */
export interface FairPickerItem {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
}

export type FairPickerGroupKey = "selected" | "live" | "upcoming" | "recent" | "ended";

export const FAIR_PICKER_GROUP_LABEL: Record<FairPickerGroupKey, string> = {
  selected: "고른 행사",
  live: "진행 중",
  upcoming: "다가오는",
  recent: "최근 끝난",
  ended: "끝난",
};

/** 끝난 지 이 날수 안이면 "최근 끝난"으로 기본 목록에 남는다. */
export const RECENT_ENDED_DAYS = 30;

export interface FairPickerGroup<T extends FairPickerItem> {
  key: FairPickerGroupKey;
  label: string;
  fairs: T[];
}

export interface FairPickerList<T extends FairPickerItem> {
  groups: FairPickerGroup<T>[];
  /** 검색어가 없을 때 기본 목록에서 빠진 오래된 끝난 행사 수. 검색 중엔 0. */
  hiddenEndedCount: number;
}

/** YYYY-MM-DD에 날수를 더한다(달력 날짜라 시간대와 무관). */
export function addDaysISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, "");
}

/** 이름이나 slug에 검색어가 들어 있나. 대소문자와 띄어쓰기는 보지 않는다. */
export function matchesFairQuery(fair: Pick<FairPickerItem, "name" | "slug">, query: string): boolean {
  const q = normalize(query);
  if (!q) return true;
  return normalize(fair.name).includes(q) || normalize(fair.slug).includes(q);
}

const byEndAsc = (a: FairPickerItem, b: FairPickerItem) =>
  a.endDate.localeCompare(b.endDate) || a.startDate.localeCompare(b.startDate);
const byStartAsc = (a: FairPickerItem, b: FairPickerItem) =>
  a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate);
const byEndDesc = (a: FairPickerItem, b: FairPickerItem) =>
  b.endDate.localeCompare(a.endDate) || b.startDate.localeCompare(a.startDate);

export function buildFairPickerList<T extends FairPickerItem>(
  fairs: T[],
  opts: { today: string; query?: string; selectedId?: string },
): FairPickerList<T> {
  const { today, query = "", selectedId } = opts;
  const searching = normalize(query) !== "";
  const recentFrom = addDaysISO(today, -RECENT_ENDED_DAYS);

  const live: T[] = [];
  const upcoming: T[] = [];
  const recent: T[] = [];
  const ended: T[] = [];
  for (const f of fairs) {
    if (searching && !matchesFairQuery(f, query)) continue;
    if (f.endDate < today) (f.endDate >= recentFrom ? recent : ended).push(f);
    else if (f.startDate > today) upcoming.push(f);
    else live.push(f);
  }
  live.sort(byEndAsc);
  upcoming.sort(byStartAsc);
  recent.sort(byEndDesc);
  ended.sort(byEndDesc);

  const groups: FairPickerGroup<T>[] = [];
  let hiddenEndedCount = 0;
  if (!searching) {
    const pinned = selectedId ? ended.find((f) => f.id === selectedId) : undefined;
    if (pinned) groups.push({ key: "selected", label: FAIR_PICKER_GROUP_LABEL.selected, fairs: [pinned] });
    hiddenEndedCount = ended.length - (pinned ? 1 : 0);
  }
  groups.push(
    { key: "live", label: FAIR_PICKER_GROUP_LABEL.live, fairs: live },
    { key: "upcoming", label: FAIR_PICKER_GROUP_LABEL.upcoming, fairs: upcoming },
    { key: "recent", label: FAIR_PICKER_GROUP_LABEL.recent, fairs: recent },
  );
  if (searching) groups.push({ key: "ended", label: FAIR_PICKER_GROUP_LABEL.ended, fairs: ended });
  return { groups: groups.filter((g) => g.fairs.length > 0), hiddenEndedCount };
}

/** "12-04~12-06". 하루짜리는 "12-04". */
export function fairDateRange(startDate: string, endDate: string): string {
  const s = startDate.slice(5, 10);
  const e = endDate.slice(5, 10);
  return s === e ? s : `${s}~${e}`;
}
