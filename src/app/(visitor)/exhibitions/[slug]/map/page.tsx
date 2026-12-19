import { notFound } from "next/navigation";
import { isAdminAuthed } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { mapBoothsFor } from "@/lib/exhibition/map-booths";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { FairMapScreen } from "@/components/map-v2/fair-map-screen";
import { hasUsableLayout } from "@/lib/floorplan/usable";
import { BackButton } from "@/components/v2/back-button";
import { RomiAvatar } from "@/components/v2/romi-avatar";
import { system } from "@/lib/copy/v1";
import { devSkeletonDelay } from "@/lib/dev/skeleton-delay";
import { FairNotOpen } from "@/components/exhibition/fair-not-open";
import { isExhibitionOpenCached } from "@/lib/exhibition/open-gate";

export const metadata = { title: "지도" };

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ booth?: string; route?: string; romi?: string; skeletonDelay?: string }>;
};

/**
 * 박람회 지도(UI 3-01). 디자인 시스템 v2 첫 화면(docs/decisions/2026-11-18_웹-디자인-v2-이전-계획.md).
 * 예전 v1 화면(관심 밀도, 판단 버튼 카드, 동선)은 components/map/map-view.tsx에 남아 있고
 * 여기서는 쓰지 않는다.
 */
export default async function MapPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { booth, route, romi, skeletonDelay } = await searchParams;
  await devSkeletonDelay(skeletonDelay);
  // 서로 기다릴 필요 없는 조회는 같이 던진다(2026-12-19). 행사 행이 있어야 열림 문과 부스를 물을 수 있어서 두 단으로 나뉜다.
  const [repo, admin] = await Promise.all([getRepository(), isAdminAuthed()]);
  // 안 올린 행사(0101)는 방문객에게 404. 운영자(admin 쿠키)는 API 상세와 같게 안 올린 행사와 지도 없는 행사도 본다.
  const detail = await repo.getExhibition(slug, { includeUnpublished: admin });
  if (!detail) notFound();
  // 브랜드가 보내 준 허락 사진을 앞에 붙인다(2026-12-04). 첫 고르기 사진 칸(MoodSheet)과 미리보기가 같은 순서를 쓴다.
  // 부스 목록은 공개 데이터라 행사마다 60초 캐시를 거친다(lib/exhibition/map-booths.ts). 운영자는 늘 새로 읽는다.
  const [open, booths] = await Promise.all([
    admin ? true : isExhibitionOpenCached(detail.exhibition.id),
    mapBoothsFor(detail.exhibition.id, { fresh: admin }),
  ]);
  if (!open) return <FairNotOpen />;

  // 좌표가 없으면 지도는 "없다"가 아니라 거짓이다 — 부스가 한 점에 겹친다. 그리지 않는다.
  if (!hasUsableLayout(booths)) {
    return (
      <div className="flex min-h-dvh flex-col bg-v2-bg-layer-basement font-v2-ui">
        <div className="px-v2-x1-5 pt-safe">
          <BackButton fallbackHref="/" />
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-v2-x3 px-v2-x6 text-center">
          <RomiAvatar size="lg" />
          <p className="text-v2-t6 font-v2-bold text-v2-fg-neutral">{system.noFloorplanTitle}</p>
        </div>
      </div>
    );
  }

  // `?booth=<id>&route=1`: 부스 상세 아래 바 "길 안내"(4-02)로 왔다. 지도에서 그 부스로 길 안내(UI 9)를 바로 시작한다.
  return (
    <FairMapScreen
      // 부스 상세 "지도에서 보기"는 앞의 지도로 돌아간 뒤 그 자리를 `?booth=`로 바꾼다(lib/nav/open-map.ts).
      // 같은 화면에서 부스만 바뀌어도 카드와 초점을 처음부터 다시 잡게 부스마다 새로 그린다.
      key={booth ?? ""}
      detail={detail}
      booths={booths}
      // 보는 행사의 도면만 보낸다(2026-12-19). 화면 모듈이 FLOORPLANS를 들이면 도면 JSON 전부가 브라우저 번들에 실린다.
      floorplan={FLOORPLANS[detail.exhibition.slug]}
      unitsPerMeter={VENUE_OF[detail.exhibition.slug]?.unitsPerMeter}
      initialFocusId={booth}
      initialRoute={!!booth && route === "1"}
      // `?romi=known`: 부스 목록 8-04 "답 바꾸기"로 왔다. 로미 시트를 1-07 제가 알고 있는 것으로 연다.
      initialRomi={romi === "known" ? "known" : undefined}
    />
  );
}
