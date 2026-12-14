// 인스타 성과 수집과 읽기(0088). 수집은 Vercel Cron /api/cron/ig-insights가 하루 한 번, 읽기는 지표 > 인스타,
// 콘텐츠 > 게시된 회차 성과, 지표부엉이가 한다. 결정 기록: docs/decisions/2026-12-08_인스타-성과-수집.md
//
// 이 파일은 저장소와 Graph 호출을 받아서만 쓴다(테스트는 mock fetch와 메모리 저장소). 토큰은 부르는 쪽이
// 기존 로더(token.ts loadIgToken)로 구해 graphGetter에 넘기고, 헤더로만 보낸다.
import { slackEscape } from "@/lib/articles/slack";
import { kstToday } from "@/lib/tokki/dates";

export const IG_METRICS = [
  "reach",
  "views",
  "saved",
  "shares",
  "likes",
  "comments",
  "total_interactions",
  "profile_visits",
  "follows",
] as const;
export type IgMetric = (typeof IG_METRICS)[number];
export type IgMetrics = Partial<Record<IgMetric, number | null>>;

export interface IgAccountDay {
  /** KST 날짜. */
  day: string;
  followers: number;
  mediaCount: number | null;
  fetchedAt: string;
}

export interface IgMediaSnapshot {
  mediaId: string;
  fetchedAt: string;
  postedAt: string;
  mediaType: string | null;
  permalink: string | null;
  captionHead: string | null;
  ageHours: number;
  metrics: IgMetrics;
  insightsError: string | null;
}

export interface IgInsightsStore {
  upsertAccountDay(row: IgAccountDay): Promise<void>;
  /** 같은 (media_id, fetched_at)은 다시 쓰지 않는다(백필을 두 번 돌려도 같다). 돌려준 수 = 넘긴 줄 수. */
  addMediaSnapshots(rows: IgMediaSnapshot[]): Promise<number>;
  /** 게시물마다 마지막으로 읽은 시각. */
  lastFetchedAt(mediaIds: string[]): Promise<Map<string, string>>;
  listAccountDays(fromDay: string): Promise<IgAccountDay[]>;
  /** postedSince 뒤에 올린 게시물, 또는 mediaIds에 든 게시물의 모든 읽기. 둘 다 주면 합친다. */
  listMediaSnapshots(q: { postedSince?: string; mediaIds?: string[] }): Promise<IgMediaSnapshot[]>;
}

// ── 수집 ──

/** 최근 며칠 안 게시물을 읽나. */
export const COLLECT_DAYS = 30;
/** 게시 뒤 이 시간 안에는 매일 읽는다. 7일(168시간) 값을 놓치지 않게 하루를 더 둔다. */
export const DAILY_HOURS = 192;
/** 그 뒤 30일까지는 일주일에 한 번. */
export const WEEKLY_HOURS = 7 * 24;
const MAX_PAGES = 5;

// 릴스와 동영상은 profile_visits, follows를 주지 않아 같이 요청하면 전체가 실패한다(2026-10-20 Roam-design 확인).
const BASE: IgMetric[] = ["reach", "views", "saved", "shares", "likes", "comments", "total_interactions"];
export function metricsFor(mediaType: string | null | undefined): IgMetric[] {
  return mediaType === "CAROUSEL_ALBUM" || mediaType === "IMAGE" ? [...BASE, "profile_visits", "follows"] : BASE;
}

type InsightDatum = { name: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } };

