// 서버 입구 checkAdminAccess: 저장소에서 역할 표를 읽어 판정하고, 표가 없거나 읽기에 실패하면 예전 규칙으로 돌아간다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminPermissionOverride, AdminRoleRow } from "@/lib/types";

const h = vi.hoisted(() => ({
  actor: "kim@roam.kr" as string | null,
  roles: [] as AdminRoleRow[] | Error,
  overrides: [] as AdminPermissionOverride[],
}));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, getAdminActor: async () => h.actor };
});
vi.mock("@/lib/env", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/env")>();
  return { ...mod, adminEmailGateActive: true, adminEmailAllowlist: ["ted@roam.kr", "kim@roam.kr", "aside@roam.kr"] };
});
vi.mock("@/lib/repositories", () => ({
  getRepository: async () => ({
    listAdminRoles: async () => {
      if (h.roles instanceof Error) throw h.roles;
      return h.roles;
    },
    listAdminPermissionOverrides: async () => h.overrides,
  }),
}));

import { checkAdminAccess, isApproverActor } from "./access-server";

const row = (email: string, role: AdminRoleRow["role"]): AdminRoleRow => ({ email, role, updatedBy: null, updatedAt: "" });

beforeEach(() => {
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED");
  h.actor = "kim@roam.kr";
  h.roles = [];
  h.overrides = [];
});

describe("checkAdminAccess", () => {
  it("승인자: 승인자만 보는 화면과 삭제가 돼요", async () => {
    h.actor = "ted@roam.kr";
    expect((await checkAdminAccess({ role: "approver" })).ok).toBe(true);
    expect((await checkAdminAccess("destructive")).ok).toBe(true);
  });

  it("팀원: 빈칸 채우기는 되고, 승인자만 보는 화면은 해요체로 막혀요", async () => {
    h.roles = [row("ted@roam.kr", "approver"), row("kim@roam.kr", "member")];
    expect((await checkAdminAccess("edit")).ok).toBe(true);
    const r = await checkAdminAccess({ role: "approver" });
    expect(r).toMatchObject({ ok: false, message: "이 화면은 승인자만 볼 수 있어요" });
    expect((await checkAdminAccess("destructive")).ok).toBe(false);
  });

  it("대행: 게시 승인이 막혀요", async () => {
    h.actor = "aside@roam.kr";
    h.roles = [row("ted@roam.kr", "approver"), row("aside@roam.kr", "proxy")];
    expect((await checkAdminAccess("read")).ok).toBe(true);
    expect((await checkAdminAccess("approve")).ok).toBe(false);
  });

  it("표 없음(0089 적용 전): 예전 규칙으로 열어요. 관리자면 삭제까지, 승인은 슬랙 승인자만", async () => {
    h.roles = Object.assign(new Error("relation \"admin_role\" does not exist"), { code: "42P01" });
    const r = await checkAdminAccess("destructive");
    expect(r.ok).toBe(true);
    expect(r.access).toMatchObject({ source: "fallback", fallbackReason: "missing" });
    expect((await checkAdminAccess("approve")).ok).toBe(false);
    h.actor = "ted@roam.kr";
    expect((await checkAdminAccess("manage-roles")).ok).toBe(true);
  });

  it("읽기 실패도 예전 규칙으로 열어요(Ted가 잠기지 않게)", async () => {
    h.actor = "ted@roam.kr";
    h.roles = new Error("fetch failed");
    const r = await checkAdminAccess("manage-roles");
    expect(r.ok).toBe(true);
    expect(r.access.fallbackReason).toBe("error");
  });
});

// Ted 12-08: 슬랙 0명 + 표 못 읽음이면 승인 버튼과 승인 API(isApproverActor)가 아무도 못 지나간다.
describe("isApproverActor", () => {
  it("슬랙 0명 + 읽기 실패면 아무도 못 지나가요. 읽기는 열려 있어요", async () => {
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "");
    vi.stubEnv("ADMIN_SLACK_USER_IDS", "");
    h.roles = new Error("fetch failed");
    for (const actor of ["ted@roam.kr", "kim@roam.kr"]) {
      h.actor = actor;
      expect(await isApproverActor(actor)).toBe(false);
      expect((await checkAdminAccess("read")).ok).toBe(true);
    }
  });
  it("슬랙 0명 + 표 없음(missing)이면 예전대로 관리자 누구나", async () => {
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "");
    vi.stubEnv("ADMIN_SLACK_USER_IDS", "");
    h.roles = Object.assign(new Error("relation \"admin_role\" does not exist"), { code: "42P01" });
    expect(await isApproverActor("kim@roam.kr")).toBe(true);
  });
  it("슬랙 연결자는 읽기 실패여도 그대로", async () => {
    h.roles = new Error("fetch failed");
    expect(await isApproverActor("ted@roam.kr")).toBe(true);
    expect(await isApproverActor("kim@roam.kr")).toBe(false);
  });
});
