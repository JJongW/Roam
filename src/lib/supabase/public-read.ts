import { AsyncLocalStorage } from "node:async_hooks";

/**
 * 공개 화면 캐시용 읽기 범위(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md).
 *
 * 홈, 박람회 전체, 지도, 부스 목록, 부스 상세는 보는 사람과 상관없는 공개 데이터만 그린다. 그런데 저장소의 기본 클라이언트는
 * 요청 쿠키와 Authorization 헤더를 읽어서(`SupabaseRepository.db()`), 읽기 한 번만으로 화면이 요청마다 렌더됐다.
 * 이 범위 안에서는 저장소가 요청을 읽지 않는 클라이언트를 쓴다 — 웹 방문객은 Supabase 세션이 없어서(OAuth 콜백이
 * signOut한다) 쿠키 없는 anon 클라이언트와 지금 받는 답이 같다.
 *
 * 범위 안에서 읽는 것은 공개 데이터여야 한다. 관리자 쿠키나 로그인으로 달라지는 읽기는 이 범위에 넣지 않는다.
 * `server-only`를 쓰지 않는다 — 저장소가 워커(vite-node)에서도 돌아서 같이 들어간다.
 */
const scope = new AsyncLocalStorage<true>();

/** fn 안의 저장소 읽기를 요청과 상관없는 클라이언트로 한다. */
export function publicRead<T>(fn: () => Promise<T>): Promise<T> {
  return scope.run(true, fn);
}

export function inPublicRead(): boolean {
  return scope.getStore() === true;
}
