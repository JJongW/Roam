// 알림 설정의 기본값 한 곳. 순수.
//
// 줄이 없으면 켜짐이다 — brand_appear(0071)도 new_article(0103, 2026-12-10)도 같다.
// 근거: iOS PushCenter.isOn이 기기 값이 없으면 true이고, 서버 brand_appear도 줄 없으면 켜짐이다. 새 글만 꺼 두면
// 같은 화면의 토글이 서로 다른 기본값을 갖는다. 어차피 OS 알림 권한(P-C, 끝난 박람회 평가 뒤 한 번 묻기)과
// 로그인한 기기 토큰이 있어야 나가므로, 기본 켜짐이 묻지 않은 사람에게 가지는 않는다.
// 바꾸려면 이 표만 고친다(Ted 결정).
import type { NotificationKind } from "@/lib/types";

export const SERVER_PREF_KINDS = ["brand_appear", "new_article"] as const satisfies readonly NotificationKind[];

export const PREF_DEFAULT: Record<NotificationKind, boolean> = {
  brand_appear: true,
  new_article: true,
};

export function prefsView(saved: Partial<Record<NotificationKind, boolean>>): Record<NotificationKind, boolean> {
  return {
    brand_appear: saved.brand_appear ?? PREF_DEFAULT.brand_appear,
    new_article: saved.new_article ?? PREF_DEFAULT.new_article,
  };
}
