import { createHmac, timingSafeEqual } from "node:crypto";
import { adminEmailAllowlist, adminEmailGateActive, sessionSecret } from "@/lib/env";

/**
 * `roam_user` 쿠키 값의 서명/검증. next/headers에 의존하지 않아서 라우트 핸들러
 * (`lib/api/http.ts`)와 게이트(`src/proxy.ts`) 양쪽에서 같은 함수를 쓴다.
 *
 * 두 곳이 각자 판정하면 기준이 갈라진다 — proxy가 "쿠키가 있으면 통과"만 하고
 * http.ts는 서명을 검증하던 탓에, 위조 쿠키 하나로 게이트를 통과할 수 있었다.
 * "지금 로그인한 사람이 누구인가"에 답하는 자리는 하나여야 한다.
 */

/** id.signature — signature = HMAC-SHA256(id) so the cookie value can't be
 *  forged by pasting in someone else's user id (raw-id cookies let anyone who
 *  learns/guesses a user id become that user; see 2026-08-27 audit). */
export function signUserId(id: string): string {
  const signature = createHmac("sha256", sessionSecret)
    .update(id)
    .digest("base64url");
  return `${id}.${signature}`;
}

export function verifySignedUserId(signed: string): string | null {
  const dot = signed.lastIndexOf(".");
  if (dot === -1) return null; // pre-migration unsigned cookie — treat as logged out
  const id = signed.slice(0, dot);
  const signature = signed.slice(dot + 1);
  const expected = createHmac("sha256", sessionSecret)
    .update(id)
    .digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return id;
}

/** `roam_admin` 쿠키 값. 예전엔 이메일 평문이라 관리자 이메일만 알면 쿠키를 손으로
 *  만들어 /admin에 들어갈 수 있었다. `admin:` 접두로 서명 공간을 나눠서
 *  `roam_user` 서명 값이 관리자 쿠키로 재사용되지 않게 한다. */
const ADMIN_PREFIX = "admin:";

export function signAdminEmail(email: string): string {
  return signUserId(ADMIN_PREFIX + email.toLowerCase());
}

export function verifyAdminEmail(signed: string): string | null {
  const payload = verifySignedUserId(signed);
  return payload?.startsWith(ADMIN_PREFIX)
    ? payload.slice(ADMIN_PREFIX.length)
    : null;
}

/**
 * `roam_admin` 쿠키 값이 지금 관리자인가. `isAdminAuthed()`(lib/api/http.ts)와 proxy(관리자 미리보기로 돌리기)가 같은
 * 판정을 쓰게 next/headers 없이 둔다. ADMIN_EMAILS가 없으면 로컬 개발에선 열고 운영에선 닫는다.
 */
export function isAdminCookieValue(raw: string | undefined): boolean {
  if (!adminEmailGateActive) return process.env.NODE_ENV !== "production";
  const email = raw ? verifyAdminEmail(raw) : null;
  return !!email && adminEmailAllowlist.includes(email);
}
