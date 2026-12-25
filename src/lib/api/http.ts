import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { getSupabaseUserFromBearer } from "@/lib/auth/supabase-bearer-user";
import {
  signAdminEmail,
  signUserId,
  verifyAdminEmail,
  verifySignedUserId,
} from "@/lib/auth/user-cookie";
import { type ZodType } from "zod";
import { flattenZod } from "@/lib/api/field-errors";
import { SESSION_COOKIE, USER_COOKIE, ADMIN_COOKIE } from "@/lib/constants";
import { adminEmailAllowlist, adminEmailGateActive } from "@/lib/env";
import type { AdminPermissionKey, ApiError, ApiErrorCode } from "@/lib/types";

const STATUS: Record<ApiErrorCode, number> = {
  VALIDATION: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE: 422,
  // CONFLICT와 같은 409지만 뜻이 다르다 — 앱이 "다시 불러오기"가 아니라 "홈으로"를 고르게 코드를 나눈다.
  NOT_OPEN: 409,
  INTERNAL: 500,
};

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ data }, init);
}

/**
 * 누가 묻든 같은 답을 주는 공개 읽기(부스 상세, 부스 목록, 행사 상세)의 CDN 캐시(2026-12-25).
 * CDN이 1분 들고 있고, 그 뒤 5분 안에 오면 묵은 답을 먼저 주며 뒤에서 새로 받는다. 같은 답을 함수가 다시 그리지 않게 한다.
 * 관리자 쿠키는 안 올린 행사를 열어 준다. 그 답이 CDN에 남으면 방문객에게 새니 관리자에게는 private로 준다.
 * 200에만 붙인다. 404와 409(안 올림, 진행 예정)는 캐시하지 않아 행사를 올리면 바로 보인다.
 */
export const PUBLIC_READ_CACHE = "public, s-maxage=60, stale-while-revalidate=300";

export function publicReadInit(admin: boolean): ResponseInit {
  return { headers: { "Cache-Control": admin ? "private, no-store" : PUBLIC_READ_CACHE } };
}

export function created<T>(data: T) {
  return NextResponse.json({ data }, { status: 201 });
}

export function noContent() {
  return new NextResponse(null, { status: 204 });
}

export function fail(
  code: ApiErrorCode,
  message: string,
  fields?: ApiError["fields"],
) {
  return NextResponse.json(
    { error: { code, message, fields } },
    { status: STATUS[code] },
  );
}

export function notFound(message = "찾을 수 없어요") {
  return fail("NOT_FOUND", message);
}

/** Parse + validate a request body with a Zod schema, or return a 400 response. */
export async function parseBody<T>(
  req: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; res: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, res: fail("VALIDATION", "요청 형식이 맞지 않아요") };
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      res: fail(
        "VALIDATION",
        "입력값을 확인해 주세요",
        flattenZod(result.error),
      ),
    };
  }
  return { ok: true, data: result.data };
}

/** 쿼리 문자열을 Zod로 검사한다. 틀리면 400 응답. 같은 키가 여러 번이면 첫 값만 본다. */
export function parseQuery<T>(
  req: Request,
  schema: ZodType<T>,
): { ok: true; data: T } | { ok: false; res: NextResponse } {
  const params = new URL(req.url).searchParams;
  const raw: Record<string, string> = {};
  for (const [k, v] of params) if (!(k in raw)) raw[k] = v;
  const result = schema.safeParse(raw);
  if (!result.success) {
    return { ok: false, res: fail("VALIDATION", "입력값을 확인해 주세요", flattenZod(result.error)) };
  }
  return { ok: true, data: result.data };
}

