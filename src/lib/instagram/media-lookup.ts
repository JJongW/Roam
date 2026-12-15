// 인스타 게시물 잇기에서 사람이 넣은 주소나 media id로 우리 계정 게시물을 찾는다(관리자 > 콘텐츠).
// 결정 기록: docs/decisions/2026-12-14_인스타-게시물-잇기-수집-전에도.md
//
// 찾는 순서: 수집 표(ig_media_snapshot) → Graph API. 표에 없으면 Graph에서 찾고, 찾으면 숫자 없는 기본 줄(stubSnapshot)을
// 표에 남겨 목록과 성과 칸이 그 게시물을 알게 한다. 주소에서 media id를 바로 주는 Graph 엔드포인트는 없어서
// (Instagram 로그인 API의 IG Media에는 shortcode 조회가 없다) 우리 계정 게시물 목록(/me/media)을 넘기며 permalink를 맞춘다.
import {
  MEDIA_FIELDS,
  MEDIA_MAX_PAGES,
  MEDIA_PAGE_SIZE,
  postViews,
  stubSnapshot,
  type GraphGet,
  type IgInsightsStore,
  type IgMediaItem,
  type MediaPage,
} from "./insights";

export type MediaRef = { kind: "id"; mediaId: string } | { kind: "code"; code: string };
/** 인스타 앱 "링크 복사"가 주는 공유 링크(/share/<토큰>). 게시물 코드가 없어 resolveShareRef로 풀어야 한다. url은 www.instagram.com으로 다시 짠 주소. */
export type ShareRef = { kind: "share"; url: string };

const ID_RE = /^\d{5,40}$/;
/** instagram.com/p/<코드>, /reel/<코드>, /tv/<코드>. 앞에 계정 이름이 붙은 주소(/withromi.con/p/<코드>)도 받는다. */
const CODE_RE = /^\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,64})\/?$/;
/** instagram.com/share/<토큰>, /share/p/<토큰>, /share/reel/<토큰>. */
const SHARE_RE = /^\/share\/(?:(?:p|reel|reels|tv)\/)?[A-Za-z0-9_-]{5,64}\/?$/;

/** 사람이 넣은 글을 media id, 게시물 코드, 공유 링크로 읽는다. 셋 다 아니면 null. 네트워크를 쓰지 않는다. */
export function parseMediaRef(input: string): MediaRef | ShareRef | null {
  const t = input.trim();
  if (ID_RE.test(t)) return { kind: "id", mediaId: t };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return null;
  // 공유 링크를 먼저 본다. /share/p/<토큰>은 계정 이름이 붙은 주소(/<계정>/p/<코드>) 모양과 같아 코드로 잘못 읽힌다.
  // 쿼리(igsh 등)는 버리고 호스트도 www.instagram.com으로 고정해 다시 짠다. 사람이 넣은 글이 요청 주소를 정하지 못하게.
  if (SHARE_RE.test(url.pathname)) return { kind: "share", url: `https://www.instagram.com${url.pathname}` };
  const m = CODE_RE.exec(url.pathname);
  return m ? { kind: "code", code: m[1] } : null;
}

/** 공유 링크를 따라갈 때 허용하는 호스트. 다른 곳으로 가는 Location은 따라가지 않는다. */
const SHARE_HOSTS = new Set(["instagram.com", "www.instagram.com"]);
const SHARE_MAX_HOPS = 3;
const SHARE_TIMEOUT_MS = 5000;
export const SHARE_FAIL =
  "인스타 공유 링크를 게시물 주소로 바꾸지 못했어요. 게시물 주소(https://www.instagram.com/p/…)나 숫자로 된 media id를 넣어 주세요";

export type ShareResolveResult = { ok: true; ref: MediaRef } | { ok: false; reason: string };

/**
 * 공유 링크(/share/…)를 게시물 코드로 푼다. 인스타는 로그인 없는 요청에도 302로 /p/<코드>/ 주소를 Location에 준다.
 * redirect: "manual"로 Location만 읽고 instagram.com 안에서만 최대 SHARE_MAX_HOPS번 따라간다. 토큰이나 쿠키는 보내지 않는다.
 */
