import { MyPage } from "@/components/me/my-page";
import { listMeFairs } from "@/lib/me/fairs";
import { todayISO } from "@/lib/exhibition/current";
import { label } from "@/lib/copy/v1";

// 예전처럼 요청마다 그린다. 루트 레이아웃이 언어 판정(쿠키)을 그만두며(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)
// 이 화면이 빌드 때 굳을 수 있게 됐는데, 캐시로 옮기는 건 이번 범위가 아니다(첫 화면 HTML이 달라질 수 있다).
export const dynamic = "force-dynamic";

export const metadata = { title: label.myPage };

/** UI 14 마이페이지. 기록은 이 브라우저(로그인하면 계정과 합친 것)에 있어 클라이언트가 그린다. 로그인 없이 연다(14-01). */
export default async function MePage() {
  return <MyPage fairs={await listMeFairs()} today={todayISO()} />;
}
