/**
 * 행사를 서비스에 올렸나(0101, 2026-12-09 Ted: "적어도 admin에만 떠있고 내가 올릴지 말지를 결정하게끔").
 *
 * 열 수 있나(openable.ts, 지도에 부스가 놓였나)와 다른 축이다.
 * - 안 올림: 관리자만 본다. 방문객 목록, 상세, 부스, 지도, 알림, 아티클, 사이트맵 어디에도 없다(상세는 404).
 * - 올림 + 지도 없음: 예전처럼 목록에 흐린 "진행 예정".
 * - 올림 + 지도 있음: 열린다.
 *
 * `publishedAt === undefined`는 0101 적용 전(칸이 없음)이라 예전처럼 모두 보인다.
 * 새 행사는 어느 길로 만들든 칸이 비어(null) 안 올린 채로 시작한다.
 */
import type { Exhibition } from "@/lib/types";

export function isExhibitionPublished(ex: Pick<Exhibition, "publishedAt">): boolean {
  return ex.publishedAt !== null;
}

/** 0101 적용 전에 올리기, 내리기를 누르면 던진다. 라우트가 409로 바꾼다. */
export class PublishGateNotReadyError extends Error {
  constructor() {
    super(PUBLISH_GATE_PENDING);
    this.name = "PublishGateNotReadyError";
  }
}

// 관리자 화면 문구(해요체, 가운뎃점 없음, "전시" 없음).
export const PUBLISH_GATE_PENDING = "0101 적용 전";
export const PUBLISHED_LABEL = "서비스에 보임";
export const UNPUBLISHED_LABEL = "서비스에 안 보임";
export const PUBLISH_ACTION = "서비스에 올리기";
export const UNPUBLISH_ACTION = "내리기";

/** PostgREST가 없는 칸을 말하는 오류인가(0101 적용 전). 42703 = undefined_column. */
export function isMissingPublishColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /published_(at|by)/.test(error.message ?? "") && /column|does not exist|schema cache/i.test(error.message ?? "");
}
