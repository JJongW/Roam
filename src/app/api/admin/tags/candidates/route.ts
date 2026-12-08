import { ok, parseQuery, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { tagCandidateListQuerySchema } from "@/lib/schemas";

/** 태그 후보 목록(0083). 기본은 처리 전(pending)만, 오래된 순. */
export async function GET(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const parsed = parseQuery(req, tagCandidateListQuerySchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const candidates = await repo.listTagCandidates(parsed.data);
    return ok({ candidates });
  });
}
