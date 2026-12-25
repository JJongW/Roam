import { NicknameScreen } from "@/components/me/profile-screen";
import { label } from "@/lib/copy/v1";

// 예전처럼 요청마다 그린다. 루트 레이아웃이 언어 판정(쿠키)을 그만두며(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)
// 이 화면이 빌드 때 굳을 수 있게 됐는데, 캐시로 옮기는 건 이번 범위가 아니다(첫 화면 HTML이 달라질 수 있다).
export const dynamic = "force-dynamic";

export const metadata = { title: label.nickname };

/** UI 15-03 닉네임 바꾸기. 로그인한 분만(proxy). */
export default function NicknamePage() {
  return <NicknameScreen />;
}
