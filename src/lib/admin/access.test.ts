// 역할 표로 실제로 막기(2026-12-08 PRD 인터뷰 13): 승인자, 팀원, 대행, 덮어쓰기, 표 없음, 읽기 실패, 잠김 막기.
import { describe, expect, it } from "vitest";
import type { AdminPermissionKey } from "@/lib/types";
import { deniedMessage, fallbackNotice, hasAccess, judgeAccess, resolveAdminAccess, SLACK_APPROVER_MESSAGE } from "./access";
import type { RoleTables } from "./roles";

const env = { SLACK_APPROVER_USER_IDS: "UTED", ADMIN_SLACK_USER_IDS: "ted@roam.kr:UTED" };
const tables = (t: Partial<RoleTables> = {}): RoleTables => ({ roles: [], overrides: [], ...t });
const role = (email: string, r: "approver" | "member" | "proxy") => ({ email, role: r, updatedBy: null, updatedAt: "" });
const over = (email: string, permission: AdminPermissionKey, allow: boolean) => ({ email, permission, allow, setBy: null, setAt: "" });
const ok = (t: RoleTables) => ({ state: "ok" as const, tables: t });
const resolve = (email: string | null, load: Parameters<typeof resolveAdminAccess>[0]["load"], gateActive = true) =>
  resolveAdminAccess({ email, gateActive, load, env });

describe("resolveAdminAccess: 표를 읽었을 때", () => {
  it("승인자는 다섯 줄 다 돼요(표에 줄이 없어도 슬랙 승인자 연결로 승인자)", () => {
    const a = resolve("ted@roam.kr", ok(tables()));
    expect(a.source).toBe("table");
    expect(a.role).toBe("approver");
    expect(Object.values(a.perms).every(Boolean)).toBe(true);
    expect(hasAccess(a, { role: "approver" })).toBe(true);
  });

  it("팀원은 읽기와 빈칸 채우기만, 승인과 삭제와 권한 바꾸기는 막혀요", () => {
    const a = resolve("kim@roam.kr", ok(tables({ roles: [role("kim@roam.kr", "member")] })));
    expect(a.role).toBe("member");
    expect(a.perms).toEqual({ read: true, edit: true, approve: false, destructive: false, "manage-roles": false });
    expect(hasAccess(a, { role: "approver" })).toBe(false);
  });

  it("표에 줄이 없는 관리자는 팀원으로 읽어요", () => {
    expect(resolve("kim@roam.kr", ok(tables())).role).toBe("member");
  });

  it("대행은 게시 승인 없이 읽기와 빈칸 채우기만 해요", () => {
    const a = resolve("aside@roam.kr", ok(tables({ roles: [role("aside@roam.kr", "proxy")] })));
    expect(a.role).toBe("proxy");
    expect(a.perms).toEqual({ read: true, edit: true, approve: false, destructive: false, "manage-roles": false });
  });

  it("사람마다 덮어쓴 값이 역할 기본값을 이겨요(팀원에 삭제 켜기, 대행 읽기 끄기)", () => {
    const t = tables({
      roles: [role("kim@roam.kr", "member"), role("aside@roam.kr", "proxy")],
      overrides: [over("kim@roam.kr", "destructive", true), over("aside@roam.kr", "read", false)],
    });
    expect(resolve("kim@roam.kr", ok(t)).perms.destructive).toBe(true);
    expect(resolve("aside@roam.kr", ok(t)).perms.read).toBe(false);
  });

  it("메일 대소문자는 가리지 않아요", () => {
    const a = resolve("KIM@Roam.kr", ok(tables({ roles: [role("kim@roam.kr", "proxy")] })));
    expect(a.role).toBe("proxy");
  });

  it("잠김 막기: 슬랙 승인자는 표가 읽기와 권한 바꾸기를 꺼도 둘 다 남아요", () => {
    const t = tables({
      roles: [role("ted@roam.kr", "member")],
      overrides: [over("ted@roam.kr", "read", false), over("ted@roam.kr", "manage-roles", false)],
    });
    const a = resolve("ted@roam.kr", ok(t));
    expect(a.perms.read).toBe(true);
    expect(a.perms["manage-roles"]).toBe(true);
    // 나머지는 표대로(팀원)
    expect(a.perms.destructive).toBe(false);
  });
});

