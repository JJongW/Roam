// 인스타 카드뉴스 편(0084)의 이름표, 순서, 한 줄 요약. 순수 함수만 둔다(어드민 화면, CLI, 저장소가 같이 쓴다).
import type { CardNewsConfirm, CardNewsConfirmBasis, CardNewsEpisode, CardNewsEpisodeBrand, CardNewsNotifyVia, CardNewsStatus } from "@/lib/types";

export const CARD_NEWS_STATUS_LABEL: Record<CardNewsStatus, string> = {
  planning: "기획",
  making: "만드는 중",
  brand_review: "브랜드 확인 대기",
  ready: "준비 끝",
  scheduled: "올릴 시각 정함",
  posted: "올림",
  held: "보류",
};

export const CARD_NEWS_CONFIRM_LABEL: Record<CardNewsConfirm, string> = {
  not_sent: "안 보냄",
  sent: "답 기다림",
  confirmed: "확인",
  revision: "수정 요청",
  waiting_photo: "사진 기다림",
  needs_ted: "Ted 확인 필요",
};

/** 확답의 근거(0111, 2026-12-22 Ted 결정). 근거와 상관없이 확답이면 통과한다. */
export const CARD_NEWS_CONFIRM_BASIS_LABEL: Record<CardNewsConfirmBasis, string> = {
  brand_reply: "브랜드 답",
  read_no_reply: "읽고 답 없음",
  ted_decision: "Ted 결정",
};

/** 게시 알림을 보낸 곳(0111). */
export const CARD_NEWS_NOTIFY_VIA_LABEL: Record<CardNewsNotifyVia, string> = { dm: "DM", email: "메일" };

/** 브랜드 줄 순서: 장 번호 순(없으면 뒤), 같으면 이름 순. */
export function compareCardNewsBrands(
  a: Pick<CardNewsEpisodeBrand, "slideNo" | "name">,
  b: Pick<CardNewsEpisodeBrand, "slideNo" | "name">,
): number {
  const sa = a.slideNo ?? Number.MAX_SAFE_INTEGER;
  const sb = b.slideNo ?? Number.MAX_SAFE_INTEGER;
  return sa - sb || a.name.localeCompare(b.name, "ko");
}

/** 아직 확인이 안 끝난 브랜드(확인 말고 전부). */
export function waitingBrands(ep: Pick<CardNewsEpisode, "brands">): CardNewsEpisodeBrand[] {
  return ep.brands.filter((b) => b.confirm !== "confirmed");
}

/** 요약에 싣는 순서. 올림이 먼저, 보류는 끝. */
const SUMMARY_ORDER: CardNewsStatus[] = ["posted", "scheduled", "ready", "brand_review", "making", "planning", "held"];

/**
 * 박람회 하나의 한 줄 요약. 예: "10편 중 7편 올림, 1편 올릴 시각 정함, 2편 브랜드 확인 대기".
 * 편이 없으면 "아직 편이 없어요".
 */
export function summarizeEpisodes(episodes: Pick<CardNewsEpisode, "status">[]): string {
  if (episodes.length === 0) return "아직 편이 없어요";
  const counts = new Map<CardNewsStatus, number>();
  for (const e of episodes) counts.set(e.status, (counts.get(e.status) ?? 0) + 1);
  const parts = SUMMARY_ORDER.filter((s) => counts.get(s)).map((s) => `${counts.get(s)}편 ${CARD_NEWS_STATUS_LABEL[s]}`);
  return `${episodes.length}편 중 ${parts.join(", ")}`;
}

/**
 * 다음에 할 일 한 줄. 결정적이다(LLM 없음).
 * 시각이 정해진 편 → 준비 끝인데 시각 없는 편 → 브랜드 답을 기다리는 편 → 만드는 중 순으로 하나만 고른다.
 */
export function nextAction(episodes: CardNewsEpisode[]): string | null {
  const by = (s: CardNewsStatus) => episodes.filter((e) => e.status === s).sort((a, b) => a.no - b.no);
  const scheduled = by("scheduled").sort((a, b) => (a.plannedAt ?? "").localeCompare(b.plannedAt ?? ""));
  if (scheduled[0]) return `${scheduled[0].no}편을 정한 시각에 올려요`;
  const ready = by("ready");
  if (ready[0]) return `${ready[0].no}편 올릴 시각을 정해요`;
  const review = by("brand_review");
  if (review[0]) {
    const names = waitingBrands(review[0]).map((b) => b.name || b.participantId);
    return names.length ? `${review[0].no}편 브랜드 답을 기다려요(${names.join(", ")})` : `${review[0].no}편 브랜드 확인이 끝났어요. 준비 끝으로 바꿔요`;
  }
  const making = [...by("making"), ...by("planning")];
  if (making[0]) return `${making[0].no}편을 마저 만들어요`;
  return null;
}

/** 한국 시각으로 짧게. 예: "12월 4일 10:00". */
export function formatKst(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${hh}:${mm}`;
}

/** datetime-local 칸 값(한국 시각, "2026-12-04T10:00"). */
export function toKstInput(iso: string | null): string {
  if (!iso) return "";
  return new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 16);
}

/** datetime-local 칸 값(한국 시각) → 시간대 붙은 ISO. 비었으면 null. */
export function fromKstInput(v: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00+09:00` : null;
}
