// 브랜드 태그와 사진 태그 판단 라우트가 같이 쓰는 몸통.
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import type { TagVerdictResult } from "@/lib/repositories/types";
import { tagVerdictSchema } from "@/lib/schemas";
import type { TagVerdictInput } from "@/lib/types";

export function handleTagVerdict<T>(
  req: Request,
  params: Promise<{ id: string }>,
  run: (repo: Awaited<ReturnType<typeof getRepository>>, id: string, input: TagVerdictInput, actor: string | null) => Promise<TagVerdictResult<T>>,
) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, tagVerdictSchema);
    if (!parsed.ok) return parsed.res;
    const { id } = await params;
    const repo = await getRepository();
    // 누가 판단했는지는 로그인한 관리자(어드민 쿠키 이메일). Ted와 동업자가 둘 다 검토한다.
    const result = await run(repo, id, parsed.data, await getAdminActor());
    if (!result.ok) {
      if (result.reason === "not-found") return notFound("태그를 찾을 수 없어요");
      return fail(result.code, result.message);
    }
    return ok({ tag: result.tag });
  });
}