describe("resolveAdminAccess: 표를 못 읽을 때는 예전 규칙(ADMIN_EMAILS)", () => {
  it("표 없음(0089 적용 전): 관리자는 읽기, 빈칸, 삭제까지 되고 승인과 권한 바꾸기는 슬랙 승인자만", () => {
    const kim = resolve("kim@roam.kr", { state: "missing" });
    expect(kim.source).toBe("fallback");
    expect(kim.fallbackReason).toBe("missing");
    expect(kim.perms).toEqual({ read: true, edit: true, approve: false, destructive: true, "manage-roles": false });
    const ted = resolve("ted@roam.kr", { state: "missing" });
    expect(Object.values(ted.perms).every(Boolean)).toBe(true);
    expect(fallbackNotice(ted)).toContain("ADMIN_EMAILS 기준");
  });

  it("읽기 실패도 같은 규칙으로 열고, 다른 한 줄을 띄워요", () => {
    const a = resolve("ted@roam.kr", { state: "error", message: "timeout" });
    expect(a.fallbackReason).toBe("error");
    expect(a.perms["manage-roles"]).toBe(true);
    expect(fallbackNotice(a)).toContain("읽지 못해서");
  });

  it("표를 읽었으면 알림 줄이 없어요", () => {
    expect(fallbackNotice(resolve("ted@roam.kr", ok(tables())))).toBeNull();
  });

  it("게이트가 꺼진 로컬 개발은 지금처럼 열어요(승인은 슬랙 승인자만)", () => {
    const a = resolve(null, ok(tables()), false);
    expect(a.fallbackReason).toBe("no-gate");
    expect(a.perms.read && a.perms.edit && a.perms.destructive).toBe(true);
    expect(a.perms.approve).toBe(false);
    expect(fallbackNotice(a)).toBeNull();
  });
});

describe("deniedMessage", () => {
  it("해요체로 알려요", () => {
    expect(deniedMessage({ role: "approver" })).toBe("이 화면은 승인자만 볼 수 있어요");
    expect(deniedMessage("destructive")).toContain("삭제, 합치기, 운영 등록");
    for (const k of ["read", "edit", "approve", "destructive", "manage-roles"] as const) expect(deniedMessage(k)).toMatch(/요$/);
  });
});

describe("게이트가 켜졌는데 메일이 비면", () => {
  it("전부 닫아요(예전 규칙으로도 열지 않아요)", () => {
    const a = resolve(null, { state: "missing" });
    expect(a.fallbackReason).toBe("no-email");
    expect(Object.values(a.perms).some(Boolean)).toBe(false);
    expect(judgeAccess(a, "approve", { fallbackAnyAdmin: true }, env).ok).toBe(false);
  });
});

describe("judgeAccess 조건", () => {
  it("slackApprover: 표에서 승인을 켜도 슬랙 승인자 연결이 없으면 막혀요", () => {
    const kim = resolve("kim@roam.kr", ok(tables({ roles: [role("kim@roam.kr", "member")], overrides: [over("kim@roam.kr", "approve", true)] })));
    expect(judgeAccess(kim, "approve", {}, env).ok).toBe(true);
    expect(judgeAccess(kim, "approve", { slackApprover: true }, env)).toEqual({ ok: false, message: SLACK_APPROVER_MESSAGE });
    expect(judgeAccess(resolve("ted@roam.kr", ok(tables())), "approve", { slackApprover: true }, env).ok).toBe(true);
  });

  it("fallbackAnyAdmin: 표가 없으면 관리자 누구나, 표가 있으면 표와 슬랙 연결대로", () => {
    expect(judgeAccess(resolve("kim@roam.kr", { state: "missing" }), "approve", { slackApprover: true, fallbackAnyAdmin: true }, env).ok).toBe(true);
    expect(judgeAccess(resolve("kim@roam.kr", { state: "error", message: "x" }), "approve", { slackApprover: true, fallbackAnyAdmin: true }, env).ok).toBe(true);
    expect(judgeAccess(resolve("kim@roam.kr", ok(tables())), "approve", { slackApprover: true, fallbackAnyAdmin: true }, env).ok).toBe(false);
  });
});
