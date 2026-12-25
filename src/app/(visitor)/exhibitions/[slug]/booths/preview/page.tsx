import { isAdminAuthed } from "@/lib/api/http";
import { renderBoothsPage } from "../booths-page-body";

export const metadata = { title: "부스 목록" };

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ c?: string }>;
};

/**
 * 관리자가 보는 부스 목록. 관리자 쿠키가 있으면 proxy가 `/exhibitions/[slug]/booths`를 여기로 돌린다(주소창은 그대로).
 * 요청마다 그리고 캐시에 들지 않는다(지도 미리보기와 같은 이유, docs/decisions/2026-12-25_공개-페이지-캐시.md).
 */
export default async function BoothListPreviewPage({ params, searchParams }: Props) {
  const [{ slug }, { c }, admin] = await Promise.all([params, searchParams, isAdminAuthed()]);
  return renderBoothsPage({ slug, admin, category: { fromServer: c } });
}
