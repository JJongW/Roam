import { z } from "zod";
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { tokkiTaskAction } from "@/lib/tokki/button";
import { todayISO } from "@/lib/exhibition/current";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ action: z.enum(["done", "tomorrow", "undo"]) }).strict();

/**
 * 소통 화면 할 일 칸의 [다 했어요] [하루 미루기] [되돌리기](2026-12-07 PRD 인터뷰 12, 시안 A).
 * 슬랙 #일정 버튼과 같은 함수(tokkiTaskAction)를 부른다. 슬랙에 이미 올라간 메시지는 바꾸지 않는다(어드민 할 일 고치기와 같다).
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const task = await repo.getOpsTask(id);
    if (!task) return notFound("할 일을 찾을 수 없어요");
    if (task.status === "proposed") return fail("CONFLICT", "확정 전 제안이에요. 할 일에서 박람회 할 일 틀을 확정해 주세요");
    const actor = (await getAdminActor()) ?? "admin";
    const r = await tokkiTaskAction(repo, task, parsed.data.action, actor, todayISO());
    if (!r.ok) return r.reason === "gone" ? notFound("할 일을 찾을 수 없어요") : fail("CONFLICT", "이미 다 한 할 일이에요");
    return ok({ task: r.task });
  });
}
