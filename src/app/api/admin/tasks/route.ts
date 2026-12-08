import { created, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { opsTaskCreateSchema } from "@/lib/tokki/schema";

/** 할 일 직접 더하기(어드민). 박람회와 관계없는 할 일도 된다. 달력토끼 알림에 다음 회차부터 실린다. */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, opsTaskCreateSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const [task] = await repo.createOpsTasks([
      {
        title: parsed.data.title,
        dueOn: parsed.data.dueOn,
        exhibitionId: parsed.data.exhibitionId ?? null,
        assignee: parsed.data.assignee || null,
        source: "manual",
      },
    ]);
    return created({ task });
  });
}
