import { ok, parseQuery, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { tagReviewQueueQuerySchema } from "@/lib/schemas";

/** 박람회 하나의 태그 검토 큐(0083). 안 본 곳, 확신 낮은 태그와 후보가 있는 곳이 먼저다. */
export async function GET(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const parsed = parseQuery(req, tagReviewQueueQuerySchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const queue = await repo.listTagReviewQueue(parsed.data.exhibitionId);
    return ok({ queue });
  });
}
