import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { isMissingTableError } from "@/lib/repositories/errors";
import { documentedSchema } from "@/lib/admin/decision-inbox";
import { getDecisionInboxStore, MISSING_0096 } from "@/lib/admin/decision-inbox-server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * "문서로 옮김" 표시(0096). 헤더가 정한 것을 Roam-design docs/decisions 문서로 옮긴 뒤 남긴다. 문서를 쓰지는 않는다.
 * 정함만 표시할 수 있고, 잘못 눌렀으면 documented=false로 지운다. 표시 한 칸이라 edit.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, documentedSchema);
    if (!parsed.ok) return parsed.res;
    try {
      const r = await getDecisionInboxStore().markDocumented(id, {
        documented: parsed.data.documented,
        docPath: parsed.data.docPath || null,
        by: await getAdminActor(),
      });
      if (r.state === "not-found") return notFound("넘어온 결정을 찾을 수 없어요");
      if (r.state === "not-decided") return fail("CONFLICT", "정한 것만 문서로 옮김 표시를 할 수 있어요");
      return ok({ item: r.item });
    } catch (e) {
      if (isMissingTableError(e)) return fail("CONFLICT", `${MISSING_0096}. 0096을 적용해 주세요`);
      throw e;
    }
  });
}
