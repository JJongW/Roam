import "server-only";
import { revalidateTag, unstable_cache } from "next/cache";
import { getRepository } from "@/lib/repositories";
import { expirePublicPages } from "@/lib/exhibition/public-pages";
import { withBrandPhotos, type WithBrandPhotos } from "@/lib/brands/booth-photos";
import type { BoothListItem } from "@/lib/types";

/**
 * 방문객 지도의 부스 목록(브랜드 사진을 앞에 붙인 것)을 요청을 넘어 잠깐 들고 있는다(2026-12-19 Ted 결정).
 *
 * 왜: 지도 첫 진입이 부스 목록 → 저작 정보 → 대표 브랜드 → 브랜드 사진 칸으로 DB 왕복을 차례로 쌓았다. 이 값은
 * 보는 사람과 상관없는 공개 데이터라 행사마다 한 벌을 60초 동안 같이 쓴다. 하트, 로그인처럼 사람마다 다른 값은
 * 여기 들어오지 않는다(화면이 브라우저 저장소와 /api/me로 따로 읽는다).
 *
 * - 열쇠는 행사 id다. 태그 하나(FAIR_MAP_TAG)로 모든 행사 몫을 한 번에 지운다 — 쓰기 경로 대부분이 slug를 모른다.
 * - 관리자 화면에서 부스, 저작 정보, 브랜드 사진과 연결을 고치면 그 라우트가 `expireFairMapBooths()`를 불러 바로 지운다
 *   (다음 방문이 새로 읽는다. 고치기 전과 같은 반영 시간).
 * - 맥에서 도는 스크립트(인입, 받은 자료 --apply)는 Next 캐시를 지울 수 없다. 그 쓰기는 최대 60초 뒤에 보인다.
 * - 관리자(admin 쿠키)는 캐시를 거치지 않는다(`fresh`).
 * - 캐시 안에서는 요청 쿠키를 읽을 수 없어서 서비스 클라이언트로 읽는다(부스, 저작 정보는 공개 읽기 표).
 */
export const FAIR_MAP_TAG = "fair-map-booths";
export const FAIR_MAP_REVALIDATE_SECONDS = 60;

type MapBooth = BoothListItem & WithBrandPhotos;

async function loadMapBooths(exhibitionId: string, service: boolean): Promise<MapBooth[]> {
  const repo = await getRepository();
  return withBrandPhotos(repo, await repo.listBoothsByExhibitionId(exhibitionId, { service }));
}

const cachedMapBooths = unstable_cache(
  (exhibitionId: string) => loadMapBooths(exhibitionId, true),
  ["fair-map-booths-v1"],
  { revalidate: FAIR_MAP_REVALIDATE_SECONDS, tags: [FAIR_MAP_TAG] },
);

/** 지도 화면의 부스 목록. `fresh`면 캐시 없이 지금 읽는다(관리자). */
export function mapBoothsFor(exhibitionId: string, opts?: { fresh?: boolean }): Promise<MapBooth[]> {
  return opts?.fresh ? loadMapBooths(exhibitionId, false) : cachedMapBooths(exhibitionId);
}

/**
 * 지도 부스 캐시를 바로 지운다. 관리자 쓰기 라우트가 쓰기에 성공한 뒤 부른다.
 * 그 부스를 그린 공개 화면 캐시(지도, 부스 목록, 부스 상세, lib/exhibition/public-pages.ts)도 같이 지운다(2026-12-25).
 * 요청 밖(테스트, 스크립트)에서는 Next 캐시 저장소가 없어 던지므로 삼킨다 — 못 지워도 60초 뒤엔 새로 읽는다.
 */
export function expireFairMapBooths(): void {
  try {
    revalidateTag(FAIR_MAP_TAG, { expire: 0 });
  } catch {
    // 요청 밖 호출. 위 설명대로 60초 상한이 남는다.
  }
  expirePublicPages();
}

/**
 * 관리자 쓰기 라우트를 감싼다. 응답이 성공(2xx)이면 지도 부스 캐시를 지운다. 드라이런 성공에도 지우지만
 * 다음 방문이 한 번 새로 읽을 뿐이다. 쓰기 뒤에 지워야 한다 — 앞에서 지우면 쓰기 전 값이 다시 60초 동안 들어갈 수 있다.
 */
export function expiresFairMapBooths<A extends unknown[]>(
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const res = await handler(...args);
    if (res.ok) expireFairMapBooths();
    return res;
  };
}
