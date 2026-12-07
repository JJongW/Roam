// 카드뉴스 게시 승인 판정(0086, 관리자 > 콘텐츠). 순수 — 화면(버튼 켜기)과 승인 API(다시 확인)가 같은 함수를 쓴다.
//
// 결정(2026-12-07 PRD 인터뷰 10): 카드 장 미리보기와 캡션 전문을 다 봐야 승인 버튼이 켜진다. 승인은 누가, 언제,
// 어느 시각으로 승인했는지를 남길 뿐이고 게시하지 않는다. 실제 게시는 지금처럼 npm run ig:publish가 한다.
import type { CardNewsEpisode, CardNewsStatus } from "@/lib/types";

export interface CardNewsPreview {
  episodeId: string;
  slideUrls: string[];
  caption: string;
  preparedBy: string | null;
  preparedAt: string;
}

export interface CardNewsApproval {
  id: string;
  episodeId: string;
  approvedBy: string;
  approvedAt: string;
  plannedAt: string;
  slideCount: number;
  captionSha256: string;
  previewPreparedAt: string;
}

/** 자동 게시(ig:publish)가 올릴 수 있는 장 수. 11장부터는 Aside가 웹에서 올린다(2026-12-04 Ted). */
export const AUTO_PUBLISH_MAX_SLIDES = 10;

/** 승인할 수 있는 편 상태: 준비 끝, 올릴 시각 정함. 그 앞(기획, 만드는 중, 브랜드 확인 대기)은 제안이다. */
export const APPROVABLE_STATUSES: readonly CardNewsStatus[] = ["ready", "scheduled"];

/** 게시가 끝난 편. 올린 시각이 있으면 편 상태가 아직 앞 단계여도 올림으로 본다(2026-12-07 결정). */
export function isPostedEpisode(ep: Pick<CardNewsEpisode, "status" | "postedAt">): boolean {
  return ep.status === "posted" || !!ep.postedAt;
}

/** 누가 올리나. auto: ig:publish 자동 게시, aside: 11장부터 Aside가 웹에서. 장 수를 모르면 null. */
export function publishRoute(slides: number | null): "auto" | "aside" | null {
  if (slides === null || slides <= 0) return null;
  return slides > AUTO_PUBLISH_MAX_SLIDES ? "aside" : "auto";
}

const sameInstant = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && Date.parse(a) === Date.parse(b);

/** 가장 최근 승인이 지금 미리보기와 올릴 시각에 그대로 맞나. 미리보기나 시각이 바뀌었으면 다시 승인한다. */
export function approvalIsCurrent(
  a: CardNewsApproval | null | undefined,
  ep: Pick<CardNewsEpisode, "plannedAt">,
  preview: CardNewsPreview | null | undefined,
): boolean {
  if (!a || !preview) return false;
  return sameInstant(a.previewPreparedAt, preview.preparedAt) && sameInstant(a.plannedAt, ep.plannedAt);
}

/**
 * 승인을 막는 이유(해요체). 막을 게 없으면 null. seen을 주면 다 봤는지도 본다(화면의 본 장 수와 캡션 끝까지 읽음).
 */
export function approveBlock(
  ep: Pick<CardNewsEpisode, "status" | "postedAt" | "plannedAt">,
  preview: CardNewsPreview | null | undefined,
  seen?: { slides: number; caption: boolean },
): string | null {
  if (isPostedEpisode(ep)) return "이미 올린 편이에요";
  if (!APPROVABLE_STATUSES.includes(ep.status)) return "아직 제안 단계라 승인할 게 없어요";
  if (!ep.plannedAt) return "올릴 시각 기록이 없어요";
  if (!preview || preview.slideUrls.length === 0) return "카드 장 미리보기와 캡션 기록이 없어요";
  if (seen) {
    const n = preview.slideUrls.length;
    if (seen.slides < n) return `카드 장을 다 봐 주세요(${Math.min(seen.slides, n)}/${n}장 봄)`;
    if (!seen.caption) return "캡션을 끝까지 봐 주세요";
  }
  return null;
}
