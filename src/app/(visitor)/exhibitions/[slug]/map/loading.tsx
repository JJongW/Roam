"use client";

import { MapSkeleton } from "@/components/map-v2/map-skeleton";
import { useSkeletonFloorplan } from "@/components/map-v2/skeleton-floorplan";

// 지도를 불러오는 동안 그 박람회의 실제 배치도 모양을 뼈대로 보여 준다(UI 3-03).
// loading.js는 params를 받지 않아서(Next 16 문서) 행사 레이아웃(../layout.tsx)이 그 행사 모양 하나만 골라 넘긴다.
// 여기서 FLOORPLANS를 import하면 도면 JSON 전부가 지도 경로 번들에 실린다(2026-12-19).
export default function Loading() {
  return <MapSkeleton floorplan={useSkeletonFloorplan()} />;
}