/** Read the anonymous session id from the cookie (or null). */
export async function getSessionId(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export async function setSessionCookie(id: string) {
  const store = await cookies();
  store.set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

/**
 * 지금 요청의 로그인 사용자 id (없으면 null).
 *
 * 쿠키가 1순위지만 iOS는 `roam_user` 쿠키를 아예 발급받지 않는다(Apple 로그인이
 * Supabase Auth로 옮겨감, 2026-09-06) — 그쪽은 `Authorization: Bearer <supabase
 * access token>`으로 온다. 쿠키만 보던 탓에 iOS에서 들어온 요청은 로그인
 * 상태여도 익명으로 기록됐다(analytics_event.user_id·issue_log.user_id가 null).
 * `app_user.id`는 `auth.uid()`와 같은 값이므로(0041 RLS 전제) 토큰에서 검증한
 * id를 그대로 쓴다.
 */
export async function getUserId(): Promise<string | null> {
  const store = await cookies();
  const raw = store.get(USER_COOKIE)?.value;
  // 쿠키가 있어도 서명 검증에 실패하면(시크릿 회전, 다른 환경에서 온 쿠키 등)
  // 그대로 null을 돌려주면 안 된다 — 그러면 멀쩡한 Bearer 토큰을 들고 온 iOS
  // 요청이 "죽은 쿠키" 하나 때문에 통째로 비로그인 취급된다. 아래 Bearer로 넘긴다.
  const cookieUserId = raw ? verifySignedUserId(raw) : null;
  if (cookieUserId) return cookieUserId;

  return getBearerUserId();
}

/** `Authorization: Bearer <supabase access token>`이 가리키는 사용자 id(없으면 null). */
export async function getBearerUserId(): Promise<string | null> {
  const token = (await headers())
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  return (await getSupabaseUserFromBearer(token))?.id ?? null;
}

export async function setUserCookie(id: string) {
  const store = await cookies();
  store.set(USER_COOKIE, signUserId(id), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function clearUserCookie() {
  const store = await cookies();
  store.delete(USER_COOKIE);
}

/** True if the request carries a valid admin-gate cookie.
 *  쿠키는 서명된 Google 이메일이고, 매 요청 ADMIN_EMAILS와 대조한다 — 목록에서
 *  이메일을 빼면 이미 발급된 쿠키도 바로 무효가 된다.
 *  ADMIN_EMAILS가 없으면: 로컬 개발에선 열고, **운영에선 닫는다**. 예전엔 공유
 *  조직자 코드로 폴백했는데, 그 코드가 문서에 평문으로 남아 있었고 쿠키 값이 곧
 *  코드라 한 번 새면 누구든 들어올 수 있었다(2026-10-01). */
export async function isAdminAuthed(): Promise<boolean> {
  if (!adminEmailGateActive) return process.env.NODE_ENV !== "production";
  const raw = (await cookies()).get(ADMIN_COOKIE)?.value;
  const email = raw ? verifyAdminEmail(raw) : null;
  return !!email && adminEmailAllowlist.includes(email);
}

/**
 * 관리자 API 문. 관리자 쿠키가 없으면 401, 역할 표(0089)로 본 권한이 없으면 403, 되면 null.
 * 라우트마다 권한 열쇠 하나를 꼭 적는다(2026-12-08 PRD 인터뷰 13). 열쇠와 판정 규칙은 `lib/admin/access.ts`,
 * 라우트별 열쇠 목록은 `lib/admin/api-permissions.test.ts`가 지킨다.
 * - read: 읽기와 보고(GET) / edit: 빈칸 채우기, 보드 상태 / approve: 게시, 발송, 연락 금지 승인
 * - destructive: 삭제, 합치기, 운영 등록 / manage-roles: 권한 바꾸기
 * 표가 없거나 못 읽으면 예전 규칙(관리자면 돼요, 승인과 권한 바꾸기는 슬랙 승인자)으로 돌아간다.
 * opts.slackApprover: 슬랙 승인자 연결도 본다. opts.fallbackAnyAdmin: 표를 못 읽을 땐 관리자 누구나(그 라우트의 지금 운영).
 * 판정 모듈은 동적 import다: 이 파일을 쓰는 모든 라우트에 저장소가 딸려 들어오지 않게(withErrorBoundary와 같은 이유).
 */
export async function requireAdmin(
  permission: AdminPermissionKey,
  opts?: { slackApprover?: boolean; fallbackAnyAdmin?: boolean },
): Promise<NextResponse | null> {
  if (!(await isAdminAuthed())) return fail("UNAUTHORIZED", "운영자 인증이 필요해요");
  const { checkAdminAccess } = await import("@/lib/admin/access-server");
  const r = await checkAdminAccess(permission, opts);
  return r.ok ? null : fail("FORBIDDEN", r.message);
}

/** 운영자 기록의 "누가" — 관리자 쿠키의 Google 이메일, 없으면 로그인 사용자 id.
 *  게이트가 꺼진 로컬 개발에선 둘 다 없을 수 있다(null). */
export async function getAdminActor(): Promise<string | null> {
  const raw = (await cookies()).get(ADMIN_COOKIE)?.value;
  const email = raw ? verifyAdminEmail(raw) : null;
  return email ?? (await getUserId());
}

/** 허용목록 검증을 마친 Google 이메일로만 부른다(/auth/callback). */
export async function setAdminCookie(email: string) {
  const store = await cookies();
  store.set(ADMIN_COOKIE, signAdminEmail(email), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

/** 라우트 핸들러의 최후 방어선 — 어떤 경우에도 throw하지 않고 500 envelope을 돌려준다.
 *  issue-capture는 **동적 import**로 부른다: 순환 참조 때문이 아니라(순환은 없다 —
 *  `@/lib/repositories` → mock/supabase repository는 이 파일을 import하지 않는다),
 *  http.ts를 import하는 모든 라우트의 모듈 그래프에 `@/lib/repositories`와 그 시드
 *  데이터까지 딸려 들어오는 걸 막기 위해서다.
 *  캡처는 자체 try/catch로 격리한다 — 로깅이 실패해도 응답은 반드시 나가야 한다. */
export function withErrorBoundary(
  req: Request,
  handler: () => Promise<NextResponse>,
) {
  return handler().catch(async (e) => {
    console.error("[api] unhandled", e);
    try {
      const { captureServerIssue } = await import("@/lib/api/issue-capture");
      // 쿠키 읽기도 따로 격리한다 — 요청 컨텍스트가 없으면 cookies()가 throw하는데,
      // 그 때문에 로그 한 줄을 통째로 잃는 것보다 신원 없이 남기는 게 낫다.
      let userId: string | null = null;
      let sessionId: string | null = null;
      try {
        [userId, sessionId] = await Promise.all([getUserId(), getSessionId()]);
      } catch {
        // 신원 없이 캡처한다.
      }
      await captureServerIssue({
        error: e,
        path: new URL(req.url).pathname,
        method: req.method,
        headers: req.headers,
        userId: userId ?? undefined,
        sessionId: sessionId ?? undefined,
      });
    } catch (logErr) {
      console.error("[api] issue capture 실패:", logErr);
    }
    return fail("INTERNAL", "서버 오류가 생겼어요");
  });
}
