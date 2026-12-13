// Sign in with Apple 토큰 철회 — 계정 삭제 때 부른다(App Store 심사 지침 5.1.1(v)).
//
// Apple REST API 두 개만 쓴다.
//   POST https://appleid.apple.com/auth/token   authorization code → refresh token
//   POST https://appleid.apple.com/auth/revoke  refresh token(또는 access token) 철회
// 둘 다 client_secret이 필요하다: Sign in with Apple을 켠 .p8 키로 서명한 ES256 JWT.
// 서명은 APNs(lib/notifications/apns.ts)와 같은 jose를 쓴다. 라이브러리를 더하지 않는다.
//
// refresh token은 두 길로 얻는다.
//   1. 로그인 때 iOS가 POST /api/auth/apple/link 본문에 authorizationCode를 실으면 바꿔서
//      apple_credential(0105)에 둔다.
//   2. 삭제 때 iOS가 DELETE /api/me 본문에 appleAuthorizationCode를 실으면 그 자리에서 바꿔 철회한다.
// 2가 있으면 2를 먼저 쓴다(방금 받은 코드라 가장 확실하다). 없으면 1에 저장된 것을 쓴다.
// 철회가 실패해도 계정 삭제는 막지 않는다(라우트가 오류 로그만 남긴다).
//
// 환경변수(값은 읽기만 하고 출력하지 않는다):
//   APPLE_SIGNIN_KEY_ID     Sign in with Apple을 켠 .p8 키 id(10자). APNs 키에 Sign in with Apple을
//                           같이 켰다면 APNS_KEY_ID와 같은 값을 넣어도 된다.
//   APPLE_SIGNIN_KEY_P8     .p8 내용(PEM). 줄바꿈을 \n으로 적어도 된다. 또는
//   APPLE_SIGNIN_KEY_PATH   .p8 파일 경로
//   APNS_TEAM_ID            팀 id(APNs와 같은 팀). 없으면 39MK2JX9R4
//   APNS_BUNDLE_ID          client_id = iOS 번들 id(네이티브 로그인의 aud). 없으면 jw.romi.Roam
import { readFileSync } from "node:fs";
import { importPKCS8, SignJWT } from "jose";

export const APPLE_ID_HOST = "https://appleid.apple.com";
const TIMEOUT_MS = 5_000;

export interface AppleSignInConfig {
  keyId: string;
  teamId: string;
  clientId: string;
  /** PEM(PKCS#8). */
  privateKey: string;
}

/** 환경변수에서 설정을 읽는다. 빠진 이름만 돌려주고 값은 돌려주지 않는다. */
export function appleSignInConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): { ok: true; config: AppleSignInConfig } | { ok: false; missing: string[] } {
  const missing: string[] = [];
  const keyId = env.APPLE_SIGNIN_KEY_ID?.trim();
  if (!keyId) missing.push("APPLE_SIGNIN_KEY_ID");
  let privateKey = env.APPLE_SIGNIN_KEY_P8?.replace(/\\n/g, "\n").trim();
  if (!privateKey && env.APPLE_SIGNIN_KEY_PATH) {
    try {
      privateKey = readFileSync(env.APPLE_SIGNIN_KEY_PATH, "utf8").trim();
    } catch {
      missing.push("APPLE_SIGNIN_KEY_PATH(읽을 수 없음)");
    }
  }
  if (!privateKey && !missing.some((m) => m.startsWith("APPLE_SIGNIN_KEY_PATH"))) {
    missing.push("APPLE_SIGNIN_KEY_P8 또는 APPLE_SIGNIN_KEY_PATH");
  }
  if (missing.length) return { ok: false, missing };
  return {
    ok: true,
    config: {
      keyId: keyId!,
      teamId: env.APNS_TEAM_ID?.trim() || "39MK2JX9R4",
      clientId: env.APNS_BUNDLE_ID?.trim() || "jw.romi.Roam",
      privateKey: privateKey!,
    },
  };
}

/** client_secret JWT. Apple은 최대 6개월을 허용하지만 요청마다 새로 만들어 5분만 쓴다. */
export async function createAppleClientSecret(
  config: AppleSignInConfig,
  nowMs: number = Date.now(),
): Promise<string> {
  const key = await importPKCS8(config.privateKey, "ES256");
  const iat = Math.floor(nowMs / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: config.keyId })
    .setIssuer(config.teamId)
    .setSubject(config.clientId)
    .setAudience(APPLE_ID_HOST)
    .setIssuedAt(iat)
    .setExpirationTime(iat + 300)
    .sign(key);
}

type Fetch = typeof fetch;

export interface AppleCallOpts {
  fetchImpl?: Fetch;
  now?: () => number;
}

