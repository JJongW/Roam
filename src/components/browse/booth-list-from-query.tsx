"use client";

import type { ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { BoothListScreen } from "@/components/browse/booth-list-screen";

/**
 * 캐시에 든 부스 목록(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)은 서버가 `?c=`를 모른다.
 * 예전 서버 페이지처럼 주소의 분류(`?c=<분류 id>` 또는 `hearts`)를 넘긴다. 분류 줄을 누르면 주소가 바뀌고 이 값도 바뀐다.
 */
export function BoothListFromQuery(props: Omit<ComponentProps<typeof BoothListScreen>, "category">) {
  const c = useSearchParams().get("c") ?? undefined;
  return <BoothListScreen {...props} category={c} />;
}
