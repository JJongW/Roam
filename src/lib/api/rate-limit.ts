/**
 * 공개 API의 횟수 제한(고정 창이 아니라 미끄러지는 창). 레포에 쓰던 제한기가 없어 처음 만든다(2026-12-08, /api/feedback).
 *
 * 서버 인스턴스 하나의 메모리에만 센다. Vercel은 인스턴스가 여럿 뜰 수 있어 정확한 상한이 아니라
 * "한 사람이 한 자리에서 잇달아 보내는 것"을 막는 정도다. 더 세게 막아야 하면 그때 DB나 KV로 옮긴다
 * (`docs/decisions/2026-12-08_VOC-의견-보내기.md`).
 */
export interface RateLimiter {
  /** 이 열쇠들 중 하나라도 한도를 넘었으면 false(아무것도 세지 않음). 아니면 모두 한 번 세고 true. */
  take(keys: string[], now?: number): boolean;
  reset(): void;
}

export function createRateLimiter(opts: { limit: number; windowMs: number; maxKeys?: number }): RateLimiter {
  const hits = new Map<string, number[]>();
  const maxKeys = opts.maxKeys ?? 10_000;

  const recent = (key: string, now: number) => {
    const list = (hits.get(key) ?? []).filter((t) => now - t < opts.windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };

  return {
    take(keys, now = Date.now()) {
      const uniq = [...new Set(keys.filter(Boolean))];
      if (uniq.some((k) => recent(k, now).length >= opts.limit)) return false;
      // 메모리가 끝없이 늘지 않게, 넘치면 가장 오래된 열쇠부터 버린다(Map은 넣은 순서를 지킨다).
      while (hits.size + uniq.length > maxKeys && hits.size > 0) hits.delete(hits.keys().next().value as string);
      for (const k of uniq) hits.set(k, [...(hits.get(k) ?? []), now]);
      return true;
    },
    reset() {
      hits.clear();
    },
  };
}

/** 요청한 쪽 IP. Vercel은 x-forwarded-for 첫 값이 클라이언트다. 모르면 빈 글. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("x-real-ip")?.trim() || "";
}
