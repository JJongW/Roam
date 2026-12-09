import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { kstToday } from "@/lib/tokki/dates";
import { addPlanStep, applyTemplate, confirmPlan, setDue, setPicked, type PlanResult } from "@/lib/tokki/plan";
import { opsPlanActionSchema } from "@/lib/tokki/schema";

type Ctx = { params: Promise<{ exhibitionId: string }> };

/**
 * 박람회 하나의 할 일 제안 고치기(어드민, 0081). 슬랙 추천안의 틀 고르기, 넣기/빼기, 마감, 고른 것 확정과 같은 함수를 지난다.
 * 제안이 없는 박람회에 template을 보내면 그 틀로 제안을 만든다(달력토끼가 다음 회차에 슬랙에 올린다).
 * 서버엔 봇 토큰이 없어 슬랙 메시지는 여기서 바꾸지 않는다. 맥 워커가 다음 회차(5분 안)에 다시 그린다.
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { exhibitionId } = await params;
    const parsed = await parseBody(req, opsPlanActionSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const { data: fairs } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });
    const fair = fairs.find((f) => f.id === exhibitionId);
    if (!fair) return notFound("박람회를 찾을 수 없어요");
    const a = parsed.data;
    let r: PlanResult;
    if (a.action === "template") r = await applyTemplate(repo, fair, a.templateId, kstToday(Date.now()));
    else if (a.action === "pick") r = await setPicked(repo, fair.id, a.taskId, a.picked);
    else if (a.action === "due") r = await setDue(repo, fair.id, a.taskId, a.dueOn);
    else if (a.action === "add") r = await addPlanStep(repo, fair.id, { title: a.title, dueOn: a.dueOn, source: "manual" });
    else r = await confirmPlan(repo, fair.id, await getAdminActor());
    if (!r.ok) return fail(r.reason === "no-task" || r.reason === "no-plan" ? "NOT_FOUND" : "CONFLICT", r.message);
    return ok({ plan: r.plan });
  });
}
