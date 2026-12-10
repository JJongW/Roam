import { z } from "zod";
import { getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { saveVisitorInfo } from "@/lib/admin/visitor-info";
import { writeFail } from "@/lib/admin/write-fail";
import { visitorInfoSchema } from "@/lib/exhibition/visitor-info";

/** null = 비우기(로미는 모른다고 답한다). */
const schema = z.object({ visitorInfo: visitorInfoSchema.nullable() }).strict();

type Ctx = { params: Promise<{ id: string }> };

/**
 * 관람 안내(운영 시간, 입장료) 저장(0102, 2026-12-10 Ted). 행사 정보 고치기와 같은 열쇠(edit).
 * 바뀌면 change_log(entity exhibition)에 한 줄. 0102 적용 전이면 503.
 */
export async function PUT(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const { id } = await params;
    const r = await saveVisitorInfo(await getRepository(), {
      id,
      info: parsed.data.visitorInfo,
      actor: await getAdminActor(),
      source: "admin",
    });
    return r.ok ? ok({ visitorInfo: r.visitorInfo, changed: r.changed }) : writeFail(r.status, r.reason);
  });
}
