import { isApproverActor } from "@/lib/admin/access-server";
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { isMissingTableError } from "@/lib/repositories/errors";
import { answerDecisionSchema } from "@/lib/admin/decision-inbox";
import { getDecisionInboxStore, MISSING_0096 } from "@/lib/admin/decision-inbox-server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 결정 닫기(0096, 2026-12-08 PRD 인터뷰 17). Ted가 답을 적으면 "정함", "안 함"으로 답해도 닫힌다.
 * 결정이라 승인자 확인을 지난 사람만(게시 승인과 같은 isApproverActor). 열린 줄만 닫고, 이미 닫혔으면 409.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("approve");
    if (denied) return denied;
    const actor = await getAdminActor();
    if (!actor) return fail("FORBIDDEN", "누가 답하는지 알 수 없어요. 관리자 계정으로 다시 들어와 주세요");
    if (!(await isApproverActor(actor))) return fail("FORBIDDEN", "결정은 승인자만 닫을 수 있어요");
    const { id } = await params;
    const parsed = await parseBody(req, answerDecisionSchema);
    if (!parsed.ok) return parsed.res;
    try {
      const r = await getDecisionInboxStore().close(id, {
        status: parsed.data.result,
        answer: parsed.data.answer || null,
        by: actor,
      });
      if (r.state === "not-found") return notFound("넘어온 결정을 찾을 수 없어요");
      if (r.state === "not-open") return fail("CONFLICT", "이미 닫힌 결정이에요. 화면을 새로 열어 주세요");
      return ok({ item: r.item });
    } catch (e) {
      if (isMissingTableError(e)) return fail("CONFLICT", `${MISSING_0096}. 0096을 적용해 주세요`);
      throw e;
    }
  });
}
