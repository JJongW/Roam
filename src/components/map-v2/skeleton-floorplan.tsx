"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Floorplan } from "@/lib/floorplans";

/**
 * 지도 뼈대(UI 3-03)가 그리는 도면 모양. 홀 바닥과 부스 칸 자리만 있다(이름, 색, 장식 없음).
 *
 * 왜 컨텍스트인가(2026-12-19): loading.js는 params를 받지 못해서(Next 16 문서) 예전엔 클라이언트에서 slug를 읽고
 * FLOORPLANS 전체를 import했다. 그러면 도면 JSON 전부가 지도 경로의 브라우저 번들에 실린다. 이제는 행사 레이아웃
 * (서버, params를 받는다)이 그 행사 모양 하나만 골라 여기에 넣고, 뼈대는 그것만 읽는다.
 */
export type SkeletonFloorplan = Pick<Floorplan, "width" | "height"> & {
  halls: Pick<Floorplan["halls"][number], "name" | "x" | "y" | "w" | "h">[];
  booths: Pick<Floorplan["booths"][number], "code" | "x" | "y" | "w" | "h" | "rotate">[];
};

const SkeletonFloorplanContext = createContext<SkeletonFloorplan | undefined>(undefined);

export function SkeletonFloorplanProvider({
  value,
  children,
}: {
  value: SkeletonFloorplan | undefined;
  children: ReactNode;
}) {
  return <SkeletonFloorplanContext.Provider value={value}>{children}</SkeletonFloorplanContext.Provider>;
}

/** 지금 행사의 뼈대 도면. 도면이 없는 행사나 레이아웃 밖이면 undefined(뼈대가 바닥만 깐다). */
export function useSkeletonFloorplan(): SkeletonFloorplan | undefined {
  return useContext(SkeletonFloorplanContext);
}
