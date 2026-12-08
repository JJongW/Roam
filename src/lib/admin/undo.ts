// 변경 이력 한 줄 되돌리기(2026-12-08 PRD 인터뷰 13). 영업 건 단계 옮김, 받은 돈 넣기, 역할 표 바꾸기를 그 줄에서 되돌린다.
// 아티클 결정 되돌리기(lib/articles/decision.ts)와 같은 방식이다: 지금 값이 그 줄의 "후"일 때만 "전"으로 돌리고,
// 되돌린 것도 change_log에 한 줄 남긴다(그 줄을 다시 되돌릴 수 있다). 그 뒤에 또 바뀌었으면 409.
import type { Repository } from "@/lib/repositories/types";
import { isMissingTableError } from "@/lib/repositories/errors";
import type { ChangeRecord } from "@/lib/types";
import { planDealUndo } from "./sales";
import { applyPlan, MISSING_0087, SOURCE } from "./sales-service";
import { changeRole, loadRoleTables, MISSING_0089 } from "./roles-service";
import { personState, undoState } from "./roles";
import { APPROVAL_PAUSED_NOTICE, TABLE_UNREADABLE, mayPassApproverCheck, passesApproverCheck } from "@/lib/admin/approver";

/** 되돌리기 버튼을 보여 줄 이력 줄. */
export const UNDOABLE_ENTITIES = new Set(["sales_deal", "sales_deal_payment", "admin_role"]);

export function canUndo(c: Pick<ChangeRecord, "entity" | "fieldDiffs">): boolean {
  if (!UNDOABLE_ENTITIES.has(c.entity)) return false;
  if (c.entity === "sales_deal_payment") return c.fieldDiffs.payment?.before === null;
  return !("created" in c.fieldDiffs);
}

export type UndoResult = { ok: true } | { ok: false; status: 403 | 404 | 409 | 503; reason: string };

export async function undoChange(
  repo: Repository,
  changeId: string,
  ctx: { actor: string | null; allowlist: string[]; env: Record<string, string | undefined> },
): Promise<UndoResult> {
  const [c] = await repo.listChanges({ id: changeId, limit: 1 });
  if (!c) return { ok: false, status: 404, reason: "변경 이력 줄을 찾을 수 없어요" };
  if (!canUndo(c)) return { ok: false, status: 409, reason: "이 줄은 되돌릴 수 없어요" };
  const prefix = `되돌리기(${c.id}): `;

  if (c.entity === "admin_role") {
    // 승인자가 아니면 표를 읽기 전에 403(바꾸기와 같은 기준).
    // 표를 읽은 뒤 실효 역할까지 보는 건 changeRole이 한다.
    if (!ctx.actor || !mayPassApproverCheck(ctx.actor, ctx.allowlist, ctx.env)) return { ok: false, status: 403, reason: "권한은 승인자만 바꿀 수 있어요(슬랙 승인자가 설정돼 있으면 슬랙 승인자와 이어진 관리자만)" };
    const load = await loadRoleTables(repo);
    if (load.state === "missing") return { ok: false, status: 503, reason: MISSING_0089 };
    if (load.state === "error") {
      // 슬랙 0명 + 표 못 읽음이면 승인 멈춤(changeRole과 같은 403).
      if (!passesApproverCheck(ctx.actor, ctx.allowlist, ctx.env, TABLE_UNREADABLE)) return { ok: false, status: 403, reason: APPROVAL_PAUSED_NOTICE };
      throw new Error(load.message);
    }
    const next = undoState(personState(c.entityId, load.tables), c.fieldDiffs);
    const r = await changeRole(repo, {
      actor: ctx.actor,
      email: c.entityId,
      next: next ?? undefined,
      reasonPrefix: prefix,
      allowlist: ctx.allowlist,
      env: ctx.env,
    });
    if (!r.ok) return r.status === 409 && !next ? { ok: false, status: 409, reason: STALE } : r;
    return { ok: true };
  }

  try {
    if (c.entity === "sales_deal") {
      const deal = await repo.getSalesDeal(c.entityId);
      if (!deal) return { ok: false, status: 404, reason: "영업 건을 찾을 수 없어요" };
      const r = await applyPlan(repo, deal, planDealUndo(deal, c.fieldDiffs), ctx.actor, prefix);
      return r.ok ? { ok: true } : r;
    }
    // sales_deal_payment: 넣기를 되돌리면 그 줄을 지운다.
    const d = c.fieldDiffs.payment;
    if (!d || d.before !== null) return { ok: false, status: 409, reason: "이 줄은 되돌릴 수 없어요" };
    const gone = await repo.deleteSalesDealPayment(c.entityId);
    if (!gone) return { ok: false, status: 409, reason: "이미 지운 줄이에요" };
    await repo.recordChange({
      entity: "sales_deal_payment",
      entityId: c.entityId,
      scopeId: c.scopeId ?? null,
      source: SOURCE,
      actor: ctx.actor,
      reason: `${prefix}받은 돈 지움`,
      fieldDiffs: { payment: { before: d.after, after: null } },
    });
    return { ok: true };
  } catch (e) {
    if (isMissingTableError(e)) return { ok: false, status: 503, reason: MISSING_0087 };
    throw e;
  }
}

const STALE = "그 뒤에 또 바뀌어서 이 줄은 되돌릴 수 없어요. 맨 위 줄부터 되돌려 주세요";
