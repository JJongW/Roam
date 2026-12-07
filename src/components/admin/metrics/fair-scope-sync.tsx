"use client";

import { useEffect } from "react";
import { selectAdminExhibition } from "@/components/admin/select-exhibition";

/**
 * 주소의 ?fair=로 연 행사를 위쪽 행사 고르기(쿠키)에도 맞춘다(헤더 결정 12-07: 홈 "나빠짐" 줄을 누르면 그 행사로).
 * 화면은 이미 그 행사로 그렸으니 다시 읽지 않는다. 못 맞춰도 이 화면은 그대로 보인다.
 */
export function FairScopeSync({ exhibitionId }: { exhibitionId: string }) {
  useEffect(() => {
    selectAdminExhibition(exhibitionId).catch(() => {});
  }, [exhibitionId]);
  return null;
}
