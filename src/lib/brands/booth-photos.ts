// 부스 화면 사진 순서(2026-12-04 Ted 결정): 브랜드 사진 먼저, 그다음 주최 측 사진.
//
// 브랜드 사진은 브랜드 대표 사진 칸(brand_profile_field photos)에 있다. 받은 자료 인입(scripts/brand-received.ts)과
// 사진 인입(scripts/brand-photos.ts)이 사람이 확인한 상태(reviewed)로 쓴다.
//   - 사진 칸이 사람이 확인한 상태(reviewed, artist_confirmed)면 낸다. collected는 주최 측 사이트에서 모은 사진이라
//     (brands.v1 인입이 photos에 주최 측 사진을 넣는다) 이미 booth.images로 나간다 — 브랜드 사진으로 치지 않는다.
//   - 회차 허락(participant_permission)은 보지 않는다(Ted 12-08 기준): 서비스(앱과 웹)의 브랜드 사진과 소개는 허락과
//     상관없이 들어가고, 허락과 연락 기록은 인스타 카드뉴스(lib/instagram/permission-gate.ts)에만 걸린다.
//     (아티클 생성 lib/articles는 아직 허락을 본다. 2026-12-08 이 수정 범위 밖으로 남겨 둠)
//
// 주최 측 사진(booth.images)은 지우지 않고 뒤에 붙인다. API 모양은 그대로다 — booth.images에 순서만 바뀌어 들어가니
// iOS는 디코딩을 고치지 않아도 같은 순서를 받는다. 몇 장이 브랜드 사진인지는 brandPhotoCount(키 추가)로 알린다.
//
// 실패해도 부스 화면은 떠야 한다 — 조회가 실패하면 주최 측 사진만 그대로 돌려준다(withBrandIds와 같은 원칙).
import type { Repository } from "@/lib/repositories/types";
import type { ProfileField } from "@/lib/types";

const HUMAN_CONFIRMED = new Set<ProfileField["status"]>(["reviewed", "artist_confirmed"]);

/** 부스 화면에 낼 수 있는 브랜드 사진 주소. 사람이 확인한 사진 칸이 아니면 빈 목록. 순수.
 *  허락은 보지 않는다(Ted 12-08). 두 번째 인자는 옛 호출부와 맞추려고 남겨 둔 것이고 쓰지 않는다. */
export function brandPhotoPaths(
  field: Pick<ProfileField, "field" | "status" | "value"> | null | undefined,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _ignoredPermission?: unknown,
): string[] {
  if (!field || field.field !== "photos" || !HUMAN_CONFIRMED.has(field.status)) return [];
  if (!Array.isArray(field.value)) return [];
  return field.value
    .map((it) => (it && typeof it === "object" ? (it as { path?: unknown }).path : undefined))
    .filter((p): p is string => typeof p === "string" && p.trim() !== "")
    .map((p) => p.trim());
}

/** 브랜드 사진 먼저, 주최 측 사진 뒤. 같은 주소는 한 번만. 순수. */
export function mergeBoothImages(brand: string[], organizer: string[]): string[] {
  return [...new Set([...brand, ...organizer.filter(Boolean)])];
}

/** 화면 분석 이벤트 photo_source 값. */
export type BoothPhotoSource = "brand" | "organizer" | "mixed" | "none";

export function boothPhotoSource(brandCount: number, total: number): BoothPhotoSource {
  if (total === 0) return "none";
  if (brandCount === 0) return "organizer";
  return brandCount >= total ? "brand" : "mixed";
}

export type WithBrandPhotos = { brandPhotoCount?: number };

/**
 * 부스 목록이나 상세 하나에 브랜드 사진을 앞에 붙인다. 브랜드 사진이 없는 부스는 손대지 않는다(키도 안 붙인다).
 * 조회는 한 번에: 대표 브랜드 연결 1번 + 사진 칸과 허락 1번(조각 나눔은 저장소가 한다).
 */
export async function withBrandPhotos<T extends { id: string; images: string[] }>(
  repo: Repository,
  booths: T[],
): Promise<(T & WithBrandPhotos)[]> {
  if (booths.length === 0) return booths;
  try {
    const links = await repo.listPrimaryBrandLinks(booths.map((b) => b.id));
    const linked = Object.values(links);
    if (linked.length === 0) return booths;
    const { photos } = await repo.listBrandPhotoSources(linked);
    return booths.map((b) => {
      const l = links[b.id];
      if (!l) return b;
      const brand = brandPhotoPaths(photos[l.exhibitorId]);
      if (brand.length === 0) return b;
      return { ...b, images: mergeBoothImages(brand, b.images), brandPhotoCount: brand.length };
    });
  } catch {
    return booths;
  }
}
