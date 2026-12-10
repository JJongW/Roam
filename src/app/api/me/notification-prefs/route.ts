import { fail, ok, parseBody } from "@/lib/api/http";
import { getCurrentUser } from "@/lib/api/session";
import { getRepository } from "@/lib/repositories";
import { notificationPrefsSchema } from "@/lib/schemas";
import { prefsView, SERVER_PREF_KINDS } from "@/lib/notifications/prefs";

/**
 * 서버가 아는 알림 켜고 끄기(0071 notification_pref, 0103 new_article). 줄이 없으면 brand_appear는 켜짐, new_article은 꺼짐(lib/notifications/prefs.ts).
 * - brand_appear: 하트 남긴 브랜드가 박람회에 나올 때(브랜드 알림 잡이 꺼진 사람을 고르지 않는다).
 * - new_article: 매거진에 새 글이 올라올 때(2026-12-10). 승인되어 게시되는 순간 보낸다.
 * GET은 두 키를 다 돌려준다. PUT은 보낸 키만 바꾸고 두 키를 다 돌려준다(옛 앱은 brand_appear만 보내고 읽는다).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return fail("UNAUTHORIZED", "로그인이 필요해요");
  const repo = await getRepository();
  return ok(prefsView(await repo.getNotificationPrefs(user.id)));
}

export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (!user) return fail("UNAUTHORIZED", "로그인이 필요해요");
  const parsed = await parseBody(req, notificationPrefsSchema);
  if (!parsed.ok) return parsed.res;
  const repo = await getRepository();
  for (const kind of SERVER_PREF_KINDS) {
    const v = parsed.data[kind];
    if (v !== undefined) await repo.setNotificationPref(user.id, kind, v);
  }
  return ok(prefsView(await repo.getNotificationPrefs(user.id)));
}
