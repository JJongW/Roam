import { getRepository } from "@/lib/repositories";
import { created, parseBody, requireAdmin } from "@/lib/api/http";
import { boothInputSchema } from "@/lib/schemas";
import { expiresFairMapBooths } from "@/lib/exhibition/map-booths";

// 관리자 콘솔(booth-manager.tsx)만 부른다 — [id]/route.ts의 PATCH·DELETE와 같은
// 이유로 서버측 인가를 건다.
// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const POST = expiresFairMapBooths(handlePOST);
async function handlePOST(req: Request) {
  const denied = await requireAdmin("edit");
  if (denied) return denied;
  const parsed = await parseBody(req, boothInputSchema);
  if (!parsed.ok) return parsed.res;
  const repo = await getRepository();
  const booth = await repo.createBooth(parsed.data);
  return created({ booth });
}
