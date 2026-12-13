import { beforeAll, describe, expect, it } from "vitest";
import { decodeJwt, decodeProtectedHeader, exportPKCS8, generateKeyPair } from "jose";
import {
  appleSignInConfigFromEnv,
  createAppleClientSecret,
  exchangeAppleAuthorizationCode,
  revokeAppleSignIn,
  revokeAppleToken,
  type AppleSignInConfig,
} from "./apple-revoke";

let config: AppleSignInConfig;

beforeAll(async () => {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  config = {
    keyId: "KEY1234567",
    teamId: "TEAM123456",
    clientId: "jw.romi.Roam",
    privateKey: await exportPKCS8(privateKey),
  };
});

interface Call {
  url: string;
  form: URLSearchParams;
}

/** 경로마다 응답을 정해 둔 가짜 fetch. 부른 요청을 모은다. */
function fakeFetch(routes: Record<string, () => Response>) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, form: new URLSearchParams(String(init?.body ?? "")) });
    const path = new URL(url).pathname;
    const r = routes[path];
    if (!r) throw new Error(`예상 못 한 요청 ${path}`);
    return r();
  }) as typeof fetch;
  return { f, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("appleSignInConfigFromEnv", () => {
  it("키가 없으면 빠진 이름만 돌려준다(값은 안 돌려준다)", () => {
    const r = appleSignInConfigFromEnv({});
    expect(r).toEqual({
      ok: false,
      missing: ["APPLE_SIGNIN_KEY_ID", "APPLE_SIGNIN_KEY_P8 또는 APPLE_SIGNIN_KEY_PATH"],
    });
  });

  it("팀 id와 client_id는 APNs 이름을 같이 쓰고, 없으면 기본값", () => {
    const r = appleSignInConfigFromEnv({ APPLE_SIGNIN_KEY_ID: "K", APPLE_SIGNIN_KEY_P8: "a\\nb" });
    expect(r.ok && r.config).toEqual({ keyId: "K", teamId: "39MK2JX9R4", clientId: "jw.romi.Roam", privateKey: "a\nb" });
    const r2 = appleSignInConfigFromEnv({
      APPLE_SIGNIN_KEY_ID: "K",
      APPLE_SIGNIN_KEY_P8: "p",
      APNS_TEAM_ID: "T",
      APNS_BUNDLE_ID: "b.id",
    });
    expect(r2.ok && [r2.config.teamId, r2.config.clientId]).toEqual(["T", "b.id"]);
  });
});

describe("createAppleClientSecret", () => {
  it("Apple이 요구하는 머리와 클레임(iss=팀, sub=client_id, aud=appleid, kid)", async () => {
    const now = Date.UTC(2026, 11, 13);
    const jwt = await createAppleClientSecret(config, now);
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: "ES256", kid: "KEY1234567" });
    const c = decodeJwt(jwt);
    expect(c.iss).toBe("TEAM123456");
    expect(c.sub).toBe("jw.romi.Roam");
    expect(c.aud).toBe("https://appleid.apple.com");
    expect(c.iat).toBe(now / 1000);
    expect(c.exp).toBe(now / 1000 + 300);
  });
});

describe("exchangeAppleAuthorizationCode / revokeAppleToken", () => {
  it("코드를 form으로 보내고 refresh token을 받는다", async () => {
    const { f, calls } = fakeFetch({ "/auth/token": () => json(200, { refresh_token: "r1", access_token: "a1" }) });
    const r = await exchangeAppleAuthorizationCode(config, "code-1", { fetchImpl: f });
    expect(r).toEqual({ ok: true, refreshToken: "r1", accessToken: "a1" });
    expect(calls[0].url).toBe("https://appleid.apple.com/auth/token");
    expect(calls[0].form.get("code")).toBe("code-1");
    expect(calls[0].form.get("grant_type")).toBe("authorization_code");
    expect(calls[0].form.get("client_id")).toBe("jw.romi.Roam");
    expect(calls[0].form.get("client_secret")).toMatch(/^ey/);
  });

  it("거절되면 상태와 Apple error 코드만 이유로 남긴다(토큰 값 없음)", async () => {
    const { f } = fakeFetch({ "/auth/token": () => json(400, { error: "invalid_grant" }) });
    expect(await exchangeAppleAuthorizationCode(config, "secret-code", { fetchImpl: f })).toEqual({
      ok: false,
      reason: "HTTP 400 invalid_grant",
    });
  });

  it("revoke는 token과 token_type_hint를 보낸다", async () => {
    const { f, calls } = fakeFetch({ "/auth/revoke": () => new Response(null, { status: 200 }) });
    expect(await revokeAppleToken(config, "r1", "refresh_token", { fetchImpl: f })).toEqual({ ok: true });
    expect(calls[0].url).toBe("https://appleid.apple.com/auth/revoke");
    expect(calls[0].form.get("token")).toBe("r1");
    expect(calls[0].form.get("token_type_hint")).toBe("refresh_token");
  });

  it("네트워크가 끊겨도 던지지 않는다", async () => {
    const f = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await revokeAppleToken(config, "r1", "refresh_token", { fetchImpl: f })).toEqual({
      ok: false,
      reason: "TypeError",
    });
  });
});

describe("revokeAppleSignIn — 계정 삭제 때", () => {
  it("코드도 저장된 토큰도 없으면 no_token(요청 안 함)", async () => {
    const { f, calls } = fakeFetch({});
    expect(await revokeAppleSignIn({ config }, { fetchImpl: f })).toEqual({ status: "no_token" });
    expect(calls).toHaveLength(0);
  });

  it("키가 없으면 no_config와 빠진 이름", async () => {
    const r = await revokeAppleSignIn({ config: { missing: ["APPLE_SIGNIN_KEY_ID"] }, storedRefreshToken: "r" });
    expect(r).toEqual({ status: "no_config", missing: ["APPLE_SIGNIN_KEY_ID"] });
  });

  it("방금 받은 코드가 있으면 바꿔서 그 refresh token을 철회한다", async () => {
    const { f, calls } = fakeFetch({
      "/auth/token": () => json(200, { refresh_token: "fresh" }),
      "/auth/revoke": () => new Response(null, { status: 200 }),
    });
    const r = await revokeAppleSignIn({ config, authorizationCode: "c", storedRefreshToken: "old" }, { fetchImpl: f });
    expect(r).toEqual({ status: "revoked", via: "authorization_code" });
    expect(calls.map((c) => c.form.get("token")).filter(Boolean)).toEqual(["fresh"]);
  });

  it("코드 교환이 실패하면 저장된 refresh token으로 한 번 더", async () => {
    const { f, calls } = fakeFetch({
      "/auth/token": () => json(400, { error: "invalid_grant" }),
      "/auth/revoke": () => new Response(null, { status: 200 }),
    });
    const r = await revokeAppleSignIn({ config, authorizationCode: "c", storedRefreshToken: "old" }, { fetchImpl: f });
    expect(r).toEqual({ status: "revoked", via: "stored_refresh_token" });
    expect(calls.at(-1)!.form.get("token")).toBe("old");
  });

  it("둘 다 실패하면 failed와 이유들", async () => {
    const { f } = fakeFetch({
      "/auth/token": () => json(400, { error: "invalid_grant" }),
      "/auth/revoke": () => json(400, { error: "invalid_client" }),
    });
    const r = await revokeAppleSignIn({ config, authorizationCode: "c", storedRefreshToken: "old" }, { fetchImpl: f });
    expect(r).toEqual({
      status: "failed",
      reasons: ["token: HTTP 400 invalid_grant", "revoke(stored): HTTP 400 invalid_client"],
    });
  });
});
