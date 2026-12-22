// 카드뉴스 편 지우기의 판정(2026-12-22). 순수, I/O 없음. 관리자 화면(버튼), 지우기 API, npm run card-news --delete가 같이 쓴다.
//
// 지우는 것: 편 한 줄과 거기 걸린 브랜드 줄, 검사 기록, 미리보기, 승인 줄(FK cascade), 비공개 저장소의 미리보기 파일.
// 지우지 않는 것: 올라간 편. 인스타에 게시물이 있는데 편이 사라지면 성과와 브랜드 알림이 붙을 곳이 없어진다.
// 승인했거나 올릴 시각을 정한 편은 한 번 더 확인한다(누가 올리려고 준비해 둔 편일 수 있다).
// 누가, 언제, 어느 편을 지웠는지는 change_log(0049, FK 없음)에 지운 편 요약과 함께 남는다.
import type { CardNewsEpisode } from "@/lib/types";

/** 같이 지워질 것의 수. null은 표가 없거나(마이그레이션 전) 읽지 못해 모름. */
export interface DeleteImpact {
  brands: number;
  checks: number | null;
  approvals: number | null;
  /** 미리보기 장 수. 미리보기가 없으면 0. */
  previewSlides: number | null;
}

type Ep = Pick<CardNewsEpisode, "postedAt" | "permalink" | "mediaId" | "status">;

/** 지울 수 없는 이유(해요체). 지울 수 있으면 null. */
export function deleteBlock(ep: Ep): string | null {
  const marks = [ep.postedAt && "올린 시각", ep.permalink && "게시물 주소", ep.mediaId && "media id"].filter(Boolean);
  if (marks.length) return `올라간 편이라 지울 수 없어요(${marks.join(", ")} 있음)`;
  return null;
}

/** 한 번 더 확인할 이유(해요체). 승인 줄이 있거나 올릴 시각이 정해진 편. 없으면 null. */
export function deleteSecondConfirm(ep: Pick<CardNewsEpisode, "plannedAt">, impact: Pick<DeleteImpact, "approvals">): string | null {
  const why = [impact.approvals ? "승인한 기록" : null, ep.plannedAt ? "올릴 시각" : null].filter(Boolean);
  return why.length ? `${why.join("과 ")}이 있는 편이에요. 그래도 지우는지 한 번 더 확인해 주세요` : null;
}

const part = (n: number | null, label: string) => (n === null ? `${label} 모름` : `${label} ${n}줄`);

/** 같이 지워질 것 한 줄. 예: "브랜드 줄 2개, 검사 기록 3줄, 승인 0줄, 미리보기 9장". */
export function impactLine(i: DeleteImpact): string {
  return [
    `브랜드 줄 ${i.brands}개`,
    part(i.checks, "검사 기록"),
    part(i.approvals, "승인"),
    i.previewSlides === null ? "미리보기 모름" : i.previewSlides ? `미리보기 ${i.previewSlides}장` : "미리보기 없음",
  ].join(", ");
}

/** change_log에 남길 지운 편 요약(field_diffs.deleted.before). 번호는 파일 들이기가 다시 만들지 않는 데 쓴다(admin-edits.ts). */
export function deletedSnapshot(ep: CardNewsEpisode, impact: DeleteImpact) {
  return {
    no: ep.no,
    title: ep.title,
    status: ep.status,
    plannedAt: ep.plannedAt,
    publishVia: ep.publishVia ?? null,
    brands: ep.brands.map((b) => ({ participantId: b.participantId, name: b.name, slideNo: b.slideNo, confirm: b.confirm, note: b.note })),
    impact,
  };
}
