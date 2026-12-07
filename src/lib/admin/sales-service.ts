// 영업 건 쓰기(0087): 넣기, 단계 옮기기, 상태, 표시 문구 확인, 받은 돈. 화면(관리자 API)과 되돌리기가 이 함수들을 지난다.
// 쓸 때마다 change_log에 한 줄 남긴다(entity sales_deal, sales_deal_payment). 규칙은 lib/admin/sales.ts(순수).
// 표가 없으면(0087 적용 전) 저장소가 MissingTableError를 던지고, 화면과 API가 "적용 전"으로 바꿔 보여 준다.
import type { Repository } from "@/lib/repositories/types";
import { isMissingTableError } from "@/lib/repositories/errors";
import type { SalesDeal, SalesDealInput, SalesDealPayment, SalesDealPaymentInput, SalesDealStage, SalesDealStatus } from "@/lib/types";
import { PAYMENT_KIND_LABEL, planDisclosure, planMove, planStatus, type Plan } from "./sales";

export const SOURCE = "admin";

export type DealAction =
  | { type: "move"; to: SalesDealStage }
  | { type: "status"; status: SalesDealStatus; lostReason?: string | null }
  | { type: "disclosure"; checked: boolean };

export type WriteResult<T> = { ok: true; value: T } | { ok: false; status: 404 | 409 | 503; reason: string };

export const MISSING_0087 = "영업 건 표(0087)가 아직 운영에 없어서 저장하지 못했어요. 0087을 적용한 뒤에 넣어 주세요";

async function guard<T>(fn: () => Promise<WriteResult<T>>): Promise<WriteResult<T>> {
  try {
    return await fn();
  } catch (e) {
    if (isMissingTableError(e)) return { ok: false, status: 503, reason: MISSING_0087 };
    throw e;
  }
}

export function createDeal(repo: Repository, input: SalesDealInput, actor: string | null): Promise<WriteResult<SalesDeal>> {
  return guard(async () => {
    const deal = await repo.createSalesDeal(input, actor);
    await repo.recordChange({
      entity: "sales_deal",
      entityId: deal.id,
      scopeId: deal.exhibitionId,
      source: SOURCE,
      actor,
      reason: `영업 건 만들기: ${deal.counterpart}`,
      fieldDiffs: { created: { before: null, after: { counterpart: deal.counterpart, product: deal.product, tier: deal.tier } } },
    });
    return { ok: true, value: deal };
  });
}

export function actOnDeal(
  repo: Repository,
  id: string,
  action: DealAction,
  actor: string | null,
  nowIso: string,
): Promise<WriteResult<SalesDeal>> {
  return guard(async () => {
    const deal = await repo.getSalesDeal(id);
    if (!deal) return { ok: false, status: 404, reason: "영업 건을 찾을 수 없어요" };
    const plan: Plan =
      action.type === "move"
        ? planMove(deal, action.to, nowIso)
        : action.type === "status"
          ? planStatus(deal, action.status, action.lostReason ?? null)
          : planDisclosure(deal, action.checked, nowIso);
    return applyPlan(repo, deal, plan, actor);
  });
}

/** 계획을 읽은 줄일 때만 쓰고(compare-and-set) 이력 한 줄을 남긴다. 그 사이 누가 고쳤으면 409. */
export async function applyPlan(
  repo: Repository,
  deal: SalesDeal,
  plan: Plan,
  actor: string | null,
  reasonPrefix = "",
): Promise<WriteResult<SalesDeal>> {
  if (!plan.ok) return { ok: false, status: 409, reason: plan.reason };
  const next = await repo.updateSalesDeal(deal.id, plan.patch, { actor, expectUpdatedAt: deal.updatedAt });
  if (!next) return { ok: false, status: 409, reason: "그 사이에 이 건이 바뀌었어요. 새로 고친 뒤 다시 해 주세요" };
  await repo.recordChange({
    entity: "sales_deal",
    entityId: deal.id,
    scopeId: deal.exhibitionId,
    source: SOURCE,
    actor,
    reason: `${reasonPrefix}${plan.reason}`,
    fieldDiffs: plan.diffs,
  });
  return { ok: true, value: next };
}

export function addPayment(repo: Repository, input: SalesDealPaymentInput, actor: string | null): Promise<WriteResult<SalesDealPayment>> {
  return guard(async () => {
    const deal = await repo.getSalesDeal(input.dealId);
    if (!deal) return { ok: false, status: 404, reason: "영업 건을 찾을 수 없어요" };
    const p = await repo.addSalesDealPayment(input, actor);
    await repo.recordChange({
      entity: "sales_deal_payment",
      entityId: p.id,
      scopeId: deal.id,
      source: SOURCE,
      actor,
      reason: `받은 돈 넣기: ${deal.counterpart} ${PAYMENT_KIND_LABEL[p.kind]}`,
      fieldDiffs: {
        payment: {
          before: null,
          after: { dealId: p.dealId, kind: p.kind, amountKrw: p.amountKrw, receivedOn: p.receivedOn, withholdingReceiptOn: p.withholdingReceiptOn },
        },
      },
    });
    return { ok: true, value: p };
  });
}

// ─── 화면 읽기 ──────────────────────────────────────────────────────────

export type SalesLoad =
  | { state: "ok"; deals: SalesDeal[]; payments: SalesDealPayment[] }
  | { state: "missing" }
  | { state: "error"; message: string };

/**
 * 수익 화면과 브랜드 파트너 상세가 읽는 영업 건. 표가 없으면 missing(기록 없음 + 0087 적용 안내), 그 밖의 실패는 error.
 * 어떤 실패도 던지지 않는다 — 이 칸 하나 때문에 화면 전체가 500이 되면 안 된다.
 */
export async function loadSales(repo: Repository, opts?: { exhibitorId?: string; withPayments?: boolean }): Promise<SalesLoad> {
  try {
    const deals = await repo.listSalesDeals(opts?.exhibitorId ? { exhibitorId: opts.exhibitorId } : undefined);
    const payments = opts?.withPayments === false ? [] : await repo.listSalesDealPayments();
    return { state: "ok", deals, payments };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error("[admin/sales] 영업 건 읽기 실패", e);
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}
