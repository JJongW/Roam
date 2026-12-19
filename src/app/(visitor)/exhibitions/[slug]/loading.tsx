"use client";

import { MapSkeleton } from "@/components/map-v2/map-skeleton";
import { useSkeletonFloorplan } from "@/components/map-v2/skeleton-floorplan";

// 이 주소는 지도로 넘겨 주기만 한다(page.tsx). 넘어가는 동안에도 피드 뼈대가 아니라
// 그 박람회 배치도 뼈대를 보여 준다(UI 3-03, map/loading.tsx와 같다). 모양은 행사 레이아웃(layout.tsx)이 넘긴다.
export default function Loading() {
  return <MapSkeleton floorplan={useSkeletonFloorplan()} />;
}
