import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getRepository } from "@/lib/repositories";
import { FLOORPLANS } from "@/lib/floorplans";
import { floorplanHallOf } from "@/lib/floorplan/hall-of";
import { FairNotOpen } from "@/components/exhibition/fair-not-open";
import { isExhibitionOpenCached } from "@/lib/exhibition/open-gate";
import { BoothListScreen } from "@/components/browse/booth-list-screen";
import { BoothListFromQuery } from "@/components/browse/booth-list-from-query";
import type { ListBooth } from "@/lib/browse/booth-list";

/**
 * 부스 목록(UI 8) 본문. 방문객 화면(./page.tsx, 캐시)과 관리자 미리보기(preview/page.tsx, 요청마다)가 같이 쓴다.
 * `category`(`?c=`)를 서버가 알면(미리보기) 넘기고, 캐시 화면이면 "from-url"이라 브라우저가 주소에서 읽는다.
 */
export async function renderBoothsPage({
  slug,
  admin,
  category,
}: {
  slug: string;
  admin: boolean;
  category: { fromServer: string | undefined } | "from-url";
}) {
  const repo = await getRepository();
  // 안 올린 행사(0101)는 방문객에게 404. 운영자(admin 쿠키)는 API 상세와 같게 안 올린 행사와 지도 없는 행사도 본다.
  const detail = await repo.getExhibition(slug, { includeUnpublished: admin });
  if (!detail) notFound();
  // 문과 부스 목록은 행사 id만 있으면 되니 같이 묻는다(2026-12-25). 문에 막히면 읽은 목록은 버린다.
  const [open, all] = await Promise.all([
    admin ? true : isExhibitionOpenCached(detail.exhibition.id),
    repo.listBoothsByExhibitionId(detail.exhibition.id),
  ]);
  if (!open) return <FairNotOpen />;

  const floorplan = FLOORPLANS[slug];
  const hallName = new Map(detail.halls.map((h) => [h.id, h.name]));
  const booths: ListBooth[] = all
    .filter((b) => b.kind !== "facility")
    .map((b) => ({
      id: b.id,
      name: b.name,
      code: b.code,
      categoryId: b.categoryId || undefined,
      hall: floorplanHallOf(floorplan, b.code) ?? hallName.get(b.hallId),
      image: b.images[0] ?? b.logoUrl,
    }));
  // 홀 순서: 배치도가 있으면 배치도 순(지도와 같은 말), 그다음 부스 데이터의 홀 순.
  const hallOrder = [
    ...(floorplan?.halls.map((h) => h.name) ?? []),
    ...[...detail.halls].sort((a, b) => a.sort - b.sort).map((h) => h.name),
  ].filter((h, i, arr) => arr.indexOf(h) === i);

  const screen = {
    slug,
    booths,
    categories: detail.categories.map((cat) => ({ id: cat.id, name: cat.name })),
    hallOrder,
  };
  if (category === "from-url") {
    // 캐시 화면은 `?c=`를 모른다. 브라우저가 읽어 그린다. 서버 HTML은 분류 먼저(8-01)다 — `?c=` 없는 주소는 예전과 같은
    // HTML이고, `?c=`로 바로 연 주소만 8-01이 잠깐 보인 뒤 8-02로 바뀐다(앱 안 이동은 브라우저가 바로 그려 바뀜이 없다).
    return (
      <Suspense fallback={<BoothListScreen {...screen} />}>
        <BoothListFromQuery {...screen} />
      </Suspense>
    );
  }
  return <BoothListScreen {...screen} category={category.fromServer} />;
}
