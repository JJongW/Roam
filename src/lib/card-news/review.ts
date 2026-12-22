// 카드뉴스 뷰(/admin/content, 2026-12-13 다시 짬)의 판정. 순수, I/O 없음.
//
// 이 뷰의 쓰임: Ted가 게시 전에 "이 편을 지금 올려도 되나"를 보고 승인한다. 그래서 편마다 실제 장, 캡션 전문, 올릴 시각,
// 브랜드마다 확답과 허락 문 결과, "올려도 돼요/막혔어요" 한 줄을 한 화면에 낸다. 확답과 편 상태는 같은 화면에서 고치고 바로
// 들어간다(2026-12-16, lib/card-news/admin-edits.ts). 판정은 늘 지금 DB 값으로 하므로 고친 뒤 새로 읽으면 결론 줄도 바뀐다.
import type { CardNewsConfirm, CardNewsEpisode } from "@/lib/types";
import { CARD_NEWS_CONFIRM_LABEL } from "./model";
import { approveBlock, approvedLine, isPostedEpisode, type CardNewsPreview, type PreviewGateResult } from "./approval";

/** 브랜드 한 곳의 허락 문 결과. */
export type GateState = "pass" | "empty-scope" | "no-permission" | "blocked" | "not-in-gate" | "no-record";

export const GATE_LABEL: Record<GateState, string> = {
  pass: "허락 문 통과",
  "empty-scope": "허락 범위 빔",
  "no-permission": "허락 기록 없음",
  blocked: "허락 문 막힘",
  "not-in-gate": "허락 문에 안 넣음",
  "no-record": "허락 문 기록 없음",
};

export interface BrandChip {
  participantId: string;
  name: string;
  slideNo: number | null;
  /** 편 브랜드 줄의 확답. 편 브랜드 목록에 없고 허락 문에만 있는 브랜드는 null. */
  confirm: CardNewsConfirm | null;
  confirmLabel: string;
  confirmed: boolean;
  gate: GateState;
  /** 막혔으면 이유 한 줄(해요체). */
  reason: string | null;
  blocked: boolean;
}

/** 허락 문 이유 한 줄 → 결과 종류. 문구는 permission-gate.ts checkPublishPermissions 그대로다. */
export function classifyGateProblem(text: string): GateState {
  if (text.includes("허락 범위가 비어")) return "empty-scope";
  if (text.includes("허락 기록이 없어요") || text.includes("아직 허락을 받지 않았어요")) return "no-permission";
  return "blocked";
}

/** "이름: 이유" 에서 이유만. */
const reasonOf = (text: string) => {
  const i = text.indexOf(": ");
  return i < 0 ? text : text.slice(i + 2);
};

/**
 * 편 브랜드마다 칩. 확답은 편 브랜드 줄(card_news_episode_brand), 허락 문은 미리보기 때 남긴 결과(gate_result)다.
 * 허락 문 이유는 "표기 이름: 이유" 모양이라 이름이나 출전 id로 브랜드에 붙인다(permission-gate.ts가 표기 이름을 앞에 쓴다).
 * 편 목록에 없는데 허락 문에만 있는 브랜드도 칩으로 보인다. 붙일 곳 없는 이유는 others로 돌려준다.
 */
export function brandChips(
  ep: Pick<CardNewsEpisode, "brands">,
  gate: PreviewGateResult | null | undefined,
): { chips: BrandChip[]; others: string[] } {
  const problems = [...(gate?.problems ?? [])];
  const used = new Set<number>();
  const take = (keys: string[]): string[] => {
    const out: string[] = [];
    problems.forEach((p, i) => {
      if (used.has(i)) return;
      if (keys.some((k) => k && p.startsWith(`${k}: `))) {
        used.add(i);
        out.push(p);
      }
    });
    return out;
  };
  const gateBrands = new Map((gate?.brands ?? []).map((b) => [b.participantId, b]));
  const build = (b: { participantId: string; name: string; slideNo: number | null; confirm: CardNewsConfirm | null }): BrandChip => {
    const g = gateBrands.get(b.participantId);
    const mine = take([b.name, b.participantId, g?.name ?? ""]);
    let state: GateState;
    if (!gate) state = "no-record";
    else if (mine.length) state = mine.map(classifyGateProblem).sort((x, y) => GATE_ORDER[x] - GATE_ORDER[y])[0];
    else if (!g) state = "not-in-gate";
    else state = "pass";
    const confirmed = b.confirm === null || b.confirm === "confirmed";
    const gateBad = state !== "pass" && state !== "no-record";
    const reason = !confirmed
      ? b.confirm === "needs_ted"
        ? "처음 보는 답이라 Ted 확인이 필요해요"
        : `확답이 없어요(${CARD_NEWS_CONFIRM_LABEL[b.confirm!]})`
      : state === "not-in-gate"
        ? "허락 문 브랜드 파일에 없어요. publish-brands.json에 넣고 --preview를 다시 돌려 주세요"
        : mine.length
          ? mine.map(reasonOf).join(" / ")
          : null;
    return {
      participantId: b.participantId,
      name: b.name || g?.name || b.participantId,
      slideNo: b.slideNo,
      confirm: b.confirm,
      confirmLabel: b.confirm === null ? "편 목록에 없음" : b.confirm === "confirmed" ? "확답" : CARD_NEWS_CONFIRM_LABEL[b.confirm],
      confirmed,
      gate: state,
      reason,
      blocked: !confirmed || gateBad,
    };
  };
  const chips = ep.brands.map((b) => build({ participantId: b.participantId, name: b.name, slideNo: b.slideNo, confirm: b.confirm }));
  const known = new Set(ep.brands.map((b) => b.participantId));
  for (const g of gate?.brands ?? []) {
    if (known.has(g.participantId)) continue;
    chips.push(build({ participantId: g.participantId, name: g.name ?? "", slideNo: null, confirm: null }));
  }
  const others = problems.filter((_, i) => !used.has(i));
  return { chips, others };
}

