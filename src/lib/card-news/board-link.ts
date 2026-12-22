// 카드뉴스 편과 브랜드 연락 보드를 잇는 판단(2026-12-22). 순수, I/O 없음.
//
// - 확답이 두 곳에 있다: 편 칩(card_news_episode_brand.confirm)과 보드(게시 전 공유 + 허락 범위). 칩이 확답인데 보드가 못 따라오면
//   ig:publish 허락 문이 "허락 범위에 없는 용도"로 멈춘다(12/20 18편). 한쪽에서 확답하면 다른 쪽도 켜고(card-confirm 동작),
//   그래도 어긋나면 편 화면에 경고한다(confirmGaps).
// - 게시 알림: 올라간 편의 브랜드마다 알림을 보냈나(notifyView). 편 줄의 notifiedAt이 먼저이고, 없으면 보드 체크 "게시 알림 보냄"이
//   편이 올라간 뒤에 켜졌는지로 본다(0111 적용 전에도 보이게). 보내는 기능은 없다(기록과 표시만).
import type { ContactView } from "@/lib/brands/contact-actions";
import type { BrandContactChannel, CardNewsEpisode, CardNewsNotifyVia } from "@/lib/types";
import { CARD_NEWS_NOTIFY_VIA_LABEL, compareCardNewsBrands } from "./model";

/** 칩 확답과 같이 켜져 있어야 하는 보드 칸. 사진은 보내 준 사진이나 계정 사진 어느 쪽이든 된다. */
export function boardGaps(view: Pick<ContactView, "allowedUse" | "checklist"> | null | undefined): string[] {
  if (!view) return ["연락 보드 기록 없음"];
  const use = new Set(view.allowedUse);
  const out: string[] = [];
  if (!view.checklist["preview-shared"]) out.push("게시 전 공유");
  if (!use.has("sent-photo") && !use.has("account-photo")) out.push("사진");
  if (!use.has("text")) out.push("글");
  if (!use.has("tag")) out.push("계정 표기");
  return out;
}

export interface ConfirmGap {
  participantId: string;
  name: string;
  gaps: string[];
}

/**
 * 칩이 확답인데 보드가 못 따라온 브랜드. 보드를 못 읽었으면(boards가 null) 판단하지 않는다(빈 목록) — "어긋남 없음"으로
 * 위장하지 않도록 부르는 쪽이 못 읽었다는 문장을 따로 낸다.
 */
export function confirmGaps(
  ep: Pick<CardNewsEpisode, "brands">,
  boards: ReadonlyMap<string, Pick<ContactView, "allowedUse" | "checklist">> | null,
): ConfirmGap[] {
  if (!boards) return [];
  return ep.brands
    .filter((b) => b.confirm === "confirmed")
    .map((b) => ({ participantId: b.participantId, name: b.name || b.participantId, gaps: boardGaps(boards.get(b.participantId)) }))
    .filter((g) => g.gaps.length > 0);
}

/** 경고 한 줄. 어긋난 곳이 없으면 null. */
export function confirmGapLine(gaps: ConfirmGap[]): string | null {
  if (gaps.length === 0) return null;
  return `확답과 연락 보드가 달라요. ${gaps.map((g) => `${g.name}(보드에 ${g.gaps.join(", ")} 없음)`).join(", ")}`;
}

/** 보드 연락 채널 → 알림 보낼 곳. 인스타는 DM, 메일은 메일. 그 밖은 모름(null). */
export function viaOfChannel(channel: BrandContactChannel | null | undefined): CardNewsNotifyVia | null {
  return channel === "instagram" ? "dm" : channel === "email" ? "email" : null;
}

export interface NotifyBoard {
  channel: BrandContactChannel | null;
  checklist: Record<string, string>;
}

export interface NotifyRow {
  participantId: string;
  name: string;
  slideNo: number | null;
  /** 보낸 곳. 안 보냈으면 보드 채널로 짐작한 곳(defaultVia)만 있다. */
  via: CardNewsNotifyVia | null;
  defaultVia: CardNewsNotifyVia | null;
  sentAt: string | null;
  /** 보냄 기록이 어디서 왔나. episode: 편 줄(0111), board: 보드 체크 "게시 알림 보냄". */
  from: "episode" | "board" | null;
}

export interface NotifyView {
  /** 알림 안 함(브랜드 태그 없는 행사 안내편). */
  skip: boolean;
  /** 편 줄에 알림 칸이 있나(0111). 없으면 보드 체크로만 본다. */
  perEpisode: boolean;
  total: number;
  sent: number;
  rows: NotifyRow[];
}

/** 올라간 편 하나의 게시 알림 목록. 브랜드 줄 순서(장 번호, 이름). */
export function notifyView(
  ep: Pick<CardNewsEpisode, "brands" | "postedAt" | "postNotifySkip">,
  boards: ReadonlyMap<string, NotifyBoard>,
): NotifyView {
  const skip = ep.postNotifySkip === true;
  const perEpisode = ep.brands.some((b) => b.notifiedAt !== undefined);
  const postedMs = ep.postedAt ? Date.parse(ep.postedAt) : null;
  const rows = [...ep.brands].sort(compareCardNewsBrands).map((b): NotifyRow => {
    const board = boards.get(b.participantId);
    const defaultVia = viaOfChannel(board?.channel);
    if (b.notifiedAt) {
      return { participantId: b.participantId, name: b.name || b.participantId, slideNo: b.slideNo, via: b.notifiedVia ?? defaultVia, defaultVia, sentAt: b.notifiedAt, from: "episode" };
    }
    // 편 줄 기록이 없으면 보드 체크가 이 편이 올라간 뒤에 켜졌을 때만 보낸 것으로 본다(앞 편 알림을 이 편 것으로 세지 않게).
    const boardAt = board?.checklist["post-notified"];
    const boardSent = !!boardAt && postedMs !== null && Date.parse(boardAt) >= postedMs;
    return {
      participantId: b.participantId,
      name: b.name || b.participantId,
      slideNo: b.slideNo,
      via: boardSent ? defaultVia : null,
      defaultVia,
      sentAt: boardSent ? boardAt : null,
      from: boardSent ? "board" : null,
    };
  });
  return { skip, perEpisode, total: skip ? 0 : rows.length, sent: skip ? 0 : rows.filter((r) => r.sentAt).length, rows };
}

/** 요약 한 줄. 예: "알림 보낼 곳 5곳 / 보냄 3곳", "알림 안 함". */
export function notifySummary(v: Pick<NotifyView, "skip" | "total" | "sent">): string {
  if (v.skip) return "알림 안 함";
  if (v.total === 0) return "알림 보낼 브랜드 없음";
  return `알림 보낼 곳 ${v.total}곳 / 보냄 ${v.sent}곳`;
}

export const notifyViaLabel = (v: CardNewsNotifyVia | null) => (v ? CARD_NEWS_NOTIFY_VIA_LABEL[v] : "보낼 곳 모름");
