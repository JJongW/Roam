import { getRepository } from "@/lib/repositories";
import { isAdminAuthed, ok, publicReadInit } from "@/lib/api/http";
import { withAppBoothFields } from "@/lib/booth/app-fields";
import { gateFairBySlug } from "@/lib/exhibition/open-gate";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const { searchParams } = new URL(req.url);
  const repo = await getRepository();
  // 지도에 놓인 부스가 없는 박람회는 방문객에게 내주지 않는다(lib/exhibition/open-gate.ts).
  // 문과 목록 읽기는 서로 기다릴 일이 없어 같이 부른다. 막히면 읽은 목록은 버린다.
  const [gated, admin, page] = await Promise.all([
    gateFairBySlug(slug),
    isAdminAuthed(),
    repo.listBooths(slug, {
      hallId: searchParams.get("hallId") ?? undefined,
      categoryId: searchParams.get("categoryId") ?? undefined,
      q: searchParams.get("q") ?? undefined,
      cursor: searchParams.get("cursor") ?? undefined,
      limit: Number(searchParams.get("limit")) || undefined,
    }),
  ]);
  if (gated) return gated;
  // 대표 브랜드 id(exhibitorId, participantId)와 이름(exhibitorName)을 붙인다 — 이번 페이지 부스만, 조회 한 번.
  // 브랜드가 보내 준 허락 사진을 images 앞에 붙인다(2026-12-04, lib/brands/booth-photos.ts). 목록 카드도 같은 순서.
  // 부스를 눌렀을 때 보이는 짧은 설명 한 줄(12-11 Ted 16번, lib/booth/short-lines.ts): shortLine { text, kind }.
  // 누가 묻든 같은 답이라 CDN이 1분 들고 있는다(lib/api/http.ts PUBLIC_READ_CACHE). 질문(쿼리)마다 따로 든다.
  return ok({ ...page, data: await withAppBoothFields(repo, page.data) }, publicReadInit(admin));
}
