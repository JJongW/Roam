// 알림 설정의 기본값 한 곳.
//
// brand_appear(0071): 줄이 없으면 켜짐. 하트를 남긴 브랜드의 소식이라 사용자가 고른 것에 대한 알림이다.
// new_article(0103): 줄이 없으면 **꺼짐**(2026-12-10 Ted 결정). 매거진 새 글 알림은 영리 목적의 광고성 정보로 볼 수 있어
// 정보통신망법 제50조에 따라 받는 사람이 미리 동의(켬)한 경우에만 보낸다. 직접 켠 사람(enabled=true 줄)만 받는다.
// 바꾸려면 이 표만 고친다(Ted 결정). 고르는 쪽은 usersWanting 하나를 쓴다.
import type { Repository } from "@/lib/repositories/types";
import type { NotificationKind } from "@/lib/types";

export const SERVER_PREF_KINDS = ["brand_appear", "new_article"] as const satisfies readonly NotificationKind[];

export const PREF_DEFAULT: Record<NotificationKind, boolean> = {
  brand_appear: true,
  new_article: false,
};

export function prefsView(saved: Partial<Record<NotificationKind, boolean>>): Record<NotificationKind, boolean> {
  return {
    brand_appear: saved.brand_appear ?? PREF_DEFAULT.brand_appear,
    new_article: saved.new_article ?? PREF_DEFAULT.new_article,
  };
}

/**
 * userIds 중 이 알림을 받을 사람. 기본 켜짐이면 끈 사람만 빼고, 기본 꺼짐이면 직접 켠 사람만 남긴다.
 */
export async function usersWanting(
  repo: Pick<Repository, "listNotificationOptOuts" | "listNotificationOptIns">,
  kind: NotificationKind,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  if (PREF_DEFAULT[kind]) {
    const off = new Set(await repo.listNotificationOptOuts(kind, userIds));
    return new Set(userIds.filter((u) => !off.has(u)));
  }
  const on = new Set(await repo.listNotificationOptIns(kind, userIds));
  return new Set(userIds.filter((u) => on.has(u)));
}