export async function resolveShareRef(
  ref: ShareRef,
  { fetchImpl = fetch, timeoutMs = SHARE_TIMEOUT_MS }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ShareResolveResult> {
  let url = ref.url;
  for (let hop = 0; hop < SHARE_MAX_HOPS; hop++) {
    let res: Response;
    try {
      res = await fetchImpl(url, { method: "GET", redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { ok: false, reason: SHARE_FAIL };
    }
    // 본문은 읽지 않는다(게시물 페이지 HTML).
    void res.body?.cancel().catch(() => {});
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return { ok: false, reason: SHARE_FAIL };
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      return { ok: false, reason: SHARE_FAIL };
    }
    if (next.protocol !== "https:" || !SHARE_HOSTS.has(next.hostname.toLowerCase())) return { ok: false, reason: SHARE_FAIL };
    const parsed = parseMediaRef(next.href);
    if (parsed?.kind === "code") return { ok: true, ref: parsed };
    if (parsed?.kind !== "share") return { ok: false, reason: SHARE_FAIL }; // 로그인 화면 등
    url = parsed.url;
  }
  return { ok: false, reason: SHARE_FAIL };
}

/** permalink의 게시물 코드. 못 읽으면 null. */
export function codeOf(permalink: string | null | undefined): string | null {
  if (!permalink) return null;
  const r = parseMediaRef(permalink);
  return r?.kind === "code" ? r.code : null;
}

export interface FoundPost {
  mediaId: string;
  postedAt: string;
  permalink: string | null;
}

export type FindResult =
  | { ok: true; post: FoundPost; source: "collected" | "graph" }
  | { ok: false; code: "NOT_FOUND" | "UNPROCESSABLE"; reason: string };

/** 수집 표에서 주소로 찾을 때 볼 범위(관리자 화면이 보는 범위와 같다). */
export const LOOKUP_DAYS = 90;

const NO_GRAPH = "인스타 토큰을 읽지 못해 아직 수집하지 않은 게시물은 찾을 수 없어요. 매일 13시 30분 수집 뒤 목록에서 골라 주세요";

/**
 * 게시물 하나를 찾는다. 수집 표에 없을 때만 graph()를 불러 토큰을 읽는다. 그게 null이면(토큰 없음) 이유를 돌려준다. Graph에서 찾은 게시물은 기본 줄을 남긴다
 * (표에 그 게시물 줄이 하나도 없을 때만 오므로 cron이 남긴 숫자 줄과 겹치지 않는다).
 */
export async function findOwnPost({
  ref,
  store,
  graph,
  nowMs = Date.now(),
}: {
  ref: MediaRef;
  store: IgInsightsStore;
  graph: () => Promise<GraphGet | null>;
  nowMs?: number;
}): Promise<FindResult> {
  const collected =
    ref.kind === "id"
      ? postViews(await store.listMediaSnapshots({ mediaIds: [ref.mediaId] }))[0]
      : postViews(await store.listMediaSnapshots({ postedSince: new Date(nowMs - LOOKUP_DAYS * 864e5).toISOString() })).find(
          (p) => codeOf(p.permalink) === ref.code,
        );
  if (collected) return { ok: true, source: "collected", post: { mediaId: collected.mediaId, postedAt: collected.postedAt, permalink: collected.permalink } };
  const get = await graph();
  if (!get) return { ok: false, code: "UNPROCESSABLE", reason: NO_GRAPH };

  let item: IgMediaItem | null = null;
  if (ref.kind === "id") {
    try {
      const r = (await get(`/${ref.mediaId}`, { fields: MEDIA_FIELDS })) as Partial<IgMediaItem>;
      if (typeof r.id === "string" && typeof r.timestamp === "string") item = r as IgMediaItem;
    } catch {
      // 남의 게시물, 지운 게시물, 틀린 숫자는 모두 여기로 온다. Graph 오류 문장은 화면에 옮기지 않는다.
      item = null;
    }
    if (!item) return { ok: false, code: "NOT_FOUND", reason: "인스타에서 이 media id를 찾지 못했어요. @withromi.con에 올린 게시물의 id인지 확인해 주세요" };
  } else {
    let after: string | undefined;
    for (let page = 0; page < MEDIA_MAX_PAGES && !item; page++) {
      let res: MediaPage;
      try {
        res = (await get("/me/media", { fields: MEDIA_FIELDS, limit: String(MEDIA_PAGE_SIZE), ...(after ? { after } : {}) })) as MediaPage;
      } catch {
        return { ok: false, code: "UNPROCESSABLE", reason: "인스타 게시물 목록을 읽지 못했어요. 잠시 뒤 다시 넣어 주세요" };
      }
      item = (res.data ?? []).find((m) => codeOf(m.permalink) === ref.code) ?? null;
      after = res.paging?.cursors?.after;
      if (!res.paging?.next || !after) break;
    }
    if (!item)
      return {
        ok: false,
        code: "NOT_FOUND",
        reason: `@withromi.con 최근 게시물 ${MEDIA_PAGE_SIZE * MEDIA_MAX_PAGES}개 안에 이 주소가 없어요. 우리 계정 게시물 주소인지 확인해 주세요`,
      };
  }

  const stub = stubSnapshot(item, nowMs);
  await store.addMediaSnapshots([stub]);
  return { ok: true, source: "graph", post: { mediaId: stub.mediaId, postedAt: stub.postedAt, permalink: stub.permalink } };
}
