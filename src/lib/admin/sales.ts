// 관리자 > 수익과 B2B > 영업 건(0087, 2026-12-08 PRD 인터뷰 13, 영업 시안 A + B의 버튼). 순수 규칙.
//
// - 단계 옮김은 보드 버튼으로 한 칸씩. 옮길 때마다 change_log(entity sales_deal)에 전과 후를 남기고, 그 줄에서 되돌린다.
// - 표시 문구 확인(disclosure_checked_at)이 비면 6 제작 게재로 못 넘어간다(§5-4, §7-3, 확정 전 유료 게재 금지 §6).
//   같은 이유로 6, 7단계에 있는 건은 표시 문구 확인을 지울 수 없다(되돌리기도 같다).
// - 단계 기한은 stage_entered_at에서 센다. 메모를 고쳐도 흔들리지 않게(0087 주석).
import { SALES_STAGES } from "@/lib/admin/revenue";
import type { FieldDiffs } from "@/lib/audit/diff";
import type {
  SalesDeal,
  SalesDealKind,
  SalesDealPatch,
  SalesDealProduct,
  SalesDealStage,
  SalesDealStatus,
  SalesDealTier,
  SalesPaymentKind,
} from "@/lib/types";

/** "로"와 "으로": 받침이 있으면(ㄹ 받침 빼고) "으로". 한글이 아니면 "로". */
export function ro(word: string): string {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  if (c < 0 || c > 11171) return `${word}로`;
  const fin = c % 28;
  return fin === 0 || fin === 8 ? `${word}로` : `${word}으로`;
}

export const STAGE_KEYS = SALES_STAGES.map((s) => s.key) as readonly SalesDealStage[];
export const stageIndex = (k: SalesDealStage) => STAGE_KEYS.indexOf(k);
export const stageLabel = (k: SalesDealStage) => {
  const s = SALES_STAGES.find((x) => x.key === k);
  return s ? `${s.no} ${s.label}` : k;
};
/** 표시 문구 확인이 있어야 들어가는 단계(6 제작 게재, 7 결과 리포트). */
export const DISCLOSURE_FROM: SalesDealStage = "production";
const needsDisclosure = (k: SalesDealStage) => stageIndex(k) >= stageIndex(DISCLOSURE_FROM);

export const PRODUCT_LABEL: Record<SalesDealProduct, string> = {
  "brand-article": "브랜드 소개 1편(아티클)",
  "sns-extension": "같은 편의 SNS 확장",
  "fair-package": "행사 단위 패키지",
  "organizer-guide": "주최사 공식 가이드",
};
export const PRODUCT_KEYS = Object.keys(PRODUCT_LABEL) as SalesDealProduct[];
export const TIER_LABEL: Record<SalesDealTier, string> = { pilot: "파일럿(0원, 바터)", paid: "유료" };
export const KIND_LABEL: Record<SalesDealKind, string> = { brand: "브랜드", organizer: "주최사" };
export const STATUS_LABEL: Record<SalesDealStatus, string> = { open: "진행 중", won: "끝남", lost: "놓침", paused: "멈춤" };
export const PAYMENT_KIND_LABEL: Record<SalesPaymentKind, string> = { advance: "선금", balance: "잔금", other: "기타" };

/** 매뉴얼 §4-3 기한 칸을 날수로 옮긴 것. 날수로 못 옮기는 칸(통화 1회, 선금 뒤)은 세지 않는다. */
const STAGE_DUE_DAYS: Partial<Record<SalesDealStage, number>> = { "first-talk": 3, "one-pager": 2, quote: 1, report: 7 };

