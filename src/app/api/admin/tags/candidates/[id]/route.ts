import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { tagCandidateResolutionSchema } from "@/lib/schemas";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 태그 후보 처리(0083): 넣기(Roam-design taxonomy에 더하기로 함), 버리기, 기존 태그로 합치기.
 * 처리 전 후보만 바꾼다. 이미 처리됐으면 409와 지금 상태.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, tagCandidateResolutionSchema);
    if (!parsed.ok) return parsed.res;
    const { id } = await params;
    const repo = await getRepository();
    const result = await repo.resolveTagCandidate(id, parsed.data, await getAdminActor());
    if (!result.ok) {
      if (result.reason === "not-found") return notFound("후보를 찾을 수 없어요");
      if (result.reason === "already-resolved") return fail("CONFLICT", "이미 처리한 후보예요");
      return fail(result.code, result.message);
    }
    return ok({ candidate: result.candidate });
  });
}
