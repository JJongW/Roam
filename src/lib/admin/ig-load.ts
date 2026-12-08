// 지표 > 인스타와 행사별 탭, 콘텐츠 > 게시된 회차 성과가 읽는 인스타 숫자(0088). 읽기만 한다.
// 표를 읽지 못하면(0088 적용 전 등) error에 이유를 두고 숫자는 비운다 — 화면이 "기록 없음"과 안내를 보인다.
import { shortFairName } from "@/lib/card-news/calendar";
import { followerRows, postViews, reachSum, type IgAccountDay, type IgInsightsStore, type IgPostView } from "@/lib/instagram/insights";
import type { CardNewsEpisode } from "@/lib/types";
import type { IgMediaSnapshot } from "@/lib/instagram/insights";
import type { LineSeries } from "./line-chart";

/** 화면이 보는 게시물 범위: 최근 90일 올린 것 + 회차와 이어진 것 전부. */
export const IG_VIEW_DAYS = 90;
export const FOLLOWER_DAYS = 30;

export interface IgEpisodeRef {
  id: string;
  exhibitionId: string;
  /** "새해 준비상점 6편" */
  label: string;
  title: string;
}

export interface IgPostRow extends IgPostView {
  episode: IgEpisodeRef | null;
  /** 고른 행사의 회차와 이어진 게시물. */
  thisFair: boolean;
}

export interface IgView {
  error: string | null;
  followers: Array<IgAccountDay & { change: number | null }>;
  posts: IgPostRow[];
  /** 게시물별 도달 추이(가로축 게시 뒤 시간). 고른 행사 먼저, 최근 올린 것 먼저 REACH_TREND_POSTS개까지. */
  reachTrend: LineSeries[];
}

/** 도달 추이 그래프에 겹쳐 그릴 게시물 수(색 토큰 다섯). */
export const REACH_TREND_POSTS = 5;

/**
 * 게시물별 도달 추이 선. 점 = 그 게시물을 한 번 읽은 것(가로 게시 뒤 시간, 세로 도달). 읽기 실패나 도달 없는 줄은 뺀다
 * (가까운 값으로 메우지 않는다). 점이 하나도 없는 게시물은 선을 만들지 않는다. posts 순서를 따른다.
 */
export function reachTrend(posts: Pick<IgPostRow, "mediaId" | "postedAt" | "captionHead" | "episode">[], snaps: IgMediaSnapshot[], limit = REACH_TREND_POSTS): LineSeries[] {
  const by = new Map<string, IgMediaSnapshot[]>();
  for (const s of snaps) if (!s.insightsError && typeof s.metrics.reach === "number") by.set(s.mediaId, [...(by.get(s.mediaId) ?? []), s]);
  const out: LineSeries[] = [];
  for (const p of posts) {
    const list = by.get(p.mediaId);
    if (!list?.length) continue;
    out.push({
      id: p.mediaId,
      label: p.episode?.label ?? p.captionHead ?? `${p.postedAt.slice(5, 10)} 게시물`,
      points: list.map((s) => ({ x: s.ageHours, y: s.metrics.reach as number })).sort((a, b) => a.x - b.x),
    });
    if (out.length >= limit) break;
  }
  return out;
}

type FairName = { id: string; name: string };

export function episodeRefs(episodes: CardNewsEpisode[], fairs: FairName[]): Map<string, IgEpisodeRef> {
  const nameOf = new Map(fairs.map((f) => [f.id, f.name]));
  const out = new Map<string, IgEpisodeRef>();
  for (const e of episodes) {
    if (!e.mediaId) continue;
    out.set(e.mediaId, { id: e.id, exhibitionId: e.exhibitionId, label: `${shortFairName(nameOf.get(e.exhibitionId) ?? "행사 기록 없음")} ${e.no}편`, title: e.title });
  }
  return out;
}

export async function loadInstagramView(
  store: IgInsightsStore,
  { episodes, fairs, fairId, nowMs = Date.now() }: { episodes: CardNewsEpisode[]; fairs: FairName[]; fairId: string | null; nowMs?: number },
): Promise<IgView> {
  const refs = episodeRefs(episodes, fairs);
  try {
    const [days, snaps] = await Promise.all([
      store.listAccountDays(new Date(nowMs - FOLLOWER_DAYS * 864e5).toISOString().slice(0, 10)),
      store.listMediaSnapshots({ postedSince: new Date(nowMs - IG_VIEW_DAYS * 864e5).toISOString(), mediaIds: [...refs.keys()] }),
    ]);
    const posts = postViews(snaps)
      .map((p) => {
        const episode = refs.get(p.mediaId) ?? null;
        return { ...p, episode, thisFair: !!fairId && episode?.exhibitionId === fairId };
      })
      // 고른 행사의 게시물 먼저, 그 안에서는 최근 올린 것 먼저(postViews 순서를 지킨다).
      .sort((a, b) => Number(b.thisFair) - Number(a.thisFair));
    return { error: null, followers: followerRows(days), posts, reachTrend: reachTrend(posts, snaps) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), followers: [], posts: [], reachTrend: [] };
  }
}

export interface FairIgReach {
  error: string | null;
  /** 이 행사 회차와 이어진 게시물 수. */
  linked: number;
  /** 게시물별 도달의 합(마지막 읽기). 읽은 게시물이 없으면 null. */
  reach: { sum: number; posts: number } | null;
}

/** 행사별 탭: 그 행사 회차와 이어진 게시물들의 도달 합. */
export async function loadFairIgReach(store: IgInsightsStore, episodes: CardNewsEpisode[], fairId: string): Promise<FairIgReach> {
  const ids = episodes.filter((e) => e.exhibitionId === fairId && e.mediaId).map((e) => e.mediaId!);
  if (!ids.length) return { error: null, linked: 0, reach: null };
  try {
    return { error: null, linked: ids.length, reach: reachSum(postViews(await store.listMediaSnapshots({ mediaIds: ids }))) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), linked: ids.length, reach: null };
  }
}
