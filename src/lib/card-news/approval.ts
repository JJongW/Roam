// 카드뉴스 게시 승인 판정(0086, 관리자 > 카드뉴스 /admin/content). 순수 — 화면(버튼 켜기)과 승인 API(다시 확인)가 같은 함수를 쓴다.
//
// 결정(2026-12-07 PRD 인터뷰 10): 카드 장 미리보기와 캡션 전문을 다 봐야 승인 버튼이 켜진다. 승인은 누가, 언제,
// 어느 시각으로 승인했는지를 남길 뿐이고 게시하지 않는다. 실제 게시는 지금처럼 npm run ig:publish가 한다.
import type { CardNewsEpisode, CardNewsStatus } from "@/lib/types";

/**
 * 미리보기를 만들 때 돌린 허락 문 결과(0090 gate_result). problems가 비어야 승인할 수 있다.
 * problems는 permission-gate.ts가 돌려준 이유 그대로라 줄마다 브랜드 이름이 앞에 붙는다.
 * 어느 장에 그 브랜드가 나오는지는 브랜드 파일(publish-brands.v1)에 칸이 없어 남기지 않는다.
 */
export interface PreviewGateResult {
  checkedAt: string;
  /** --no-brands로 브랜드가 하나도 없다고 밝힌 편. */
  noBrands: boolean;
  brands: { participantId: string; name?: string }[];
  problems: string[];
}

export interface CardNewsPreview {
  episodeId: string;
  /**
   * 장 주소. ig:publish --preview(source = publish-preview)가 만든 줄은 비공개 버킷 card-preview 안의 경로이고,
   * 화면은 서버에서 잠깐 쓰는 서명 주소로 바꿔 보여 준다.
   */
  slideUrls: string[];
  caption: string;
  preparedBy: string | null;
  preparedAt: string;
  /** 장마다 sha256(0090). 게시 직전 디스크 장과 맞대 본다. 0090 적용 전이거나 예전 줄이면 null. */
  slideSha256: string[] | null;
  /** 미리보기를 만든 곳(0090). 지금은 publish-preview 하나. */
  source: string | null;
  /** 허락 문 결과(0090). 없으면 null. */
  gateResult: PreviewGateResult | null;
}

/** 미리보기는 자동 게시 한도(10장)와 달리 20장까지 받는다(0086 slide_urls 1~20). 11장부터는 Aside가 웹에서 올린다. */
export const PREVIEW_MAX_SLIDES = 20;
/** 비공개 미리보기 버킷. 공개 버킷 ig-publish와 따로 둔다. */
export const PREVIEW_BUCKET = "card-preview";
/** 미리보기 줄의 source. */
export const PREVIEW_SOURCE = "publish-preview";

/**
 * 관리자 썸네일 가로 폭(px). 화면의 썸네일은 가로 135px 정도라 2배 화면에 맞춘다(2026-12-13, Supabase egress 한도).
 * ig:publish --preview가 장마다 `<폴더>/thumb/NN.jpg`로 같이 올린다. 원본은 크게 볼 때만 받는다.
 */
export const THUMB_WIDTH = 270;

