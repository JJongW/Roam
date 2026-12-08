import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { isMissingTableError } from "@/lib/repositories/errors";
import { moveToDecisionSchema, sourceHref } from "@/lib/admin/decision-inbox";
import { getDecisionInboxStore, MISSING_0096 } from "@/lib/admin/decision-inbox-server";

/**
 * 결정으로 넘기기(0096, 2026-12-08 PRD 인터뷰 17). VOC 의견이나 지표 경고에서 사람이 누른다(빈칸 채우기가 아니라 사람 일이라 edit).
 * 링크는 받지 않고 출처로 만든다. 같은 출처가 이미 열려 있으면 새 줄 없이 그 줄을 돌려준다(state: already).
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, moveToDecisionSchema);
    if (!parsed.ok) return parsed.res;
    const d = parsed.data;
    try {
      const r = await getDecisionInboxStore().move({
        title: d.title,
        body: d.body || null,
        sourceKind: d.sourceKind,
        sourceRef: d.sourceRef ?? null,
        sourceHref: sourceHref(d.sourceKind, d.sourceRef),
        movedBy: await getAdminActor(),
      });
      return ok({ state: r.state, item: r.item });
    } catch (e) {
      if (isMissingTableError(e)) return fail("CONFLICT", `${MISSING_0096}. 0096을 적용해 주세요`);
      throw e;
    }
  });
}
