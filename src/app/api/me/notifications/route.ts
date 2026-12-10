import { fail, ok } from "@/lib/api/http";
import { getCurrentUser } from "@/lib/api/session";
import { getRepository } from "@/lib/repositories";
import { inboxItem } from "@/lib/notifications/inbox";
import { itemOf } from "@/lib/notifications/brand-appear";

/** 알림함 보관 기간. 이보다 오래된 줄은 보이지 않는다(지우지는 않는다). */
const INBOX_DAYS = 30;

/**
 * 내 알림함(UI 18 1-A, 홈 위 종). 최근 30일, 최신순. 보내기 전(queued) 줄은 빼서
 * 푸시와 알림함이 같은 순간에 생기게 한다. 기기가 없어 푸시가 못 간 줄(no_device)도 보인다.
 * `landing`은 푸시 userInfo와 같은 모양이라 iOS가 PushLanding(userInfo:)를 그대로 쓴다.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return fail("UNAUTHORIZED", "로그인이 필요해요");
  const repo = await getRepository();
  const since = new Date(Date.now() - INBOX_DAYS * 86_400_000).toISOString();
  // 알림함은 브랜드 알림만 그린다. 새 글 알림(0103) 줄은 푸시 기록일 뿐이고 iOS 알림함 모양(brand, fair)이 없다.
  const all = (await repo.listNotifications(user.id, since)).filter((n) => n.kind === "brand_appear");
  // 서비스에 안 올린 행사(0101)의 줄은 보이지 않는다(지우지는 않는다, 올리면 다시 보인다).
  const published = await repo.publishedExhibitionIds([...new Set(all.map((n) => itemOf(n).exhibitionId))]);
  const items = all.filter((n) => published.has(itemOf(n).exhibitionId)).map(inboxItem);
  return ok({ items, unread: items.filter((i) => !i.readAt).length });
}
