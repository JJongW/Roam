import "server-only";
import type { Repository } from "@/lib/repositories/types";
import type { AppEventStat, Exhibition } from "@/lib/types";
import { addDays } from "@/lib/tokki/dates";
import { countAccounts, countDay, countNewDevices, kstDayStart, retention, topBoothsByHeartPeople, topBoothsByOpen, NEW_DEVICE_LOOKBACK_DAYS, type RankedBooth, type Ratio } from "@/lib/owl/metrics";
import { funnel as contactFunnel, type Funnel } from "@/lib/brands/board";
import { loadContactBoard } from "@/lib/brands/board-load";
import { SURVEY_ID } from "@/lib/survey/questions";
import { summarizeSurvey } from "@/lib/survey/aggregate";
import { isMissingTableError } from "@/lib/repositories/errors";
import { loadThresholds, getMetricAlertStore, type ThresholdsLoad } from "./metric-alert-server";
import type { MetricAnalysis } from "./metric-analysis";
import type { MetricThresholds } from "./metric-thresholds";
import {
  alignPrevious,
  compareWithPrevious,
  dailySeries,
  duringFair,
  eventGapWarning,
  fairNumbers,
  fairWindow,
  firstSeenVersions,
  metricWarnings,
  previousFair,
  type Comparison,
  type FairNumbers,
  type MetricWarning,
  type SeriesPoint,
} from "./fair-metrics";

/** 기록을 못 읽었으면 null. 화면은 0이 아니라 "기록 없음"이나 이유를 보인다. */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

/** 행사의 읽을 기간(개막 7일 전부터 끝난 뒤 3일까지, 오늘까지) 줄. */
export async function fairEvents(repo: Pick<Repository, "listAppEventStats">, fair: Exhibition, today: string): Promise<AppEventStat[] | null> {
  const { from, to } = fairWindow(fair, today);
  if (from > to) return [];
  return orNull(repo.listAppEventStats(kstDayStart(from), kstDayStart(addDays(to, 1)), { exhibitionId: fair.id }));
}

export interface BoothRankRow extends RankedBooth {
  name: string;
}

export interface FairMetricsView {
  fair: Exhibition;
  today: string;
  /** 앱 기록을 못 읽었으면 true(표가 없거나 연결 실패). */
  eventsError: boolean;
  during: FairNumbers;
  comparison: Comparison | null;
  /** 직전 행사가 있으나 그 기록을 못 읽었으면 이름. */
  prevName: string | null;
  series: SeriesPoint[];
  cardNewsError: boolean;
  boothsByOpen: BoothRankRow[];
  boothsByHeart: BoothRankRow[];
  warnings: MetricWarning[];
  /** 판정에 쓴 기준과 그 출처(관리자에서 바꾼 값, 기본값, 0094 적용 전). */
  thresholds: ThresholdsLoad;
  /** 분석 문장(행사가 끝난 뒤 한 번, 지표부엉이가 씀). */
  analysis: AnalysisLoad;
}

export type AnalysisLoad = { state: "ok"; analysis: MetricAnalysis } | { state: "none" } | { state: "missing" } | { state: "error" };

/** 분석 문장 읽기. 던지지 않는다. */
export async function loadAnalysis(fairId: string): Promise<AnalysisLoad> {
  try {
    const a = await getMetricAlertStore().getAnalysis(fairId);
    return a ? { state: "ok", analysis: a } : { state: "none" };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error("[metrics] 분석 문장 읽기 실패", e);
    return { state: "error" };
  }
}

export const BOOTH_RANK_LIMIT = 10;

export interface FairMetricsOptions {
  /** 판정 기준. 없으면 저장소에서 읽는다. */
  thresholds?: ThresholdsLoad;
  /** 지금 시각(이벤트 끊김 판정). 없으면 Date.now(). */
  nowMs?: number;
  /** 분석 문장을 읽지 않는다(지표부엉이가 분석을 쓰려고 숫자만 셀 때). */
  skipAnalysis?: boolean;
}

/** 행사 하나의 지표와 나빠짐. 이벤트 끊김은 같은 줄(fairEvents)에서 지난 몇 시간을 본다. */
function fairWarnings(
  fair: Exhibition,
  rows: AppEventStat[],
  during: FairNumbers,
  comparison: Comparison | null,
  t: MetricThresholds,
  nowMs: number,
): MetricWarning[] {
  const gap = eventGapWarning(fair, rows, during, nowMs, t);
  return [...metricWarnings(fair, during, comparison, t), ...(gap ? [gap] : [])];
}

