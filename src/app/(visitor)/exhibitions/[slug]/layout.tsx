import { FLOORPLANS, type Floorplan } from "@/lib/floorplans";
import {
  SkeletonFloorplanProvider,
  type SkeletonFloorplan,
} from "@/components/map-v2/skeleton-floorplan";

type Props = {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
};

/** 뼈대가 그리는 칸만 남긴다(색, 장식, 입구, 길 안내 영역은 뼈대에 쓰지 않는다). */
function skeletonOf(fp: Floorplan | undefined): SkeletonFloorplan | undefined {
  if (!fp) return undefined;
  return {
    width: fp.width,
    height: fp.height,
    halls: fp.halls.map(({ name, x, y, w, h }) => ({ name, x, y, w, h })),
    booths: fp.booths.map(({ code, x, y, w, h, rotate }) =>
      rotate ? { code, x, y, w, h, rotate } : { code, x, y, w, h },
    ),
  };
}

/**
 * 행사 주소 아래(지도, 부스 목록 등) 공통 겉. 그리는 것은 없고, 지도 뼈대(loading.tsx)가 쓸 그 행사 도면 모양 하나를
 * 서버에서 골라 넘긴다(2026-12-19). 뼈대가 FLOORPLANS 전체를 브라우저로 끌고 오지 않게 하려는 것이다
 * (components/map-v2/skeleton-floorplan.tsx).
 */
export default async function ExhibitionLayout({ children, params }: Props) {
  const { slug } = await params;
  return (
    <SkeletonFloorplanProvider value={skeletonOf(FLOORPLANS[slug])}>{children}</SkeletonFloorplanProvider>
  );
}
