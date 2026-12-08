import { ok, parseQuery, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { taxonomySearchQuerySchema } from "@/lib/schemas";
import { collectTagPaths } from "@/lib/tags/review";

/** 태그 데이터베이스 찾기(0083): 대표 이름, 영어 이름, 동의어. 검토 화면의 검색 칸 하나가 부른다. */
export async function GET(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const parsed = parseQuery(req, taxonomySearchQuerySchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const found = await repo.searchTaxonomyTags(parsed.data);
    const paths = await collectTagPaths(found, (ids) => repo.getTaxonomyTags(ids));
    return ok({ tags: found.map((t) => ({ ...t, path: paths[t.id] ?? [] })) });
  });
}