export async function loadFairMetrics(
  repo: Repository,
  fair: Exhibition,
  exhibitions: Exhibition[],
  today: string,
  opts: FairMetricsOptions = {},
): Promise<FairMetricsView> {
  const prev = previousFair(fair, exhibitions);
  const [events, prevEvents, episodes, booths, thresholds, analysis] = await Promise.all([
    fairEvents(repo, fair, today),
    prev ? fairEvents(repo, prev, today) : Promise.resolve(null),
    orNull(repo.listCardNewsEpisodes({ exhibitionId: fair.id })),
    orNull(repo.listBoothsByExhibitionId(fair.id)),
    opts.thresholds ? Promise.resolve(opts.thresholds) : loadThresholds(),
    opts.skipAnalysis ? Promise.resolve<AnalysisLoad>({ state: "none" }) : loadAnalysis(fair.id),
  ]);
  const rows = events ?? [];
  const during = fairNumbers(duringFair(rows, fair, today));
  const comparison = compareWithPrevious(fair, rows, prev, prevEvents, today);
  const posts = (episodes ?? []).flatMap((e) => (e.postedAt ? [{ title: e.title, postedAt: e.postedAt }] : []));
  const names = new Map((booths ?? []).map((b) => [b.id, b.name]));
  const named = (r: RankedBooth[]) => r.map((x) => ({ ...x, name: names.get(x.boothId) ?? "이름 없는 부스" }));
  const duringRows = duringFair(rows, fair, today);
  let series = dailySeries(rows, fair, today, posts, firstSeenVersions(rows, fairWindow(fair, today).from));
  // 직전 행사 선: 그 행사 범위를 다 읽었으니(끝난 행사) 개막 후 같은 날수로 맞춰 얹는다.
  if (prev && prevEvents) series = alignPrevious(series, fair, dailySeries(prevEvents, prev, today, []), prev);
  return {
    fair,
    today,
    eventsError: events === null,
    during,
    comparison,
    prevName: prev?.name ?? null,
    series,
    cardNewsError: episodes === null,
    boothsByOpen: named(topBoothsByOpen(duringRows, BOOTH_RANK_LIMIT)),
    boothsByHeart: named(topBoothsByHeartPeople(duringRows, BOOTH_RANK_LIMIT)),
    warnings: events === null ? [] : fairWarnings(fair, rows, during, comparison, thresholds.thresholds, opts.nowMs ?? Date.now()),
    thresholds,
    analysis,
  };
}

/**
 * 홈 경고 줄과 지표부엉이 바로 알림: 기간 중이거나 끝난 지 3일 안의 행사만 본다(날짜별 추이와 같은 범위).
 * 판정은 지표 화면과 같다(metricWarnings + eventGapWarning, 기준은 metric-thresholds).
 */
export async function loadHomeMetricWarnings(
  repo: Repository,
  exhibitions: Exhibition[],
  today: string,
  opts: { thresholds?: MetricThresholds; nowMs?: number } = {},
): Promise<MetricWarning[]> {
  const t = opts.thresholds ?? (await loadThresholds()).thresholds;
  const nowMs = opts.nowMs ?? Date.now();
  const live = exhibitions.filter((f) => f.startDate.slice(0, 10) <= today && addDays((f.endDate || f.startDate).slice(0, 10), 3) >= today);
  const lists = await Promise.all(
    live.map(async (fair) => {
      const prev = previousFair(fair, exhibitions);
      const [events, prevEvents] = await Promise.all([fairEvents(repo, fair, today), prev ? fairEvents(repo, prev, today) : Promise.resolve(null)]);
      if (!events) return [];
      const during = fairNumbers(duringFair(events, fair, today));
      return fairWarnings(fair, events, during, compareWithPrevious(fair, events, prev, prevEvents, today), t, nowMs);
    }),
  );
  return lists.flat();
}

// ── 앱 사용(앱 전체, 행사로 나뉘지 않음) ──

export const APP_USAGE_DAYS = 7;

export interface AppUsageDay {
  day: string;
  /** 그날 지도 연 사람(모든 행사, 웹과 iOS 합). */
  mapOpen: number;
  newDevices: number;
  newAccounts: number;
  /** 전날 새 기기 중 그날 다시 온 기기. */
  back1: Ratio;
}

/** 어제까지 7일. 새 기기와 다시 온 비율은 앞 30일 기록이 있어야 해서 그만큼 더 읽는다. */
export async function loadAppUsage(repo: Repository, today: string): Promise<{ days: AppUsageDay[] } | null> {
  const last = addDays(today, -1);
  const first = addDays(last, -(APP_USAGE_DAYS - 1));
  const readFrom = addDays(first, -(NEW_DEVICE_LOOKBACK_DAYS + 1));
  const [events, accounts] = await Promise.all([
    orNull(repo.listAppEventStats(kstDayStart(readFrom), kstDayStart(today))),
    orNull(repo.listAccountsCreated(kstDayStart(first), kstDayStart(today))),
  ]);
  if (!events || !accounts) return null;
  const days: AppUsageDay[] = [];
  for (let d = last; d >= first; d = addDays(d, -1)) {
    const c = countDay(events, d);
    const n = countNewDevices(events, d);
    const a = countAccounts(accounts, d);
    const r = retention(events, d, 1);
    days.push({
      day: d,
      mapOpen: c.web.mapOpen + c.ios.mapOpen,
      newDevices: n.web + n.ios,
      newAccounts: a.web + a.ios + a.other,
      back1: { num: r.web.num + r.ios.num, den: r.web.den + r.ios.den },
    });
  }
  return { days };
}

// ── 브랜드 연락(고른 행사), 설문(앱 전체) ──

export async function loadContactNumbers(repo: Repository, fair: Exhibition, today: string): Promise<Funnel | null> {
  const board = await orNull(loadContactBoard(repo, fair, today));
  return board ? contactFunnel(board.rows) : null;
}

export async function loadSurveyNumbers(repo: Repository) {
  const rows = await orNull(repo.listSurveyResponses(SURVEY_ID));
  return rows ? summarizeSurvey(rows) : null;
}
