import { fail, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { vocStatusSchema } from "@/lib/voc/schema";

type Ctx = { params: Promise<{ id: string }> };

/** VOC 의견 하나의 상태 바꾸기(새 의견, 읽음, 처리함). 관리자만. 원문은 바꾸지 않는다. */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, vocStatusSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const row = await repo.setVocFeedbackStatus(id, parsed.data.status);
    if (row === "not-ready") return fail("CONFLICT", "VOC 표가 아직 없어요. 0091을 적용해 주세요.");
    if (!row) return notFound("의견을 찾을 수 없어요");
    return ok({ feedback: row });
  });
}
