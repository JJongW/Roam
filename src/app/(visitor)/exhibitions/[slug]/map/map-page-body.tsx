import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getRepository } from "@/lib/repositories";
import { mapBoothsFor } from "@/lib/exhibition/map-booths";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { FairMapScreen } from "@/components/map-v2/fair-map-screen";
import { FairMapFromQuery } from "@/components/map-v2/fair-map-from-query";
import { hasUsableLayout } from "@/lib/floorplan/usable";
import { BackButton } from "@/components/v2/back-button";
import { RomiAvatar } from "@/components/v2/romi-avatar";
import { system } from "@/lib/copy/v1";
import { FairNotOpen } from "@/components/exhibition/fair-not-open";
import { isExhibitionOpenCached } from "@/lib/exhibition/open-gate";

/** 주소의 `?booth=&route=&romi=`. 서버가 알면(관리자 미리보기) 넘기고, 캐시 화면이면 브라우저가 읽는다. */
export type MapQuery = { booth?: string; route?: string; romi?: string };

/**
 * 박람회 지도(UI 3-01) 본문. 방문객 화면(../page.tsx, 캐시)과 관리자 미리보기(preview/page.tsx, 요청마다)가 같이 쓴다.
 * - 방문객: `admin` 거짓, `query` 없음. 안 올린 행사는 404, 지도 없는 행사는 FairNotOpen, 부스는 60초 캐시.
 * - 관리자: 안 올린 행사와 지도 없는 행사도 보고, 부스를 늘 새로 읽는다(API 상세와 같은 기준).
 */
export async function renderMapPage({ slug, admin, query }: { slug: string; admin: boolean; query?: MapQuery }) {
  const repo = await getRepository();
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

  const screen = {
    detail,
    booths,
    // 보는 행사의 도면만 보낸다(2026-12-19). 화면 모듈이 FLOORPLANS를 들이면 도면 JSON 전부가 브라우저 번들에 실린다.
    floorplan: FLOORPLANS[detail.exhibition.slug],
    unitsPerMeter: VENUE_OF[detail.exhibition.slug]?.unitsPerMeter,
  };

  if (!query) {
    // 캐시 화면은 주소의 값을 모른다. 브라우저가 읽어 그린다. 서버 HTML은 값이 없는 지도다 — 대부분의 주소(값 없음)는
    // 예전 서버 렌더와 같은 HTML이고, `?booth=`도 부스 초점은 원래 브라우저가 잡는다(fair-map-screen.tsx focusBooth).
    return (
      <Suspense fallback={<FairMapScreen {...screen} />}>
        <FairMapFromQuery {...screen} />
      </Suspense>
    );
  }

  const { booth, route, romi } = query;
  // `?booth=<id>&route=1`: 부스 상세 아래 바 "길 안내"(4-02)로 왔다. 지도에서 그 부스로 길 안내(UI 9)를 바로 시작한다.
  return (
    <FairMapScreen
      // 부스 상세 "지도에서 보기"는 앞의 지도로 돌아간 뒤 그 자리를 `?booth=`로 바꾼다(lib/nav/open-map.ts).
      // 같은 화면에서 부스만 바뀌어도 카드와 초점을 처음부터 다시 잡게 부스마다 새로 그린다.
      key={booth ?? ""}
      {...screen}
      initialFocusId={booth}
      initialRoute={!!booth && route === "1"}
      // `?romi=known`: 부스 목록 8-04 "답 바꾸기"로 왔다. 로미 시트를 1-07 제가 알고 있는 것으로 연다.
      initialRomi={romi === "known" ? "known" : undefined}
    />
  );
}
