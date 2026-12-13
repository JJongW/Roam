import type { Repository } from "@/lib/repositories/types";

/**
 * 한 번 도는 동안(관리자 홈 한 번 그리기, 점검비버 한 회차) 같은 읽기를 한 번만 하게 하는 저장소 겉감.
 *
 * 왜(2026-12-13, Supabase Free egress 307%): 관리자 홈 "오늘 처리할 것"(loadAdminToday)은 연락 보드를 행사마다
 * 읽고, 연락 보드는 행사마다 브랜드 그래프 전체(loadExhibitorGraph)를 다시 읽었다. 같은 행사의 부스 목록도
 * 연락 보드와 데이터 이슈가 따로 읽었다. 점검비버가 10분마다 이걸 돌려 한 회차가 267번 요청, 응답 30.7MB
 * (gzip 약 5.4MB)였고 그중 브랜드 그래프 반복이 약 20MB였다. 숫자는 그대로 두고 반복만 걷어낸다.
 *
 * - 고른 읽기 메서드만 인자(JSON)별로 한 번 부른다. 나머지 메서드와 쓰기는 그대로 지나간다.
 * - 실패한 읽기는 기억하지 않는다(다음 호출이 다시 읽는다, 감싸기 전과 같다).
 * - 돌려준 값은 호출부끼리 공유한다. 이 메서드들의 호출부는 값을 고치지 않는다(map, filter로만 쓴다).
 * - 오래 사는 저장소(getRepository)에 씌우지 않는다. 한 회차가 끝나면 버린다 — 회차를 넘는 캐시가 아니다.
 */
export const RUN_MEMO_METHODS = [
  "loadExhibitorGraph",
  "listBoothsByExhibitionId",
  "listBoothsFull",
  "listIssues",
] as const satisfies readonly (keyof Repository)[];

const MEMOIZED = Symbol.for("roam.readMemo");

export function withRunMemo<R extends Repository>(repo: R, methods: readonly (keyof R)[] = RUN_MEMO_METHODS): R {
  if ((repo as unknown as Record<symbol, unknown>)[MEMOIZED]) return repo;
  const picked = new Set<PropertyKey>(methods);
  const caches = new Map<PropertyKey, Map<string, Promise<unknown>>>();
  return new Proxy(repo, {
    get(target, prop, receiver) {
      if (prop === MEMOIZED) return true;
      const value = Reflect.get(target, prop, receiver);
      if (!picked.has(prop) || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (...args: unknown[]) => {
        let cache = caches.get(prop);
        if (!cache) caches.set(prop, (cache = new Map()));
        const key = JSON.stringify(args);
        const hit = cache.get(key);
        if (hit) return hit;
        const p = Promise.resolve((value as (...a: unknown[]) => unknown).apply(target, args));
        cache.set(key, p);
        p.catch(() => cache.delete(key));
        return p;
      };
    },
  });
}
