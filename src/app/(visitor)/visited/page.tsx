import { listExhibitionsCached } from "@/lib/repositories/cached";
import { VisitedList } from "@/components/booth-v2/visited-list";
import { label } from "@/lib/copy/v1";

// 예전처럼 요청마다 그린다. 루트 레이아웃이 언어 판정(쿠키)을 그만두며(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)
// 이 화면이 빌드 때 굳을 수 있게 됐는데, 캐시로 옮기는 건 이번 범위가 아니다(첫 화면 HTML이 달라질 수 있다).
export const dynamic = "force-dynamic";

export const metadata = { title: label.visitedList };

/**
 * UI 6-10 "다녀왔어요" 목록. 기록은 기기(로그인하면 계정과 합친 것)에 있어 클라이언트가 그린다.
 * 서버는 박람회 이름과 행사장만 넘긴다.
 */
export default async function VisitedPage() {
  const page = await listExhibitionsCached("visitor").catch(() => null);
  const fairs = (page?.data ?? []).map((e) => ({ id: e.id, slug: e.slug, name: e.name, venue: e.venue }));
  return <VisitedList fairs={fairs} />;
}
