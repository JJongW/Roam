import { clearUserCookie, fail, getBearerUserId, ok } from "@/lib/api/http";
import { getCurrentUser } from "@/lib/api/session";
import { getRepository } from "@/lib/repositories";
import { deleteAuthUsers } from "@/lib/auth/delete-auth-users";
import { appleSignInConfigFromEnv, revokeAppleSignIn } from "@/lib/auth/apple-revoke";
import { meDeleteSchema } from "@/lib/schemas";

/** iOS Apple 로그인 계정의 provider(api/auth/apple/link). */
const APPLE_PROVIDER = "apple_ios";

/**
 * 본인 계정 삭제(UI 15-11~15-13, 2026-11-16 결정: 바로 지운다).
 *
 * 지우는 것: 부스 노트(하트, 다녀왔어요, 평가, 메모), 신호 원장, 브레인, 동선, 북마크,
 * 리뷰, 커뮤니티 글, 브랜드 하트, 기기 토큰, Apple refresh token, 계정 행, Supabase auth 사용자.
 * 끊는 것: 이용 기록(analytics_event)과 오류 로그의 계정 연결(행은 남고 누구 것인지는 사라진다).
 * 기기에 남은 기록은 앱이 지운다(서버는 기기를 못 지운다).
 *
 * Apple 계정이면 지우기 전에 Sign in with Apple 토큰을 철회한다(심사 지침 5.1.1(v),
 * lib/auth/apple-revoke.ts). 본문 `{ appleAuthorizationCode }`(iOS가 삭제 직전에 다시 받은 코드)가
 * 있으면 그것을, 없으면 로그인 때 저장한 refresh token(0105)을 쓴다. 철회가 실패해도 삭제는 진행하고
 * 오류 로그만 남긴다. 본문은 없어도 되고, 읽을 수 없는 본문은 없는 것으로 친다(삭제를 막지 않는다).
 */
export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return fail("UNAUTHORIZED", "로그인이 필요해요");
  const repo = await getRepository();
  const appleAuthorizationCode = await readAppleCode(req);

  // auth 사용자 id와 Apple 토큰은 계정 행을 지우기 전에 읽어 둔다(계정을 지우면 같이 지워진다).
  const bearerId = await getBearerUserId();
  const authIds = [
    ...new Set([...(await repo.getAuthUserIds(user.id)), ...(bearerId ? [bearerId] : [])]),
  ];
  let storedRefreshToken: string | null = null;
  try {
    storedRefreshToken = await repo.getAppleRefreshToken(user.id);
  } catch (e) {
    console.error("[DELETE /api/me] Apple refresh token 조회 실패", {
      userId: user.id,
      reason: e instanceof Error ? e.message : String(e),
    });
  }

  const isApple = user.provider === APPLE_PROVIDER || !!appleAuthorizationCode || !!storedRefreshToken;
  let appleRevoke: "revoked" | "failed" | "no_token" | "no_config" | "not_apple" = "not_apple";
  if (isApple) {
    const cfg = appleSignInConfigFromEnv();
    const outcome = await revokeAppleSignIn({
      config: cfg.ok ? cfg.config : { missing: cfg.missing },
      authorizationCode: appleAuthorizationCode,
      storedRefreshToken,
    });
    appleRevoke = outcome.status;
    if (outcome.status !== "revoked") {
      // 토큰 값은 남기지 않는다. 빠진 환경변수 이름과 Apple 응답 코드만.
      console.error("[DELETE /api/me] Apple 토큰 철회 못 함", {
        userId: user.id,
        status: outcome.status,
        ...(outcome.status === "no_config" ? { missing: outcome.missing } : {}),
        ...(outcome.status === "failed" ? { reasons: outcome.reasons } : {}),
      });
    }
  }

  const deleted = await repo.deleteUser(user.id);
  if (!deleted) return fail("NOT_FOUND", "계정을 찾을 수 없어요");

  const failed = await deleteAuthUsers(authIds);
  if (failed.length) {
    console.error("[DELETE /api/me] auth 사용자 삭제 실패", { userId: user.id, failed });
  }
  await clearUserCookie();
  return ok({ deleted: true, authUserDeleted: failed.length === 0, appleRevoke });
}

async function readAppleCode(req: Request): Promise<string | undefined> {
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return undefined;
  }
  if (!raw.trim()) return undefined;
  try {
    const parsed = meDeleteSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.appleAuthorizationCode : undefined;
  } catch {
    return undefined;
  }
}
