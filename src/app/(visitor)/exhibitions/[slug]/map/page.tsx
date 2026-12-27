import { publicRead } from "@/lib/supabase/public-read";
import { devSkeletonDelay } from "@/lib/dev/skeleton-delay";
import { renderMapPage } from "./map-page-body";

export const metadata = { title: "지도" };

// 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md): 행사마다 처음 열 때 그려 1분 들고 있고,
// 관리자가 행사나 부스를 고치면 그 자리에서 지운다(lib/exhibition/public-pages.ts). 관리자 쿠키가 있으면 proxy가
// 요청마다 그리는 미리보기(preview/page.tsx)로 돌린다 — 관리자가 보는 안 올린 행사가 방문객 캐시에 들지 않게.
export const revalidate = 60;
export function generateStaticParams() {
  return [];
}

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ skeletonDelay?: string }>;
};

/**
 * 박람회 지도(UI 3-01). 디자인 시스템 v2 첫 화면(docs/decisions/2026-11-18_웹-디자인-v2-이전-계획.md).
 * 예전 v1 화면(관심 밀도, 판단 버튼 카드, 동선)은 components/map/map-view.tsx에 남아 있고
 * 여기서는 쓰지 않는다. 주소의 `?booth=&route=&romi=`는 브라우저가 읽는다(components/map-v2/fair-map-from-query.tsx).
 */
export default async function MapPage({ params, searchParams }: Props) {
  const { slug } = await params;
  // 뼈대 확인용 지연은 개발에서만 읽는다. 배포본에서 searchParams를 읽으면 화면이 요청마다 렌더된다.
  if (process.env.NODE_ENV !== "production") await devSkeletonDelay((await searchParams).skeletonDelay);
  return publicRead(() => renderMapPage({ slug, admin: false }));
}