/** 다음 할 날. 사람이 적은 날이 먼저, 없으면 단계에 들어온 날 + 단계 기한. 셀 수 없으면 null. */
export function dueOn(d: Pick<SalesDeal, "nextDueOn" | "stage" | "stageEnteredAt">): string | null {
  if (d.nextDueOn) return d.nextDueOn;
  const days = STAGE_DUE_DAYS[d.stage];
  if (days == null || !d.stageEnteredAt) return null;
  const t = Date.parse(d.stageEnteredAt);
  if (Number.isNaN(t)) return null;
  // 한국 날짜로 센다.
  return new Date(t + 9 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
}

export type Plan = { ok: true; patch: SalesDealPatch; diffs: FieldDiffs; reason: string } | { ok: false; reason: string };

/** 단계 하나 옮기기. 진행 중인 건만, 같은 단계로는 안 옮긴다. 6단계부터는 표시 문구 확인이 있어야 한다. */
export function planMove(deal: SalesDeal, to: SalesDealStage, nowIso: string): Plan {
  if (stageIndex(to) < 0) return { ok: false, reason: "없는 단계예요" };
  if (deal.status !== "open") return { ok: false, reason: `${STATUS_LABEL[deal.status]} 건은 다시 연 뒤에 옮겨요` };
  if (deal.stage === to) return { ok: false, reason: "이미 그 단계에 있어요" };
  if (needsDisclosure(to) && !deal.disclosureCheckedAt)
    return { ok: false, reason: "표시 문구 확인이 없어서 6 제작 게재로 못 넘어가요. 상세에서 표시 문구를 확인해 주세요" };
  return {
    ok: true,
    patch: { stage: to, stageEnteredAt: nowIso },
    diffs: { stage: { before: deal.stage, after: to }, stageEnteredAt: { before: deal.stageEnteredAt, after: nowIso } },
    reason: `${stageLabel(deal.stage)}에서 ${ro(stageLabel(to))}`,
  };
}

/** 상태 바꾸기(멈춤, 놓침, 다시 열기). 놓침은 이유가 있어야 한다. 다시 열면 놓친 이유는 남겨 둔다(다음 제안 때 볼 것). */
export function planStatus(deal: SalesDeal, status: SalesDealStatus, lostReason: string | null): Plan {
  if (deal.status === status) return { ok: false, reason: `이미 ${STATUS_LABEL[status]}이에요` };
  const why = lostReason?.trim() ? lostReason.trim().slice(0, 1000) : null;
  if (status === "lost" && !why) return { ok: false, reason: "놓친 이유를 적어 주세요" };
  const patch: SalesDealPatch = { status };
  const diffs: FieldDiffs = { status: { before: deal.status, after: status } };
  if (status === "lost" && why !== deal.lostReason) {
    patch.lostReason = why;
    diffs.lostReason = { before: deal.lostReason, after: why };
  }
  return { ok: true, patch, diffs, reason: `${STATUS_LABEL[deal.status]}에서 ${ro(STATUS_LABEL[status])}` };
}

/** 표시 문구 확인을 남기거나 지운다. 6, 7단계에 있으면 지울 수 없다. */
export function planDisclosure(deal: SalesDeal, checked: boolean, nowIso: string): Plan {
  if (checked && deal.disclosureCheckedAt) return { ok: false, reason: "이미 표시 문구를 확인했어요" };
  if (!checked && !deal.disclosureCheckedAt) return { ok: false, reason: "표시 문구 확인 기록이 없어요" };
  if (!checked && needsDisclosure(deal.stage))
    return { ok: false, reason: "6 제작 게재부터는 표시 문구 확인을 지울 수 없어요. 단계를 먼저 되돌려 주세요" };
  const after = checked ? nowIso : null;
  return {
    ok: true,
    patch: { disclosureCheckedAt: after },
    diffs: { disclosureCheckedAt: { before: deal.disclosureCheckedAt, after } },
    reason: checked ? "표시 문구 확인" : "표시 문구 확인 지움",
  };
}

/** 되돌릴 수 있는 칸. "created"(만든 기록)는 되돌리지 않는다. */
const UNDOABLE: (keyof SalesDealPatch)[] = ["stage", "stageEnteredAt", "status", "lostReason", "disclosureCheckedAt"];

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/**
 * 변경 이력 한 줄 되돌리기 계획. 그 줄 뒤로 같은 칸이 또 바뀌었으면(지금 값 ≠ 그 줄의 후) 되돌리지 않는다.
 * 되돌린 결과도 같은 규칙(6단계부터 표시 문구 확인)을 지켜야 한다.
 */
export function planDealUndo(deal: SalesDeal, diffs: FieldDiffs): Plan {
  const keys = Object.keys(diffs);
  if (keys.length === 0 || keys.some((k) => !UNDOABLE.includes(k as keyof SalesDealPatch)))
    return { ok: false, reason: "이 줄은 되돌릴 수 없어요(만든 기록이에요)" };
  const patch: SalesDealPatch = {};
  const back: FieldDiffs = {};
  for (const k of keys as (keyof SalesDealPatch)[]) {
    const cur = deal[k as keyof SalesDeal];
    if (!same(cur, diffs[k].after)) return { ok: false, reason: "그 뒤에 또 바뀌어서 이 줄은 되돌릴 수 없어요. 맨 위 줄부터 되돌려 주세요" };
    (patch as Record<string, unknown>)[k] = diffs[k].before ?? null;
    back[k] = { before: cur ?? null, after: diffs[k].before ?? null };
  }
  const next = { ...deal, ...patch } as SalesDeal;
  if (needsDisclosure(next.stage) && !next.disclosureCheckedAt)
    return { ok: false, reason: "되돌리면 표시 문구 확인 없이 6단계에 남아요. 단계를 먼저 되돌려 주세요" };
  return { ok: true, patch, diffs: back, reason: "되돌리기" };
}

/** 영업 건 하나가 보드에서 쓰는 한 줄 요약. */
export function dealSubline(d: SalesDeal): string {
  return [PRODUCT_LABEL[d.product], TIER_LABEL[d.tier]].join(", ");
}

/** 원 단위 금액. */
export const krw = (n: number) => `${n.toLocaleString("ko-KR")}원`;