/** 장 경로 → 같은 폴더의 썸네일 경로. 예전 http 주소는 썸네일이 없어 그대로 돌려준다. */
export function thumbPathOf(path: string): string {
  if (/^https?:/.test(path)) return path;
  const i = path.lastIndexOf("/");
  return i < 0 ? `thumb/${path}` : `${path.slice(0, i)}/thumb/${path.slice(i + 1)}`;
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

/** 지난 승인이 왜 지금 것이 아닌가. preview: 미리보기를 다시 만듦(장이 바뀜), planned: 올릴 시각이 바뀜. */
export function staleReason(
  a: CardNewsApproval | null | undefined,
  ep: Pick<CardNewsEpisode, "plannedAt">,
  preview: CardNewsPreview | null | undefined,
): "preview" | "planned" | null {
  if (!a || !preview || approvalIsCurrent(a, ep, preview)) return null;
  return sameInstant(a.previewPreparedAt, preview.preparedAt) ? "planned" : "preview";
}

/** 지난 승인이 풀린 이유 문구(해요체). */
export const STALE_LABEL = {
  preview: "장이 바뀌어 다시 봐야 해요",
  planned: "올릴 시각이 바뀌어 다시 승인해야 해요",
} as const;

/** 허락 문 결과 한 줄 요약(해요체). */
export function gateSummary(g: PreviewGateResult | null | undefined): string {
  if (!g) return "기록 없음";
  if (g.problems.length) return `걸림 ${g.problems.length}건`;
  return g.noBrands ? "브랜드 없음" : `통과, 브랜드 ${g.brands.length}곳`;
}

/**
 * 승인을 막는 이유(해요체). 막을 게 없으면 null. seen을 주면 다 봤는지도 본다(화면의 본 장 수와 캡션 끝까지 읽음).
 */
export function approveBlock(
  ep: Pick<CardNewsEpisode, "status" | "postedAt" | "plannedAt" | "plannedTentative"> & { brands?: Pick<CardNewsEpisode["brands"][number], "name" | "participantId" | "confirm">[] },
  preview: CardNewsPreview | null | undefined,
  seen?: { slides: number; caption: boolean },
): string | null {
  if (isPostedEpisode(ep)) return "이미 올린 편이에요";
  if (!APPROVABLE_STATUSES.includes(ep.status)) return "아직 제안 단계라 승인할 게 없어요";
  // 편에 나오는 브랜드가 모두 확답해야 올린다(2026-12-13 카드뉴스 뷰). 브랜드 목록을 안 준 호출(예전 시험)은 건너뛴다.
  const unconfirmed = (ep.brands ?? []).filter((b) => b.confirm !== "confirmed");
  if (unconfirmed.length) return `확답이 없는 브랜드가 있어요(${unconfirmed.map((b) => b.name || b.participantId).join(", ")})`;
  if (!ep.plannedAt) return "올릴 시각 기록이 없어요";
  // 달력 자리용 임시 시각(0100, 편성표 제안의 12:00)으로는 승인하지 않는다.
  if (ep.plannedTentative) return "올릴 시각을 먼저 정해 주세요";
  if (!preview || preview.slideUrls.length === 0) return "카드 장 미리보기와 캡션 기록이 없어요";
  // 게시 직전 대조에 쓸 지문이 없으면 승인해도 게시를 지킬 수 없다(0090 적용 전이거나 --preview 밖에서 만든 줄).
  if (!preview.slideSha256 || preview.slideSha256.length !== preview.slideUrls.length)
    return "장 지문 기록이 없어요. ig:publish --preview로 미리보기를 다시 만들어 주세요";
  if (!preview.gateResult) return "허락 문 기록이 없어요. ig:publish --preview로 미리보기를 다시 만들어 주세요";
  if (preview.gateResult.problems.length) return `허락 문에 걸린 브랜드가 있어요(${preview.gateResult.problems.length}건)`;
  if (seen) {
    const n = preview.slideUrls.length;
    if (seen.slides < n) return `카드 장을 다 봐 주세요(${Math.min(seen.slides, n)}/${n}장 봄)`;
    if (!seen.caption) return "캡션을 끝까지 봐 주세요";
  }
  return null;
}

/**
 * 실제 게시(ig:publish --publish --episode) 전에 볼 승인. 지금 미리보기에 맞는 승인이 있으면 그 미리보기의 장 지문과
 * 승인한 캡션 지문을 돌려준다. 미리보기가 있는데 승인이 없거나 풀렸으면 멈출 이유(해요체), 미리보기가 없으면 none.
 */
export function approvedForPublish(
  ep: Pick<CardNewsEpisode, "status" | "postedAt" | "plannedAt">,
  preview: CardNewsPreview | null | undefined,
  approval: CardNewsApproval | null | undefined,
): { ok: true; slideSha256: string[]; captionSha256: string } | { ok: false; reason: string } | { ok: "none" } {
  if (isPostedEpisode(ep)) return { ok: false, reason: "이미 올린 편이에요" };
  // 미리보기가 없는 편. 게시 CLI가 REQUIRE_APPROVAL에 따라 경고하고 올리거나 멈춘다.
  if (!preview) return { ok: "none" };
  if (!preview.slideSha256 || preview.slideSha256.length !== preview.slideUrls.length)
    return { ok: false, reason: "미리보기에 장 지문이 없어요. --preview로 다시 만들고 관리자에서 승인해 주세요" };
  if (!approval) return { ok: false, reason: "관리자 승인 기록이 없어요. 관리자 > 카드뉴스에서 장과 캡션을 다 보고 승인해 주세요" };
  const stale = staleReason(approval, ep, preview);
  if (stale) return { ok: false, reason: `승인한 뒤 바뀐 게 있어요. ${STALE_LABEL[stale]}` };
  return { ok: true, slideSha256: preview.slideSha256, captionSha256: approval.captionSha256 };
}

/** 게시 직전 대조. 디스크 장과 캡션의 지문이 승인한 것과 같으면 빈 배열, 다르면 이유 목록(해요체). */
export function compareWithApproved(
  disk: { slideSha256: string[]; captionSha256: string },
  approved: { slideSha256: string[]; captionSha256: string },
): string[] {
  const out: string[] = [];
  if (disk.slideSha256.length !== approved.slideSha256.length) {
    out.push(`장 수가 달라요(승인 ${approved.slideSha256.length}장, 지금 폴더 ${disk.slideSha256.length}장)`);
  } else {
    const changed = disk.slideSha256.flatMap((h, i) => (h === approved.slideSha256[i] ? [] : [i + 1]));
    if (changed.length) out.push(`승인한 장과 다른 장이 있어요(${changed.map((n) => `${n}장`).join(", ")})`);
  }
  if (disk.captionSha256 !== approved.captionSha256) out.push("캡션이 승인한 캡션과 달라요");
  return out;
}
