import { z } from "zod";
import { getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { actOnDeal } from "@/lib/admin/sales-service";
import { writeFail } from "@/lib/admin/write-fail";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("move"), to: z.enum(["contact", "first-talk", "one-pager", "terms", "quote", "production", "report"]) }).strict(),
  z
    .object({ type: z.literal("status"), status: z.enum(["open", "won", "lost", "paused"]), lostReason: z.string().max(1000).nullable().optional() })
    .strict(),
  z.object({ type: z.literal("disclosure"), checked: z.boolean() }).strict(),
]);

/** 영업 건 하나 바꾸기: 단계 옮기기, 상태(멈춤, 놓침, 다시 열기), 표시 문구 확인. 바꿀 때마다 변경 이력에 한 줄. */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const { id } = await params;
    const r = await actOnDeal(await getRepository(), id, parsed.data, await getAdminActor(), new Date().toISOString());
    return r.ok ? ok({ deal: r.value }) : writeFail(r.status, r.reason);
  });
}