/** 실패 이유. 토큰 값은 절대 담지 않는다(HTTP 상태와 Apple의 error 코드만). */
async function failureReason(res: Response): Promise<string> {
  let code = "";
  try {
    const j = (await res.json()) as { error?: unknown };
    if (typeof j.error === "string") code = j.error;
  } catch {
    /* 본문 없음 */
  }
  return code ? `HTTP ${res.status} ${code}` : `HTTP ${res.status}`;
}

async function post(
  path: string,
  form: Record<string, string>,
  opts: AppleCallOpts,
): Promise<Response> {
  const f = opts.fetchImpl ?? fetch;
  return f(`${APPLE_ID_HOST}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

export type AppleTokenExchange =
  | { ok: true; refreshToken?: string; accessToken?: string }
  | { ok: false; reason: string };

/** authorization code(5분, 한 번만 쓸 수 있음) → 토큰. */
export async function exchangeAppleAuthorizationCode(
  config: AppleSignInConfig,
  code: string,
  opts: AppleCallOpts = {},
): Promise<AppleTokenExchange> {
  try {
    const res = await post(
      "/auth/token",
      {
        client_id: config.clientId,
        client_secret: await createAppleClientSecret(config, opts.now?.()),
        code,
        grant_type: "authorization_code",
      },
      opts,
    );
    if (!res.ok) return { ok: false, reason: await failureReason(res) };
    const j = (await res.json()) as { refresh_token?: unknown; access_token?: unknown };
    const refreshToken = typeof j.refresh_token === "string" ? j.refresh_token : undefined;
    const accessToken = typeof j.access_token === "string" ? j.access_token : undefined;
    if (!refreshToken && !accessToken) return { ok: false, reason: "토큰 없는 응답" };
    return { ok: true, refreshToken, accessToken };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.name : "요청 실패" };
  }
}

/** 토큰 철회. Apple은 이미 철회된 토큰에도 200을 준다. */
export async function revokeAppleToken(
  config: AppleSignInConfig,
  token: string,
  tokenTypeHint: "refresh_token" | "access_token",
  opts: AppleCallOpts = {},
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const res = await post(
      "/auth/revoke",
      {
        client_id: config.clientId,
        client_secret: await createAppleClientSecret(config, opts.now?.()),
        token,
        token_type_hint: tokenTypeHint,
      },
      opts,
    );
    return res.ok ? { ok: true } : { ok: false, reason: await failureReason(res) };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.name : "요청 실패" };
  }
}

export type AppleRevokeOutcome =
  /** 철회했다. */
  | { status: "revoked"; via: "authorization_code" | "stored_refresh_token" }
  /** 철회할 토큰이 없다(코드도 저장된 것도 없음). */
  | { status: "no_token" }
  /** 서버에 키가 없다. 빠진 환경변수 이름만. */
  | { status: "no_config"; missing: string[] }
  /** Apple이 거절했거나 닿지 않았다. */
  | { status: "failed"; reasons: string[] };

/**
 * 계정 삭제 때 Apple 토큰을 철회한다. 던지지 않는다.
 * 방금 받은 코드를 먼저 쓰고, 실패하면 저장된 refresh token으로 한 번 더 해 본다.
 */
export async function revokeAppleSignIn(
  input: {
    config: AppleSignInConfig | { missing: string[] };
    authorizationCode?: string | null;
    storedRefreshToken?: string | null;
  },
  opts: AppleCallOpts = {},
): Promise<AppleRevokeOutcome> {
  const { authorizationCode, storedRefreshToken } = input;
  if (!authorizationCode && !storedRefreshToken) return { status: "no_token" };
  if ("missing" in input.config) return { status: "no_config", missing: input.config.missing };
  const config = input.config;
  const reasons: string[] = [];

  if (authorizationCode) {
    const ex = await exchangeAppleAuthorizationCode(config, authorizationCode, opts);
    if (ex.ok) {
      const r = ex.refreshToken
        ? await revokeAppleToken(config, ex.refreshToken, "refresh_token", opts)
        : await revokeAppleToken(config, ex.accessToken!, "access_token", opts);
      if (r.ok) return { status: "revoked", via: "authorization_code" };
      reasons.push(`revoke(code): ${r.reason}`);
    } else {
      reasons.push(`token: ${ex.reason}`);
    }
  }

  if (storedRefreshToken) {
    const r = await revokeAppleToken(config, storedRefreshToken, "refresh_token", opts);
    if (r.ok) return { status: "revoked", via: "stored_refresh_token" };
    reasons.push(`revoke(stored): ${r.reason}`);
  }

  return { status: "failed", reasons };
}
