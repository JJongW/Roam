import { fail, getAdminActor, notFound, ok, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";

type Ctx = { params: Promise<{ commentId: string }> };

/**
 * VOC로 안 간 인스타 댓글을 사람이 다시 골라 VOC로 올린다(PRD 인터뷰 16 "사람이 다시 골라 올릴 수 있음").
 * 빈칸 채우기라 edit 열쇠. 원문은 그대로 옮기고, 옮긴 사람 메일을 남긴다. 이미 올라간 댓글이면 그 줄을 그대로 돌려준다.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { commentId } = await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(commentId)) return notFound("댓글을 찾을 수 없어요");
    const repo = await getRepository();
    const c = await repo.getIgComment(commentId);
    if (c === "not-ready") return fail("CONFLICT", "인스타 댓글 표가 아직 없어요. 0097을 적용해 주세요.");
    if (!c) return notFound("댓글을 찾을 수 없어요");
    if (c.vocFeedbackId) return ok({ feedbackId: c.vocFeedbackId, created: false });
    const by = (await getAdminActor()) ?? "관리자";
    const added = await repo.addVocItem({
      source: "instagram",
      text: c.text,
      sourceRef: c.commentId,
      addedBy: by,
      author: c.fromUsername ? `@${c.fromUsername}` : null,
    });
    if (added === "not-ready") return fail("CONFLICT", "VOC 출처 칸이 아직 없어요. 0097을 적용해 주세요.");
    await repo.linkIgCommentToVoc(c.commentId, added.feedback.id, by);
    return ok({ feedbackId: added.feedback.id, created: added.created });
  });
}
