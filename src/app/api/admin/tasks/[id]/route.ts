import { fail, getAdminActor, noContent, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { opsTaskPatchSchema } from "@/lib/tokki/schema";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 할 일 고치기(어드민). 슬랙에 이미 올라간 메시지는 바꾸지 않는다 — 다음 시각별 알림부터 고친 값이 실린다.
 * 추천안 스레드 번호(slack_no)는 그대로라 스레드 답장으로도 계속 고칠 수 있다.
 */
export async function PATCH(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, opsTaskPatchSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    // 제안 줄(0081)은 확정으로만 할 일이 된다. 마감 바꾸기는 /api/admin/tasks/plans로.
    if ((await repo.getOpsTask(id))?.status === "proposed") {
      return fail("CONFLICT", "확정 전 제안이에요. 박람회 할 일 틀에서 고치거나 확정해 주세요");
    }
    const patch = { ...parsed.data, ...(parsed.data.assignee !== undefined ? { assignee: parsed.data.assignee || null } : {}) };
    const task = await repo.updateOpsTask(id, patch, await getAdminActor());
    if (!task) return notFound("할 일을 찾을 수 없어요");
    return ok({ task });
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("destructive");
    if (denied) return denied;
    const { id } = await params;
    const repo = await getRepository();
    if (!(await repo.deleteOpsTask(id))) return notFound("할 일을 찾을 수 없어요");
    return noContent();
  });
}
