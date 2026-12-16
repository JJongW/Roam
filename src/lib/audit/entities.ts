import type { AuditEntity } from "./diff";

/**
 * 엔티티별로 "이력에 담을 필드"와 "빈 값이 뭔지". 새 엔티티를 붙일 때 이 표에만
 * 한 줄 추가하면 diff·되돌리기가 같이 따라온다.
 */
interface EntitySpec {
  fields: readonly string[];
  emptyFor: (field: string) => unknown;
}

const LIST_FIELDS = new Set([
  "valueTags",
  "thingsToDo",
  "timing",
  "memoryHooks",
  "images",
  "tags",
  "aliases",
]);
const MAP_FIELDS = new Set(["recommendationReasons"]);

function emptyByShape(field: string): unknown {
  if (MAP_FIELDS.has(field)) return {};
  if (LIST_FIELDS.has(field)) return [];
  return "";
}

export const AUDIT_SPECS: Record<AuditEntity, EntitySpec> = {
  // upsertBoothEnrichment가 실제로 갈아끼우는 저작 필드들.
  booth_enrichment: {
    fields: [
      "summary",
      "roamInterpretation",
      "sourceUrl",
      "valueTags",
      "recommendationReasons",
      "thingsToDo",
      "timing",
      "memoryHooks",
    ],
    emptyFor: emptyByShape,
  },
  // 인입·admin이 바꾸는 부스 본체. 좌표(x·y)는 도면이 진실이라 뺀다.
  booth: {
    fields: [
      "name",
      "company",
      "description",
      "longDescription",
      "images",
      "logoUrl",
      "instagramUrl",
      "websiteUrl",
      "tags",
      "aliases",
      "kind",
    ],
    emptyFor: emptyByShape,
  },
  exhibition: {
    fields: ["name", "venue", "description", "startDate", "endDate", "tips"],
    emptyFor: emptyByShape,
  },
  // 초안 검수 결과. 반려는 필드가 안 바뀌므로 상태 전이를 diff로 남긴다 —
  // 그래야 "바뀐 게 없으면 안 남긴다" 규칙에 걸리지 않고 이력에 보인다.
  enrichment_candidate: {
    fields: ["status"],
    emptyFor: emptyByShape,
  },
  event: {
    fields: ["title", "description", "startTime", "endTime", "rewardInfo"],
    emptyFor: emptyByShape,
  },
  // 브랜드 프로필 칸(0061). 칸 하나가 한 엔티티라 value·status·sources만 본다.
  // AI 초안을 사람이 고치거나 승인한 기록이 다음 초안의 재료가 된다(lib/brands/lessons.ts).
  brand_profile_field: {
    fields: ["value", "status", "sources"],
    emptyFor: (field) => (field === "sources" ? [] : ""),
  },
  // 브랜드 먼저 인입(brands.v1)이 만든 브랜드와 참가 사실. 부스 연결(applyExhibitorPlan)이
  // 만드는 행은 지금처럼 이력을 남기지 않는다 — 그쪽은 부스 이력이 원천이다.
  exhibitor: {
    fields: ["canonicalName", "legalName", "aliases", "instagramUrl", "websiteUrl", "metadata"],
    emptyFor: (field) => (field === "aliases" ? [] : field === "metadata" ? {} : ""),
  },
  exhibition_participant: {
    fields: ["exhibitorId", "exhibitionId", "displayName", "aliases", "sourceUrls", "metadata"],
    emptyFor: (field) => (field === "aliases" || field === "sourceUrls" ? [] : field === "metadata" ? {} : ""),
  },
  // 아티클 결정 되돌리기(12-02, lib/articles/decision.ts reopenArticle). 본문은 바뀌지 않아 상태 전이만 남긴다.
  article: {
    fields: ["status", "decidedBy", "decidedAt", "rejectReason"],
    emptyFor: () => null,
  },
  // 영업 건(0087, 12-08). 단계 옮김과 상태, 표시 문구 확인을 남기고 그 줄에서 되돌린다(lib/admin/sales.ts).
  // "created"는 만들었다는 기록뿐이라 되돌리지 않는다.
  sales_deal: {
    fields: ["created", "stage", "stageEnteredAt", "status", "lostReason", "disclosureCheckedAt"],
    emptyFor: () => null,
  },
  // 받은 돈 한 줄(0087). 넣기를 되돌리면 그 줄을 지운다.
  sales_deal_payment: {
    fields: ["payment"],
    emptyFor: () => null,
  },
  // 관리자 역할 표(0089, 12-08). 열쇠는 메일, "role"과 "perm:<권한>"을 남긴다(lib/admin/roles.ts).
  admin_role: {
    fields: ["role", "perm:read", "perm:edit", "perm:approve", "perm:destructive", "perm:manage-roles"],
    emptyFor: () => null,
  },
  // 부스 짧은 요약(0104, 12-11 Ted 16번). 사람이 고치고 숨긴 것과 스크립트가 쓴 것을 같이 남긴다.
  booth_short_summary: {
    fields: ["text", "origin", "hidden", "tagLine", "issues"],
    emptyFor: (field) => (field === "issues" ? [] : field === "hidden" ? false : ""),
  },
  // 카드뉴스 편과 브랜드 줄(0084)을 관리자에서 고친 기록(2026-12-16). 파일 들이기가 이 칸들을 덮지 않는 근거다(lib/card-news/admin-edits.ts).
  card_news_episode: {
    fields: ["status", "plannedAt", "plannedTentative", "postedAt", "permalink", "mediaId", "note"],
    emptyFor: () => null,
  },
  card_news_episode_brand: {
    fields: ["confirm", "slideNo", "note"],
    emptyFor: () => null,
  },
};
