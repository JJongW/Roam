import { z } from "zod";
import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { isMissingTableError } from "@/lib/repositories/errors";
import { devProgressAccess } from "@/lib/admin/dev-progress-load";

const schema = z.object({
  itemKey: z.string().regex(/^[0-9a-f]{16}$/),
  label: z.string().max(500).nullable(),
  deferred: z.boolean(),
});

/**
 * 개발 진행 PRD 항목 "미룸"(2026-12-08 PRD 인터뷰 15). 누르면 회색, 다시 누르면 빨간 줄로 돌아온다.
 * 보는 사람과 같은 문(승인자 역할)만 바꾼다. 표가 없으면(0093 적용 전) 409.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    // #294(역할 표로 화면 막기) 머지 뒤: requireAdmin("edit")로 열쇠를 단다. 승인자 확인은 아래 devProgressAccess가 한다.
    const denied = await requireAdmin();
    if (denied) return denied;
    const repo = await getRepository();
    const actor = await getAdminActor();
    const access = await devProgressAccess(repo, actor);
    if (!access.ok) return fail("FORBIDDEN", access.reason);
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    try {
      await repo.setDevItemDeferral(parsed.data.itemKey, parsed.data.deferred, { label: parsed.data.label, actor });
    } catch (e) {
      if (isMissingTableError(e)) return fail("CONFLICT", "미룸 표가 아직 없어요. 0093를 적용해 주세요.");
      throw e;
    }
    return ok({ itemKey: parsed.data.itemKey, deferred: parsed.data.deferred });
  });
}
