import { fail, getAdminActor, notFound, ok, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";

type Ctx = { params: Promise<{ id: string }> };

/**
 * VOC에서 빼기(PRD 인터뷰 16: AI가 잘못 옮긴 건 사람이 VOC에서 뺀다). 지우지 않고 뺀 사람과 때를 남긴다(받은함에 안 보임).
 * 빈칸 채우기를 되돌리는 일이라 edit 열쇠. 앱 안 의견은 방문객이 직접 보낸 것이라 빼지 않는다.
 * 인스타 댓글과 메일을 빼면 잇기를 풀어 원래 표의 90일 지우기 대상이 된다. 뺀 VOC 줄도 뺀 지 90일 뒤 정리 크론이 지운다.
 * 그 전에 다시 올리면 같은 줄이 되살아난다.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const repo = await getRepository();
    const cur = await repo.getVocFeedback(id);
    if (cur === "not-ready") return fail("CONFLICT", "VOC 표가 아직 없어요. 0098을 적용해 주세요.");
    if (!cur) return notFound("의견을 찾을 수 없어요");
    if (cur.source === "app") return fail("CONFLICT", "앱 안 의견은 빼지 않아요. 처리함으로 바꿔 주세요.");
    const by = (await getAdminActor()) ?? "관리자";
    const row = await repo.removeVocItem(id, by);
    if (row === "not-ready") return fail("CONFLICT", "VOC 빼기 칸이 아직 없어요. 0098을 적용해 주세요.");
    if (!row) return notFound("의견을 찾을 수 없어요");
    if (row.source === "instagram" && row.sourceRef) await repo.unlinkIgComment(row.sourceRef);
    if (row.source === "mail" && row.sourceRef) await repo.unlinkVocMail(row.sourceRef);
    return ok({ feedback: row });
  });
}
