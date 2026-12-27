import { isAdminAuthed } from "@/lib/api/http";
import { devSkeletonDelay } from "@/lib/dev/skeleton-delay";
import { renderMapPage } from "../map-page-body";

export const metadata = { title: "지도" };

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ booth?: string; route?: string; romi?: string; skeletonDelay?: string }>;
};

/**
 * 관리자가 보는 박람회 지도. 관리자 쿠키가 있으면 proxy가 `/exhibitions/[slug]/map`을 여기로 돌린다(주소창은 그대로).
 * 요청마다 그리고(쿠키를 읽는다) 캐시에 들지 않는다 — 안 올린 행사와 지도 없는 행사를 보는 관리자 화면이 방문객에게 새지 않게
 * (docs/decisions/2026-12-25_공개-페이지-캐시.md). 관리자가 아니면 방문객과 같은 문을 지난다(예전 지도 화면과 같다).
 */
export default async function MapPreviewPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { booth, route, romi, skeletonDelay } = await searchParams;
  // 서로 기다릴 필요 없는 조회는 같이 던진다(2026-12-19).
  const [admin] = await Promise.all([isAdminAuthed(), devSkeletonDelay(skeletonDelay)]);
  return renderMapPage({ slug, admin, query: { booth, route, romi } });
}
