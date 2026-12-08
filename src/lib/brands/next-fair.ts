// iOS UI 12-05 "다음 박람회에도 나와요"(2026-12-08 Ted 결정). 끝난 박람회의 다녀왔어요 카드에서 앱이 기기에 둔
// 좋았어요 브랜드 id를 보내면, 브랜드마다 가장 먼저 열리는 다음 참가 하나를 준다. 로그인이 필요 없다.
//
// 이미 공개된 것만 준다:
// - 지도에 부스가 놓이지 않은 박람회(목록에 흐린 "진행 예정")는 빼고, 그 참가 브랜드도 드러내지 않는다
//   (2026-11-20 Ted, `repo.openExhibitionIds`, lib/exhibition/open-gate.ts와 같은 기준). 운영자 예외는 없다.
// - 철회한 참가(withdrawn)는 저장소가 이미 뺀다.
// - 연락 금지(brand_outreach.do_not_contact)와 내려 달라는 요청(takedown-request)으로 거르지 않는다. Ted 기준(12-08):
//   서비스(앱과 웹)의 브랜드 사진과 소개는 허락과 상관없이 들어가고, 허락과 연락 기록은 인스타 카드뉴스에만 걸린다.
// - 썸네일은 부스 화면과 같은 순서: 그 회차에 사진 허락을 받은 브랜드 사진 먼저(lib/brands/booth-photos.ts), 없으면 주최 측 부스 사진.
// 사용자 정보는 받지도 주지도 않는다.
import type { Repository } from "@/lib/repositories/types";
import type { UpcomingParticipation } from "@/lib/types";
import { brandPhotoPaths } from "./booth-photos";
import { kstToday } from "./hearts";

export const NEXT_FAIR_MAX_IDS = 30;

export interface NextFairBrand {
  brandId: string;
  /** 그 회차 표기 이름. 비었으면 브랜드 대표 이름. */
  name: string;
  fair: { slug: string; name: string; startDate: string; endDate: string };
  /** 부스 배정 전이면 null. code(부스 번호)도 없을 수 있다. */
  booth: { id: string; code: string | null } | null;
  thumbnailUrl: string | null;
}

export interface NextFairView {
  today: string;
  brands: NextFairBrand[];
}

export async function nextFairView(
  repo: Repository,
  brandIds: string[],
  opts: { excludeFair?: string; today?: string } = {},
): Promise<NextFairView> {
  const today = opts.today ?? kstToday();
  const ids = [...new Set(brandIds)].slice(0, NEXT_FAIR_MAX_IDS);
  if (ids.length === 0) return { today, brands: [] };

  const upcoming = (await repo.listUpcomingParticipations(ids, today)).filter(
    (u) => u.exhibition.slug !== opts.excludeFair,
  );
  if (upcoming.length === 0) return { today, brands: [] };
  const open = await repo.openExhibitionIds([...new Set(upcoming.map((u) => u.exhibition.id))]);

  const firstByBrand = new Map<string, UpcomingParticipation>();
  for (const u of upcoming) {
    if (!open.has(u.exhibition.id)) continue;
    const cur = firstByBrand.get(u.exhibitorId);
    if (!cur || u.exhibition.startDate < cur.exhibition.startDate) firstByBrand.set(u.exhibitorId, u);
  }
  if (firstByBrand.size === 0) return { today, brands: [] };

  const picks = [...firstByBrand.values()];
  const needNames = picks.filter((p) => !p.displayName.trim()).map((p) => p.exhibitorId);
  const [names, photoSources] = await Promise.all([
    needNames.length ? repo.getExhibitorNames(needNames) : Promise.resolve({} as Record<string, string>),
    repo
      .listBrandPhotoSources(picks.map((p) => ({ exhibitorId: p.exhibitorId, participantId: p.participantId })))
      .catch(() => ({ photos: {}, permissions: {} }) as Awaited<ReturnType<Repository["listBrandPhotoSources"]>>),
  ]);

  const brands: NextFairBrand[] = [];
  for (const p of picks) {
    const name = p.displayName.trim() || names[p.exhibitorId]?.trim() || "";
    if (!name) continue;
    const brandPhoto = brandPhotoPaths(photoSources.photos[p.exhibitorId], photoSources.permissions[p.participantId])[0];
    brands.push({
      brandId: p.exhibitorId,
      name,
      fair: {
        slug: p.exhibition.slug,
        name: p.exhibition.name,
        startDate: p.exhibition.startDate,
        endDate: p.exhibition.endDate,
      },
      booth: p.booth ? { id: p.booth.id, code: p.booth.code?.trim() || null } : null,
      thumbnailUrl: brandPhoto ?? p.booth?.images?.find((u) => u.trim() !== "") ?? null,
    });
  }
  brands.sort((a, b) => a.fair.startDate.localeCompare(b.fair.startDate) || a.name.localeCompare(b.name, "ko"));
  return { today, brands };
}
