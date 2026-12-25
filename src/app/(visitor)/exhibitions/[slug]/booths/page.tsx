import { publicRead } from "@/lib/supabase/public-read";
import { renderBoothsPage } from "./booths-page-body";

export const metadata = { title: "부스 목록" };

// 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md). 지도(../map/page.tsx)와 같은 규칙이다:
// 1분 캐시, 관리자 쓰기 뒤 바로 지움, 관리자 쿠키면 proxy가 요청마다 그리는 preview/page.tsx로 돌린다.
export const revalidate = 60;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string }> };

/**
 * UI 8 둘러보기: 부스 목록(8-01 분류 먼저, 8-02 분류 속 부스, 8-03 하트 없을 때). 로그인 없이 연다
 * (proxy.ts 공개 패턴). 입구는 로미 시트의 "둘러보기 > 부스 목록 보기"(7-02 넷째 줄).
 * `?c=<분류 id>`면 그 분류의 부스 줄(8-02), `?c=hearts`면 하트 남긴 곳(8-01 맨 위 줄이 여는 같은 모양).
 * `?c=`는 브라우저가 읽는다(components/browse/booth-list-from-query.tsx).
 * 줄을 누르면 지도에서 그 부스 카드가 열린다(지도의 `?booth=`).
 */
export default async function BoothListPage({ params }: Props) {
  const { slug } = await params;
  return publicRead(() => renderBoothsPage({ slug, admin: false, category: "from-url" }));
}
