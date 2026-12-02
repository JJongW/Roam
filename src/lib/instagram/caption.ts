import type { CaptionLookup } from "./rules";

/**
 * 게시물 캡션 메모리 캐시. 웹훅이 댓글마다 `GET {media-id}?fields=caption`을 부르지 않게 한다.
 *
 * - 서버 인스턴스 하나의 메모리다. 인스턴스가 새로 뜨면 비고, 그때 한 번 다시 읽는다.
 *   댓글은 게시물 몇 개에 몰려 들어오니 이것으로 호출이 게시물당 인스턴스당 TTL마다 한 번이 된다.
 * - **성공만 담는다.** 실패는 담지 않아 다음 댓글이 다시 읽는다(일시 장애가 TTL 동안 DM을 막지 않게).
 * - 같은 게시물을 동시에 읽으면 한 번만 부른다.
 * - TTL은 10분. 캡션을 고치면 길어야 10분 뒤 반영된다.
 * 결정: docs/decisions/2026-12-02_댓글-DM-캡션으로-게시물-고르기.md
 */
export const CAPTION_TTL_MS = 10 * 60_000;
export const CAPTION_CACHE_MAX = 500;

export function createCaptionCache(
  fetchCaption: CaptionLookup,
  { ttlMs = CAPTION_TTL_MS, max = CAPTION_CACHE_MAX, now = Date.now }: { ttlMs?: number; max?: number; now?: () => number } = {},
): CaptionLookup {
  const cache = new Map<string, { caption: string; at: number }>();
  const inflight = new Map<string, Promise<string>>();
  return async (mediaId) => {
    const hit = cache.get(mediaId);
    if (hit && now() - hit.at < ttlMs) return hit.caption;
    const pending = inflight.get(mediaId);
    if (pending) return pending;
    const p = fetchCaption(mediaId)
      .then((caption) => {
        cache.delete(mediaId);
        cache.set(mediaId, { caption, at: now() });
        // Map은 넣은 순서를 지킨다 — 가장 오래 넣은 것부터 버린다.
        while (cache.size > max) cache.delete(cache.keys().next().value as string);
        return caption;
      })
      .finally(() => inflight.delete(mediaId));
    inflight.set(mediaId, p);
    return p;
  };
}
