// 인스타 성과 표(0088) 저장소. Repository 밖에 따로 둔 이유: 수집 cron, 지표와 콘텐츠 화면, 부엉이만 쓰는 작은 표라
// 카드뉴스 승인(card-news/approval-store.ts)처럼 메모리(키 없음, 시험)와 Supabase 두 가지만 둔다.
// 읽기와 쓰기 실패는 던진다(빈 값으로 위장하지 않는다). 0088 적용 전이면 화면이 그 오류로 안내한다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { IG_METRICS, type IgAccountDay, type IgInsightsStore, type IgMediaSnapshot, type IgMetric } from "./insights";

export function createMemoryInsightsStore(seed: { days?: IgAccountDay[]; snaps?: IgMediaSnapshot[] } = {}): IgInsightsStore & {
  days: IgAccountDay[];
  snaps: IgMediaSnapshot[];
} {
  const days = [...(seed.days ?? [])];
  const snaps = [...(seed.snaps ?? [])];
  return {
    days,
    snaps,
    async upsertAccountDay(row) {
      const i = days.findIndex((d) => d.day === row.day);
      if (i >= 0) days[i] = { ...row };
      else days.push({ ...row });
    },
    async addMediaSnapshots(rows) {
      for (const r of rows) {
        if (!snaps.some((s) => s.mediaId === r.mediaId && Date.parse(s.fetchedAt) === Date.parse(r.fetchedAt))) snaps.push({ ...r, metrics: { ...r.metrics } });
      }
      return rows.length;
    },
    async lastFetchedAt(ids) {
      const out = new Map<string, string>();
      for (const s of snaps) if (ids.includes(s.mediaId) && (!out.has(s.mediaId) || s.fetchedAt > out.get(s.mediaId)!)) out.set(s.mediaId, s.fetchedAt);
      return out;
    },
    async listAccountDays(fromDay) {
      return days.filter((d) => d.day >= fromDay).map((d) => ({ ...d }));
    },
    async listMediaSnapshots({ postedSince, mediaIds }) {
      return snaps
        .filter((s) => (postedSince !== undefined && s.postedAt >= postedSince) || (mediaIds?.includes(s.mediaId) ?? false))
        .map((s) => ({ ...s, metrics: { ...s.metrics } }));
    },
  };
}

type DayRow = { day: string; followers: number; media_count: number | null; fetched_at: string };
type SnapRow = {
  media_id: string;
  fetched_at: string;
  posted_at: string;
  media_type: string | null;
  permalink: string | null;
  caption_head: string | null;
  age_hours: number;
  insights_error: string | null;
} & Partial<Record<IgMetric, number | null>>;

const toSnapRow = (s: IgMediaSnapshot): SnapRow => ({
  media_id: s.mediaId,
  fetched_at: s.fetchedAt,
  posted_at: s.postedAt,
  media_type: s.mediaType,
  permalink: s.permalink,
  caption_head: s.captionHead,
  age_hours: s.ageHours,
  insights_error: s.insightsError,
  ...Object.fromEntries(IG_METRICS.map((k) => [k, s.metrics[k] ?? null])),
});

const fromSnapRow = (r: SnapRow): IgMediaSnapshot => ({
  mediaId: r.media_id,
  fetchedAt: r.fetched_at,
  postedAt: r.posted_at,
  mediaType: r.media_type,
  permalink: r.permalink,
  captionHead: r.caption_head,
  ageHours: r.age_hours,
  insightsError: r.insights_error,
  // 칸이 비었으면(릴스의 팔로우 등) 값을 지어내지 않고 null로 둔다.
  metrics: Object.fromEntries(IG_METRICS.map((k) => [k, r[k] ?? null])),
});

const PAGE = 1000;

function fail(what: string, error: { message: string }): never {
  throw new Error(`[ig-insights] ${what} 실패: ${error.message}`);
}

/** db는 부르는 쪽이 준다(cron과 화면은 createServiceClient, 백필 스크립트는 직접 만든 클라이언트). */
export function createSupabaseInsightsStore(db: SupabaseClient): IgInsightsStore {
  async function allPages<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
    const rows: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build(from, from + PAGE - 1);
      if (error) fail(what, error);
      const page = (data ?? []) as T[];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return rows;
  }
  return {
    async upsertAccountDay(row) {
      const { error } = await db
        .from("ig_account_daily")
        .upsert({ day: row.day, followers: row.followers, media_count: row.mediaCount, fetched_at: row.fetchedAt }, { onConflict: "day" });
      if (error) fail("계정 숫자 쓰기", error);
    },
    async addMediaSnapshots(rows) {
      if (!rows.length) return 0;
      const { error } = await db.from("ig_media_snapshot").upsert(rows.map(toSnapRow), { onConflict: "media_id,fetched_at", ignoreDuplicates: true });
      if (error) fail("게시물 숫자 쓰기", error);
      return rows.length;
    },
    async lastFetchedAt(ids) {
      const out = new Map<string, string>();
      if (!ids.length) return out;
      const rows = await allPages<{ media_id: string; fetched_at: string }>(
        (from, to) =>
          db
            .from("ig_media_snapshot")
            .select("media_id, fetched_at")
            .in("media_id", ids)
            .order("fetched_at", { ascending: false })
            .order("media_id", { ascending: true })
            .range(from, to),
        "마지막 읽은 시각 읽기",
      );
      for (const r of rows) if (!out.has(r.media_id)) out.set(r.media_id, r.fetched_at);
      return out;
    },
    async listAccountDays(fromDay) {
      const rows = await allPages<DayRow>(
        (from, to) => db.from("ig_account_daily").select("*").gte("day", fromDay).order("day", { ascending: true }).range(from, to),
        "계정 숫자 읽기",
      );
      return rows.map((r) => ({ day: String(r.day).slice(0, 10), followers: r.followers, mediaCount: r.media_count, fetchedAt: r.fetched_at }));
    },
    async listMediaSnapshots({ postedSince, mediaIds }) {
      const out = new Map<string, IgMediaSnapshot>();
      const add = (rows: SnapRow[]) => {
        for (const r of rows) out.set(`${r.media_id}|${r.fetched_at}`, fromSnapRow(r));
      };
      if (postedSince !== undefined) {
        add(
          await allPages<SnapRow>(
            (from, to) =>
              db
                .from("ig_media_snapshot")
                .select("*")
                .gte("posted_at", postedSince)
                .order("fetched_at", { ascending: true })
                .order("media_id", { ascending: true })
                .range(from, to),
            "게시물 숫자 읽기",
          ),
        );
      }
      if (mediaIds?.length) {
        add(
          await allPages<SnapRow>(
            (from, to) =>
              db
                .from("ig_media_snapshot")
                .select("*")
                .in("media_id", mediaIds)
                .order("fetched_at", { ascending: true })
                .order("media_id", { ascending: true })
                .range(from, to),
            "게시물 숫자 읽기",
          ),
        );
      }
      return [...out.values()];
    },
  };
}
