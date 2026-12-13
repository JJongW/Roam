import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  authUser: { id: "supabase-uid-1", email: "a@example.com" } as {
    id: string;
    email?: string;
  } | null,
  cookieJar: new Map<string, { value: string }>(),
}));
const apple = vi.hoisted(() => ({
  codes: [] as string[],
  configured: true,
  result: { ok: true, refreshToken: "rt-from-code" } as { ok: true; refreshToken?: string } | { ok: false; reason: string },
}));
vi.mock("@/lib/auth/apple-revoke", () => ({
  appleSignInConfigFromEnv: () =>
    apple.configured
      ? { ok: true, config: { keyId: "K", teamId: "T", clientId: "c", privateKey: "p" } }
      : { ok: false, missing: ["APPLE_SIGNIN_KEY_ID"] },
  exchangeAppleAuthorizationCode: async (_c: unknown, code: string) => {
    apple.codes.push(code);
    return apple.result;
  },
}));
vi.mock("@/lib/auth/supabase-bearer-user", () => ({
  getSupabaseUserFromBearer: vi.fn(async () => state.authUser),
}));
// route.ts calls setUserCookie() → next/headers cookies(), which throws outside
// a real Next.js request scope — 기존 apple/native 테스트와 동일한 스텁 패턴 재사용.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => state.cookieJar.get(name),
    set: (name: string, value: string) => {
      state.cookieJar.set(name, { value });
    },
    delete: (name: string) => {
      state.cookieJar.delete(name);
    },
  }),
}));

import { getRepository } from "@/lib/repositories";
import { recordSignal } from "@/lib/memory/service";
import { getSupabaseUserFromBearer } from "@/lib/auth/supabase-bearer-user";
import { POST } from "./route";

function req(body: unknown, token = "supabase-access-token") {
  return new Request("http://localhost/api/auth/apple/link", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/apple/link", () => {
  beforeEach(() => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore =
      undefined;
    state.authUser = { id: "supabase-uid-1", email: "a@example.com" };
    state.cookieJar.clear();
    vi.mocked(getSupabaseUserFromBearer).mockClear();
    apple.codes = [];
    apple.configured = true;
    apple.result = { ok: true, refreshToken: "rt-from-code" };
  });

  it("신규 Apple 계정이면 생성하고 needsOnboarding true를 준다 — app_user.id는 auth.uid()와 같다", async () => {
    const res = await POST(req({ fullName: "테스터" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.needsOnboarding).toBe(true);
    expect(body.data.user.nickname).toContain("테스터");
    expect(body.data.user.id).toBe("supabase-uid-1");
  });

  it("이미 연결된 Apple 계정이면 기존 유저로 로그인한다", async () => {
    const first = await POST(req({ fullName: "테스터" }));
    const firstBody = await first.json();

    const second = await POST(req({}));
    const secondBody = await second.json();

    expect(secondBody.data.user.id).toBe(firstBody.data.user.id);
  });

  it("가치 온보딩을 마친 계정이면 needsOnboarding false를 준다", async () => {
    const first = await POST(req({ fullName: "테스터" }));
    const firstBody = await first.json();

    const repo = await getRepository();
    const { data } = await repo.listExhibitions({ limit: 1 });
    await recordSignal(firstBody.data.user.id, {
      kind: "reaction_must",
      exhibitionId: data[0].id,
      slugs: ["goods"],
    });

    const second = await POST(req({}));
    const secondBody = await second.json();
    expect(secondBody.data.needsOnboarding).toBe(false);
  });

  it("Authorization 헤더가 없으면 401을 준다", async () => {
    const res = await POST(req({}, ""));
    expect(res.status).toBe(401);
  });

  it("bearer 토큰이 유효하지 않으면 401을 준다", async () => {
    state.authUser = null;
    const res = await POST(req({}));
    expect(res.status).toBe(401);
  });

  it("authorizationCode를 실으면 refresh token으로 바꿔 저장한다(계정 삭제 때 철회용)", async () => {
    const res = await POST(req({ fullName: "테스터", authorizationCode: "code-1" }));
    expect(res.status).toBe(201);
    expect(apple.codes).toEqual(["code-1"]);
    const repo = await getRepository();
    expect(await repo.getAppleRefreshToken("supabase-uid-1")).toBe("rt-from-code");
  });

  it("코드가 없으면 Apple을 부르지 않는다", async () => {
    await POST(req({ fullName: "테스터" }));
    expect(apple.codes).toEqual([]);
  });

  it("교환이 실패하거나 키가 없어도 로그인은 그대로 된다", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    apple.result = { ok: false, reason: "HTTP 400 invalid_grant" };
    expect((await POST(req({ authorizationCode: "bad" }))).status).toBe(201);
    apple.configured = false;
    expect((await POST(req({ authorizationCode: "c2" }))).status).toBe(201);
    const repo = await getRepository();
    expect(await repo.getAppleRefreshToken("supabase-uid-1")).toBeNull();
    expect(JSON.stringify(err.mock.calls)).not.toContain("bad");
    err.mockRestore();
    warn.mockRestore();
  });

  it("바디가 스키마에 안 맞으면 400을 준다", async () => {
    const res = await POST(req({ fullName: "" }));
    expect(res.status).toBe(400);
  });
});
