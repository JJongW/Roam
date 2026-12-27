import { getRepository } from "@/lib/repositories";
import { noContent, notFound, ok, parseBody, publicReadInit, requireAdmin } from "@/lib/api/http";
import { exhibitionPatchInputSchema } from "@/lib/schemas";
import { isAdminAuthed } from "@/lib/api/http";
import { isExhibitionOpenCached, notOpen } from "@/lib/exhibition/open-gate";
import { openFields } from "@/lib/exhibition/openable";
import { expirePublicPages } from "@/lib/exhibition/public-pages";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  const repo = await getRepository();
  const admin = await isAdminAuthed();
  // 안 올린 행사(0101)는 방문객에게 없는 행사다(404). 운영자는 그대로 받는다.
  const detail = await repo.getExhibition(slug, { includeUnpublished: admin });
  if (!detail) return notFound("행사를 찾을 수 없어요");
  // 지도에 놓인 부스가 없으면 방문객에겐 상세를 내주지 않는다(lib/exhibition/open-gate.ts).
  // 일부만 비운 상세를 주면 옛 앱이 빈 지도를 그린다. 운영자는 그대로 받는다.
  const open = await isExhibitionOpenCached(detail.exhibition.id);
  if (!open && !admin) return notOpen();
  // 방문객에게는 누가 묻든 같은 답이라 CDN이 1분 들고 있는다. 관리자 답(안 올린 행사 포함)은 private(lib/api/http.ts).
  return ok({ ...detail, ...openFields(open) }, publicReadInit(admin));
}

// PATCH/DELETE treat the param as the exhibition id (admin).
export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await requireAdmin("edit");
  if (denied) return denied;
  const { slug: id } = await params;
  const parsed = await parseBody(req, exhibitionPatchInputSchema);
  if (!parsed.ok) return parsed.res;
  const repo = await getRepository();
  const updated = await repo.updateExhibition(id, parsed.data);
  if (!updated) return notFound();
  // 캐시에 든 공개 화면(홈, 지도 등)이 1분을 기다리지 않고 고친 행사를 보이게(lib/exhibition/public-pages.ts).
  expirePublicPages();
  return ok({ exhibition: updated });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const denied = await requireAdmin("destructive");
  if (denied) return denied;
  const { slug: id } = await params;
  const repo = await getRepository();
  const okDel = await repo.deleteExhibition(id);
  if (!okDel) return notFound();
  expirePublicPages();
  return noContent();
}
