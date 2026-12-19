import { getRepository } from "@/lib/repositories";
import {
  getUserId,
  noContent,
  notFound,
  ok,
  parseBody,
  requireAdmin,
} from "@/lib/api/http";
import { boothPatchInputSchema } from "@/lib/schemas";
import { brandIntroForBooth } from "@/lib/brands/intro";
import { withBrandIds } from "@/lib/booth/brand-ids";
import { withBrandPhotos } from "@/lib/brands/booth-photos";
import { withShortLines } from "@/lib/booth/short-lines";
import { gateFairById } from "@/lib/exhibition/open-gate";
import { expiresFairMapBooths } from "@/lib/exhibition/map-booths";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const repo = await getRepository();
  const detail = await repo.getBoothDetail(id);
  if (!detail) return notFound("부스를 찾을 수 없어요");
  // 그 부스의 박람회가 아직 열리지 않았으면 부스도 내주지 않는다(lib/exhibition/open-gate.ts).
  const gated = await gateFairById(detail.booth.exhibitionId);
  if (gated) return gated;
  // 브랜드 공식 소개(말투 게이트 통과본, 없으면 null). 키를 더하기만 해서 iOS의 기존
  // 디코딩은 그대로다. 있으면 앱은 부스 요약과 원문 대신 이걸 보여 준다(lib/brands/intro.ts).
  // exhibitorId, participantId, exhibitorName(브랜드 이름)도 부스에 붙인다(키 추가만, lib/booth/brand-ids.ts).
  // 소개 우선순위(2026-12-04 Ted): 브랜드가 보내 준 소개(brandIntro.source "brand_sent", 쓴 그대로) > Roam이 다시 쓴 소개("roam").
  // 사진: 브랜드가 보내 준 허락 사진을 booth.images 앞에 붙이고 몇 장인지 booth.brandPhotoCount로 알린다(lib/brands/booth-photos.ts).
  const [[withIds], brandIntro] = await Promise.all([
    withBrandIds(repo, [detail.booth]),
    brandIntroForBooth(repo, id),
  ]);
  // 짧은 설명 한 줄(12-11 Ted 16번): booth.shortLine { text, kind: "summary" | "tags" }. 목록 응답과 같은 값(lib/booth/short-lines.ts).
  const [withPhotos] = await withBrandPhotos(repo, [withIds]);
  const [booth] = await withShortLines(repo, [withPhotos], { categories: [detail.category] });
  return ok({ ...detail, booth, brandIntro });
}

// PATCH·DELETE는 관리자 콘솔(booth-manager.tsx)만 부른다 — 서버측 인가가 아예
// 없었다(전에는 booth 테이블 RLS가 우연히 막아줬을 뿐이라 보안이 아니었다). 이제
// 쓰기 자체는 서비스 롤로 RLS를 건너뛰므로(repository.ts) 여기 인가가 유일한 방어선.
// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const PATCH = expiresFairMapBooths(handlePATCH);
async function handlePATCH(req: Request, { params }: Ctx) {
  const denied = await requireAdmin("edit");
  if (denied) return denied;
  const { id } = await params;
  const parsed = await parseBody(req, boothPatchInputSchema);
  if (!parsed.ok) return parsed.res;
  const { enrichment, ...boothFields } = parsed.data;
  const repo = await getRepository();
  if (enrichment) {
    await repo.upsertBoothEnrichment(id, enrichment, {
      source: "admin",
      actor: await getUserId(),
    });
  }
  // 저작 정보만 고친 요청이면 부스 본체엔 쓸 게 없다 — 빈 수정을 보내면 "부스 없음"으로
  // 돌아와 저장은 됐는데 404가 났다(2026-10-02).
  const updated = Object.keys(boothFields).length
    ? await repo.updateBooth(id, boothFields, { source: "admin", actor: await getUserId() })
    : ((await repo.getBoothDetail(id))?.booth ?? null);
  if (!updated) return notFound();
  return ok({ booth: updated });
}

// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const DELETE = expiresFairMapBooths(handleDELETE);
async function handleDELETE(_req: Request, { params }: Ctx) {
  const denied = await requireAdmin("destructive");
  if (denied) return denied;
  const { id } = await params;
  const repo = await getRepository();
  const okDel = await repo.deleteBooth(id);
  if (!okDel) return notFound();
  return noContent();
}