/** API 응답(insights.data)을 { reach: 107, ... }로 편다. 숫자가 아니면 비운다(지어내지 않는다). */
export function flattenInsights(data: InsightDatum[]): IgMetrics {
  const out: IgMetrics = {};
  for (const d of data) {
    if (!(IG_METRICS as readonly string[]).includes(d.name)) continue;
    const v = d.values?.[0]?.value ?? d.total_value?.value;
    out[d.name as IgMetric] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return out;
}

export function captionHead(caption: string | null | undefined): string | null {
  const first = (caption ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  if (!first) return null;
  return first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

/** Graph가 주는 게시물 한 개(/me/media, /{media-id}의 fields). */
export type IgMediaItem = { id: string; timestamp: string; media_type?: string; permalink?: string; caption?: string };

/**
 * 게시 직후(ig:publish --publish)나 수집 전 잇기에서 남기는 기본 줄. 숫자 칸은 비워 둔다(지어내지 않는다).
 * 표의 키가 (media_id, fetched_at)이라 cron이 나중에 다른 fetched_at으로 숫자 줄을 쌓아도 겹치거나 덮지 않는다.
 * 숫자가 없어 hasMetrics가 거짓이므로 24시간, 7일, 마지막 값 고르기에도 들어가지 않는다.
 */
export function stubSnapshot(item: IgMediaItem, nowMs: number): IgMediaSnapshot {
  const posted = Date.parse(item.timestamp);
  const postedMs = Number.isNaN(posted) ? nowMs : posted;
  return {
    mediaId: item.id,
    fetchedAt: new Date(nowMs).toISOString(),
    postedAt: new Date(postedMs).toISOString(),
    mediaType: item.media_type ?? null,
    permalink: item.permalink ?? null,
    captionHead: captionHead(item.caption),
    ageHours: Math.max(0, Math.round((nowMs - postedMs) / 36e5)),
    metrics: {},
    insightsError: null,
  };
}

export type GraphGet = (path: string, params?: Record<string, string>) => Promise<unknown>;

/**
 * Instagram API(graph.instagram.com) 읽기. 토큰은 Authorization 헤더로만 보내 주소, 오류 문장, 로그에 섞이지 않는다.
 * 그래도 오류 문장에 토큰 글자가 보이면 지운다.
 */
export function graphGetter({
  token,
  fetchImpl = fetch,
  version = "v23.0",
}: {
  token: string;
  fetchImpl?: typeof fetch;
  version?: string;
}): GraphGet {
  return async (path, params = {}) => {
    const u = new URL(`https://graph.instagram.com/${version}${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const res = await fetchImpl(u, { headers: { Authorization: `Bearer ${token}` } });
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } };
    if (!res.ok || json.error) {
      const message = String(json.error?.message ?? res.statusText).replaceAll(token, "[token]");
      throw new Error(`Instagram API ${res.status}: ${message} (code ${json.error?.code ?? "?"})`);
    }
    return json;
  };
}

/** 이번에 읽을 게시물인가. 192시간 안은 매일, 30일까지는 마지막 읽기에서 일주일이 지났을 때. */
export function needsRead(postedAt: string, lastFetchedAt: string | undefined, nowMs: number): boolean {
  const age = (nowMs - Date.parse(postedAt)) / 36e5;
  if (age < 0 || age > COLLECT_DAYS * 24) return false;
  if (age < DAILY_HOURS || !lastFetchedAt) return true;
  // 한 시간 여유: 매일 같은 시각에 돌아 6일 23시간째에 걸려 한 주를 더 미루지 않게.
  return nowMs - Date.parse(lastFetchedAt) >= (WEEKLY_HOURS - 1) * 36e5;
}

type MediaItem = IgMediaItem;
export type MediaPage = { data?: MediaItem[]; paging?: { cursors?: { after?: string }; next?: string } };

/** /me/media 한 번에 받는 수와 넘기는 쪽 수 상한. 수집과 주소로 찾기가 같이 쓴다. */
export const MEDIA_PAGE_SIZE = 50;
export const MEDIA_MAX_PAGES = MAX_PAGES;
export const MEDIA_FIELDS = "id,timestamp,media_type,permalink,caption";

export interface CollectResult {
  followers: number;
  /** 30일 안 게시물 수. */
  recent: number;
  /** 이번에 읽은 게시물 수. */
  read: number;
  /** 지표를 읽지 못한 게시물 수(이유는 그 줄 insights_error). */
  failed: number;
}

/** 하루 한 번 수집. 계정 숫자 하루치와 읽을 게시물의 숫자를 쌓는다. 계정이나 목록을 못 읽으면 던진다. */
export async function collectInsights({
  get,
  store,
  nowMs = Date.now(),
}: {
  get: GraphGet;
  store: IgInsightsStore;
  nowMs?: number;
}): Promise<CollectResult> {
  const fetchedAt = new Date(nowMs).toISOString();
  const me = (await get("/me", { fields: "followers_count,media_count" })) as { followers_count?: unknown; media_count?: unknown };
  if (typeof me.followers_count !== "number") throw new Error("계정 숫자에 팔로워 수가 없어요. 토큰 권한을 확인해 주세요");

  const since = nowMs - COLLECT_DAYS * 864e5;
  const items: MediaItem[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = (await get("/me/media", {
      fields: MEDIA_FIELDS,
      limit: String(MEDIA_PAGE_SIZE),
      ...(after ? { after } : {}),
    })) as MediaPage;
    const data = res.data ?? [];
    items.push(...data);
    after = res.paging?.cursors?.after;
    // 최신순으로 온다. 30일보다 오래된 게시물이 보이면 그 뒤는 볼 필요가 없다.
    if (!res.paging?.next || !after || data.some((m) => Date.parse(m.timestamp) < since)) break;
  }
  const recent = items.filter((m) => Date.parse(m.timestamp) >= since);
  const last = await store.lastFetchedAt(recent.map((m) => m.id));
  const due = recent.filter((m) => needsRead(m.timestamp, last.get(m.id), nowMs));

  const rows: IgMediaSnapshot[] = [];
  for (const m of due) {
    let metrics: IgMetrics = {};
    let insightsError: string | null = null;
    try {
      const r = (await get(`/${m.id}/insights`, { metric: metricsFor(m.media_type).join(",") })) as { data?: InsightDatum[] };
      metrics = flattenInsights(r.data ?? []);
    } catch (e) {
      insightsError = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    }
    rows.push({
      mediaId: m.id,
      fetchedAt,
      postedAt: new Date(Date.parse(m.timestamp)).toISOString(),
      mediaType: m.media_type ?? null,
      permalink: m.permalink ?? null,
      captionHead: captionHead(m.caption),
      ageHours: Math.max(0, Math.round((nowMs - Date.parse(m.timestamp)) / 36e5)),
      metrics,
      insightsError,
    });
  }
  // 계정 숫자를 먼저 쓴다. 게시물 쓰기가 실패해도 팔로워 추이는 남는다(둘 다 실패는 던진다).
  await store.upsertAccountDay({
    day: kstToday(nowMs),
    followers: me.followers_count,
    mediaCount: typeof me.media_count === "number" ? me.media_count : null,
    fetchedAt,
  });
  if (rows.length) await store.addMediaSnapshots(rows);
  return { followers: me.followers_count, recent: recent.length, read: rows.length, failed: rows.filter((r) => r.insightsError).length };
}

// ── 백필(Roam-design docs/content/engine/performance/snapshots/*.json) ──

type SnapshotFile = {
  fetchedAt?: unknown;
  account?: { followers?: unknown; mediaCount?: unknown };
  media?: Array<Record<string, unknown>>;
};

/** 10-20 파일은 지표 이름이 camelCase다. */
const FILE_KEY: Partial<Record<IgMetric, string>> = { total_interactions: "totalInteractions", profile_visits: "profileVisits" };

/** 여러 파일에서 게시물 주소 → media id. 10-20 파일엔 mediaId가 없어 10-21 파일의 같은 주소로 찾는다. */
export function mediaIdsByPermalink(files: unknown[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) {
    for (const m of (f as SnapshotFile)?.media ?? []) {
      if (typeof m.mediaId === "string" && typeof m.permalink === "string") out.set(m.permalink, m.mediaId);
    }
  }
  return out;
}

export type SnapshotFileRows =
  | { ok: true; account: IgAccountDay | null; media: IgMediaSnapshot[]; approxTime: boolean; skipped: string[] }
  | { ok: false; reason: string };

/**
 * 손으로 모은 스냅숏 파일 하나를 표 줄로 바꾼다. 10-20 파일은 읽은 시각이 날짜뿐이라 그날 정오(KST)로 두고
 * approxTime을 켠다(최대 12시간 틀릴 수 있다). mediaId가 없는 줄은 byPermalink로 찾고, 못 찾으면 skipped에 남긴다.
 */
export function rowsFromSnapshotFile(raw: unknown, byPermalink: Map<string, string> = new Map()): SnapshotFileRows {
  const f = raw as SnapshotFile;
  if (!f || typeof f !== "object" || !Array.isArray(f.media)) return { ok: false, reason: "media 목록이 없어요" };
  const stamp = typeof f.fetchedAt === "string" ? f.fetchedAt : "";
  const approxTime = /^\d{4}-\d{2}-\d{2}$/.test(stamp);
  const fetchedMs = approxTime ? Date.parse(`${stamp}T12:00:00+09:00`) : Date.parse(stamp);
  if (Number.isNaN(fetchedMs)) return { ok: false, reason: `fetchedAt을 읽지 못했어요: ${String(f.fetchedAt)}` };
  const iso = new Date(fetchedMs).toISOString();
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

  const media: IgMediaSnapshot[] = [];
  const skipped: string[] = [];
  for (const m of f.media) {
    const permalink = typeof m.permalink === "string" ? m.permalink : null;
    const mediaId = typeof m.mediaId === "string" ? m.mediaId : permalink ? byPermalink.get(permalink) : undefined;
    if (!mediaId || typeof m.timestamp !== "string" || Number.isNaN(Date.parse(m.timestamp))) {
      skipped.push(permalink ?? "주소 기록 없음");
      continue;
    }
    const metrics: IgMetrics = {};
    for (const k of IG_METRICS) {
      const key = k in m ? k : FILE_KEY[k];
      if (key && key in m) metrics[k] = num(m[key]);
    }
    media.push({
      mediaId,
      fetchedAt: iso,
      postedAt: new Date(Date.parse(m.timestamp)).toISOString(),
      mediaType: typeof m.type === "string" ? m.type : null,
      permalink,
      captionHead: null,
      ageHours: Math.max(0, Math.round((fetchedMs - Date.parse(m.timestamp)) / 36e5)),
      metrics,
      insightsError: typeof m.insightsError === "string" ? m.insightsError.slice(0, 300) : null,
    });
  }
  const followers = num(f.account?.followers);
  const account = followers === null ? null : { day: kstToday(fetchedMs), followers, mediaCount: num(f.account?.mediaCount), fetchedAt: iso };
  return { ok: true, account, media, approxTime, skipped };
}

// ── 읽기(화면, 부엉이) ──

/** 24시간 값은 게시 뒤 24~72시간, 7일 값은 168~216시간 사이 첫 읽기. 그 안에 읽은 게 없으면 없음(가까운 값으로 메우지 않는다). */
export const POINT_WINDOW_HOURS = 48;

/**
 * 숫자가 하나라도 있는 읽기인가. 게시 직후나 잇기 때 남기는 기본 줄(stubSnapshot)은 숫자가 없어 24시간, 7일, 마지막 값으로 고르지 않는다.
 */
export function hasMetrics(s: IgMediaSnapshot): boolean {
  return !s.insightsError && IG_METRICS.some((k) => typeof s.metrics[k] === "number");
}

export function pointAt(snaps: IgMediaSnapshot[], hours: number): IgMediaSnapshot | null {
  return (
    snaps
      .filter((s) => hasMetrics(s) && s.ageHours >= hours && s.ageHours < hours + POINT_WINDOW_HOURS)
      .sort((a, b) => a.ageHours - b.ageHours)[0] ?? null
  );
}

export interface IgPostView {
  mediaId: string;
  postedAt: string;
  mediaType: string | null;
  permalink: string | null;
  captionHead: string | null;
  at24h: IgMediaSnapshot | null;
  at7d: IgMediaSnapshot | null;
  /** 지표 숫자가 있는 마지막 줄(기본 줄과 실패 줄은 뺀다). */
  latest: IgMediaSnapshot | null;
  /** 마지막 읽기가 실패였으면 그 이유. */
  lastError: string | null;
}

/** 읽기들을 게시물 하나씩으로 묶는다. 최근 올린 것 먼저. 캡션, 주소는 가장 최근 읽기에서. */
export function postViews(snaps: IgMediaSnapshot[]): IgPostView[] {
  const by = new Map<string, IgMediaSnapshot[]>();
  for (const s of snaps) by.set(s.mediaId, [...(by.get(s.mediaId) ?? []), s]);
  return [...by.entries()]
    .map(([mediaId, list]) => {
      const sorted = [...list].sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));
      const newest = sorted[sorted.length - 1];
      const okRows = sorted.filter(hasMetrics);
      return {
        mediaId,
        postedAt: newest.postedAt,
        mediaType: newest.mediaType,
        permalink: [...sorted].reverse().find((s) => s.permalink)?.permalink ?? null,
        captionHead: [...sorted].reverse().find((s) => s.captionHead)?.captionHead ?? null,
        at24h: pointAt(sorted, 24),
        at7d: pointAt(sorted, 168),
        latest: okRows[okRows.length - 1] ?? null,
        lastError: newest.insightsError,
      };
    })
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt));
}

/** 게시물별 도달의 합(마지막 읽기 기준). 읽은 게시물이 없으면 null. 같은 사람이 여러 게시물에 겹칠 수 있다. */
export function reachSum(posts: IgPostView[]): { sum: number; posts: number } | null {
  const withReach = posts.filter((p) => typeof p.latest?.metrics.reach === "number");
  if (!withReach.length) return null;
  return { sum: withReach.reduce((n, p) => n + (p.latest!.metrics.reach as number), 0), posts: withReach.length };
}

/** 팔로워 추이 줄: 날짜순(오래된 것 먼저), 전날 기록이 있을 때만 변화. */
export function followerRows(days: IgAccountDay[]): Array<IgAccountDay & { change: number | null }> {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  return sorted.map((d, i) => {
    const prev = sorted[i - 1];
    const adjacent = prev && Date.parse(d.day) - Date.parse(prev.day) === 864e5;
    return { ...d, change: adjacent ? d.followers - prev.followers : null };
  });
}

/**
 * 지표부엉이 한 줄(어제 인스타). 그날 계정 기록이 없으면 null(줄을 뺀다).
 * "- 인스타 팔로워 12(전날 10, +2), 도달 가장 큰 게시물 "새해 준비상점 6편" 도달 140(게시 29시간)"
 */
export function owlInstagramLine(
  day: string,
  accountDays: IgAccountDay[],
  snaps: IgMediaSnapshot[],
  labelOf: (mediaId: string) => string | null,
): string | null {
  const cur = accountDays.find((d) => d.day === day);
  if (!cur) return null;
  const prevDay = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
  const prev = accountDays.find((d) => d.day === prevDay);
  const diff = prev ? cur.followers - prev.followers : null;
  let line = `- 인스타 팔로워 ${cur.followers}${prev ? `(전날 ${prev.followers}, ${diff! >= 0 ? "+" : ""}${diff})` : "(전날 기록 없음)"}`;
  const top = snaps
    .filter((s) => kstToday(Date.parse(s.fetchedAt)) === day && typeof s.metrics.reach === "number")
    .sort((a, b) => (b.metrics.reach as number) - (a.metrics.reach as number))[0];
  if (top) {
    const name = labelOf(top.mediaId) ?? top.captionHead ?? top.permalink ?? `media ${top.mediaId}`;
    line += `, 도달 가장 큰 게시물 "${slackEscape(name)}" 도달 ${top.metrics.reach}(게시 ${top.ageHours}시간)`;
  }
  return line;
}
