import { getRepository } from "@/lib/repositories";
import { ok } from "@/lib/api/http";
import { withBrandIds } from "@/lib/booth/brand-ids";
import { withBrandPhotos } from "@/lib/brands/booth-photos";
import { withShortLines } from "@/lib/booth/short-lines";
import { gateFairBySlug } from "@/lib/exhibition/open-gate";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  // 지도에 놓인 부스가 없는 박람회는 방문객에게 내주지 않는다(lib/exhibition/open-gate.ts).
  const gated = await gateFairBySlug(slug);
  if (gated) return gated;
  const { searchParams } = new URL(req.url);
  const repo = await getRepository();
  const page = await repo.listBooths(slug, {
    hallId: searchParams.get("hallId") ?? undefined,
    categoryId: searchParams.get("categoryId") ?? undefined,
    q: searchParams.get("q") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
    limit: Number(searchParams.get("limit")) || undefined,
  });
  // 대표 브랜드 id(exhibitorId, participantId)와 이름(exhibitorName)을 붙인다 — 이번 페이지 부스만, 조회 한 번.
  // 브랜드가 보내 준 허락 사진을 images 앞에 붙인다(2026-12-04, lib/brands/booth-photos.ts). 목록 카드도 같은 순서.
  // 부스를 눌렀을 때 보이는 짧은 설명 한 줄(12-11 Ted 16번, lib/booth/short-lines.ts): shortLine { text, kind }.
  const withPhotos = await withBrandPhotos(repo, await withBrandIds(repo, page.data));
  return ok({ ...page, data: await withShortLines(repo, withPhotos) });
}