/** 한 브랜드에 이유가 여럿이면 더 무거운 쪽을 칩에 쓴다. */
const GATE_ORDER: Record<GateState, number> = { blocked: 0, "no-permission": 1, "empty-scope": 2, "not-in-gate": 3, "no-record": 4, pass: 5 };

export type Verdict = { state: "ok" | "approved" | "blocked" | "posted"; line: string };

/**
 * "올려도 돼요/막혔어요" 한 줄. 막힌 이유는 브랜드 쪽(확답, 허락 문)을 먼저, 그다음 편 쪽(상태, 시각, 미리보기)을 쓴다.
 * 승인 버튼은 state가 ok일 때만 켠다. 서버(승인 API)는 같은 approveBlock으로 다시 본다.
 */
export function episodeVerdict(input: {
  ep: CardNewsEpisode;
  preview: CardNewsPreview | null;
  chips: BrandChip[];
  others: string[];
  approved: { approvedBy: string; approvedAt: string } | null;
  signError: string | null;
}): Verdict {
  const { ep, preview, chips, others, approved, signError } = input;
  if (isPostedEpisode(ep)) return { state: "posted", line: "올린 편이에요" };
  const reasons: string[] = [];
  // Ted 확인 필요(0111)는 확답이 아니라 막힌다. 할 일이 달라(브랜드 답 기다리기와 Ted가 정하기) 따로 센다.
  const needsTed = chips.filter((c) => c.confirm === "needs_ted").map((c) => c.name);
  const unconfirmed = chips.filter((c) => !c.confirmed && c.confirm !== "needs_ted").map((c) => c.name);
  if (needsTed.length) reasons.push(`Ted 확인 필요 ${needsTed.length}곳(${needsTed.join(", ")})`);
  if (unconfirmed.length) reasons.push(`확답 없음 ${unconfirmed.length}곳(${unconfirmed.join(", ")})`);
  const gateBad = chips.filter((c) => c.confirmed && c.gate !== "pass" && c.gate !== "no-record");
  if (gateBad.length) {
    const by = new Map<GateState, string[]>();
    for (const c of gateBad) by.set(c.gate, [...(by.get(c.gate) ?? []), c.name]);
    for (const [g, names] of by) reasons.push(`${GATE_LABEL[g]} ${names.length}곳(${names.join(", ")})`);
  }
  if (others.length) reasons.push(`허락 문 ${others.length}건`);
  const block = approveBlock(ep, preview);
  // 브랜드 쪽 이유와 겹치는 편 쪽 문구(허락 문 걸림 n건, 확답 없음)는 다시 쓰지 않는다.
  if (block && !(reasons.length && (block.startsWith("허락 문에 걸린") || block.startsWith("확답이 없는")))) reasons.push(block);
  if (signError) reasons.push(signError);
  if (reasons.length) return { state: "blocked", line: `막혔어요. ${reasons.join(", ")}` };
  // 승인은 게시 허락이고 저절로 올리는 길은 없다(2026-12-22). 올리는 길은 게시 방법을 따른다.
  if (approved) return { state: "approved", line: approvedLine(ep.publishVia) };
  return { state: "ok", line: "올려도 돼요. 장과 캡션을 보고 승인해 주세요" };
}

/** 판단할 편(올리지 않았고 보류도 아님) 순서: 올릴 시각 순, 시각 없는 편은 뒤에서 박람회와 번호 순. */
export function reviewOrder(a: CardNewsEpisode, b: CardNewsEpisode): number {
  const ta = a.plannedAt ? Date.parse(a.plannedAt) : Number.POSITIVE_INFINITY;
  const tb = b.plannedAt ? Date.parse(b.plannedAt) : Number.POSITIVE_INFINITY;
  return ta - tb || a.exhibitionId.localeCompare(b.exhibitionId) || a.no - b.no;
}

/** 이 뷰에 판단 칸으로 올릴 편인가. 올렸거나 보류한 편은 빠진다. */
export function needsReview(ep: CardNewsEpisode): boolean {
  return !isPostedEpisode(ep) && ep.status !== "held";
}
