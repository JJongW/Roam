import { z } from "zod";
import { isApproverActor } from "@/lib/admin/access-server";
import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { setExhibitionPublished } from "@/lib/admin/exhibition-publish";
import { writeFail } from "@/lib/admin/write-fail";
import { expirePublicPages } from "@/lib/exhibition/public-pages";

const schema = z.object({ published: z.boolean() }).strict();

type Ctx = { params: Promise<{ id: string }> };

/**
 * 행사를 서비스에 올리거나 내린다(0101, 2026-12-09 Ted). 올릴지 말지는 Ted의 결정이라 승인과 같은 열쇠(approve)이고,
 * 승인자 확인(isApproverActor, src/lib/admin/approver.ts)을 한 번 더 거친다. 바뀌면 change_log에 한 줄 남는다.
 * 0101 적용 전이면 503(화면은 "0101 적용 전"을 보여 주고 버튼을 막는다).
 */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("approve");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const actor = await getAdminActor();
    if (!actor) return fail("FORBIDDEN", "누가 올리는지 알 수 없어요. 관리자 계정으로 다시 들어와 주세요");
    if (!(await isApproverActor(actor)))
      return fail("FORBIDDEN", "서비스에 올리고 내리기는 승인자만 할 수 있어요(슬랙 승인자가 설정돼 있으면 슬랙 승인자와 이어진 관리자만)");
    const { id } = await params;
    const r = await setExhibitionPublished(await getRepository(), { id, published: parsed.data.published, actor });
    if (!r.ok) return writeFail(r.status, r.reason);
    // 올리면 바로 보이고 내리면 바로 사라지게, 캐시에 든 공개 화면을 지운다(lib/exhibition/public-pages.ts).
    if (r.changed) expirePublicPages();
    return ok({ publish: r.state, changed: r.changed });
  });
}
