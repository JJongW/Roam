import { getAdminActor, ok, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { adminEmailAllowlist } from "@/lib/env";
import { undoChange } from "@/lib/admin/undo";
import { writeFail } from "@/lib/admin/write-fail";
import { expiresFairMapBooths } from "@/lib/exhibition/map-booths";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 변경 이력 한 줄 되돌리기(영업 건, 받은 돈, 역할 표). 관리자만, 역할 표 줄은 승인자만.
 * 지금 값이 그 줄의 "후"일 때만 되돌리고, 되돌린 것도 한 줄 남긴다.
 */
// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const POST = expiresFairMapBooths(handlePOST);
async function handlePOST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const { id } = await params;
    const repo = await getRepository();
    // 역할 표 줄은 권한 바꾸기, 나머지(영업 건, 받은 돈)는 빈칸 채우기(인터뷰 13).
    const [c] = await repo.listChanges({ id, limit: 1 });
    const blocked = c?.entity === "admin_role" ? await requireAdmin("manage-roles") : await requireAdmin("edit");
    if (blocked) return blocked;
    const r = await undoChange(repo, id, { actor: await getAdminActor(), allowlist: adminEmailAllowlist, env: process.env });
    return r.ok ? ok({ undone: id }) : writeFail(r.status, r.reason);
  });
}
