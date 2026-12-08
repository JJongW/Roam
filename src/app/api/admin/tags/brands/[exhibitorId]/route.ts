import { z } from "zod";
import { notFound, ok, parseQuery, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { loadBrandMaterial } from "@/lib/tags/brand-context";

type Ctx = { params: Promise<{ exhibitorId: string }> };

const querySchema = z.object({ exhibitionId: z.string().trim().min(1).max(200).optional() });

/**
 * 브랜드 하나의 태그 검토 재료(0083): 태그와 근거, 후보, 그 박람회 부스 번호,
 * 허락된 사진과 공식 소개 원문(lib/tags/brand-context.ts).
 */
export async function GET(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const parsed = parseQuery(req, querySchema);
    if (!parsed.ok) return parsed.res;
    const { exhibitorId } = await params;
    const repo = await getRepository();
    const detail = await repo.getBrandTagDetail(exhibitorId, parsed.data.exhibitionId);
    if (!detail) return notFound("브랜드를 찾을 수 없어요");
    const material = await loadBrandMaterial(repo, exhibitorId, detail.participation);
    return ok({ detail, material });
  });
}
