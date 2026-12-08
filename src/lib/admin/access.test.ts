// 역할 표로 실제로 막기(2026-12-08 PRD 인터뷰 13): 승인자, 팀원, 대행, 덮어쓰기, 표 없음, 읽기 실패, 잠김 막기,
// 슬랙 승인자 0명, 승인자 줄 0개(첫 설정), 승인자가 한 명 생긴 뒤.
import { describe, expect, it } from "vitest";
import type { AdminPermissionKey } from "@/lib/types";
import { accessNotices, deniedMessage, hasAccess, judgeAccess, resolveAdminAccess, SLACK_APPROVER_MESSAGE } from "./access";
import { APPROVAL_PAUSED_NOTICE, NO_SLACK_APPROVER_NOTICE } from "./approver";
import type { RoleTables } from "./roles";

const ALLOW = ["ted@roam.kr", "kim@roam.kr", "aside@roam.kr"];
const SLACK = { SLACK_APPROVER_USER_IDS: "UTED", ADMIN_SLACK_USER_IDS: "ted@roam.kr:UTED" };
const role = (email: string, r: "approver" | "member" | "proxy") => ({ email, role: r, updatedBy: null, updatedAt: "" });
const over = (email: string, permission: AdminPermissionKey, allow: boolean) => ({ email, permission, allow, setBy: null, setAt: "" });
/** 승인자 줄(Ted)이 하나 있는 표. 첫 설정 규칙이 꺼진 보통 상태. */
const tables = (t: Partial<RoleTables> = {}): RoleTables => ({ roles: [role("ted@roam.kr", "approver"), ...(t.roles ?? [])], overrides: t.overrides ?? [] });
const ok = (t: RoleTables) => ({ state: "ok" as const, tables: t });
type Load = Parameters<typeof resolveAdminAccess>[0]["load"];
const resolve = (email: string | null, load: Load, gateActive = true, env: Record<string, string | undefined> = SLACK) =>
  resolveAdminAccess({ email, allowlist: ALLOW, gateActive, load, env });

describe("resolveAdminAccess: 표를 읽었을 때", () => {
  it("승인자는 다섯 줄 다 돼요", () => {
    const a = resolve("ted@roam.kr", ok(tables()));
    expect(a.source).toBe("table");
    expect(a.role).toBe("approver");
    expect(Object.values(a.perms).every(Boolean)).toBe(true);
    expect(hasAccess(a, { role: "approver" })).toBe(true);
  });

  it("표에 줄이 없어도 슬랙 승인자는 승인자, 나머지 관리자는 팀원", () => {
    const t = { roles: [role("aside@roam.kr", "approver")], overrides: [] };
    expect(resolve("ted@roam.kr", ok(t)).role).toBe("approver");
    expect(resolve("kim@roam.kr", ok(t)).role).toBe("member");
  });

  it("팀원은 읽기와 빈칸 채우기만, 승인과 삭제와 권한 바꾸기는 막혀요", () => {
    const a = resolve("kim@roam.kr", ok(tables({ roles: [role("kim@roam.kr", "member")] })));
    expect(a.role).toBe("member");
    expect(a.perms).toEqual({ read: true, edit: true, approve: false, destructive: false, "manage-roles": false });
    expect(hasAccess(a, { role: "approver" })).toBe(false);
  });

  it("대행은 게시 승인 없이 읽기와 빈칸 채우기만 해요", () => {
    const a = resolve("aside@roam.kr", ok(tables({ roles: [role("aside@roam.kr", "proxy")] })));
    expect(a.role).toBe("proxy");
    expect(a.perms).toEqual({ read: true, edit: true, approve: false, destructive: false, "manage-roles": false });
  });

  it("사람마다 덮어쓴 값이 역할 기본값을 이겨요", () => {
    const t = tables({
      roles: [role("kim@roam.kr", "member"), role("aside@roam.kr", "proxy")],
      overrides: [over("kim@roam.kr", "destructive", true), over("aside@roam.kr", "read", false)],
    });
    expect(resolve("kim@roam.kr", ok(t)).perms.destructive).toBe(true);
    expect(resolve("aside@roam.kr", ok(t)).perms.read).toBe(false);
  });

  it("메일 대소문자는 가리지 않아요", () => {
    expect(resolve("KIM@Roam.kr", ok(tables({ roles: [role("kim@roam.kr", "proxy")] }))).role).toBe("proxy");
  });

  it("잠김 막기: 슬랙 승인자는 표가 읽기와 권한 바꾸기를 꺼도 둘 다 남아요", () => {
    const t: RoleTables = {
      roles: [role("ted@roam.kr", "member"), role("aside@roam.kr", "approver")],
      overrides: [over("ted@roam.kr", "read", false), over("ted@roam.kr", "manage-roles", false)],
    };
    const a = resolve("ted@roam.kr", ok(t));
    expect(a.perms.read).toBe(true);
    expect(a.perms["manage-roles"]).toBe(true);
    expect(a.perms.destructive).toBe(false);
  });
});

describe("첫 설정(승인자 역할 줄 0개이고 슬랙에 이어진 관리자 0명)", () => {
  const NO_SLACK = {};

  it("줄 없는 관리자는 승인자, 줄 있는 관리자(팀원, 대행)는 그 줄을 따라요. 화면 맨 위에 한 줄", () => {
    const t: RoleTables = { roles: [role("kim@roam.kr", "member"), role("aside@roam.kr", "proxy")], overrides: [] };
    const ted = resolve("ted@roam.kr", ok(t), true, NO_SLACK);
    expect(ted.bootstrap).toBe(true);
    expect(ted.role).toBe("approver");
    expect(ted.perms.destructive && ted.perms.approve).toBe(true);
    expect(accessNotices(ted).some((n) => n.includes("승인자가 아직 없고"))).toBe(true);
    const kim = resolve("kim@roam.kr", ok(t), true, NO_SLACK);
    expect(kim.role).toBe("member");
    expect(kim.perms.destructive).toBe(false);
    const aside = resolve("aside@roam.kr", ok(t), true, NO_SLACK);
    expect(aside.role).toBe("proxy");
    expect(hasAccess(aside, { role: "approver" })).toBe(false);
  });

  it("검증 댓글의 경우: 슬랙에 이어진 Ted가 팀원 줄을 가져도 첫 설정이 아니고, 대행과 팀원은 승인자가 되지 않아요", () => {
    const t: RoleTables = { roles: [role("ted@roam.kr", "member"), role("kim@roam.kr", "member"), role("aside@roam.kr", "proxy")], overrides: [] };
    const kim = resolve("kim@roam.kr", ok(t));
    expect(kim.bootstrap).toBe(false);
    expect(kim.role).toBe("member");
    expect(kim.perms.destructive).toBe(false);
    const aside = resolve("aside@roam.kr", ok(t));
    expect(aside.role).toBe("proxy");
    expect(hasAccess(aside, { role: "approver" })).toBe(false);
    // Ted는 팀원 줄이지만 슬랙 승인자라 잠김 막기로 읽기와 권한 바꾸기는 남아요(되돌릴 수 있게).
    const ted = resolve("ted@roam.kr", ok(t));
    expect(ted.role).toBe("member");
    expect(ted.perms["manage-roles"] && ted.perms.read).toBe(true);
    expect(ted.perms.destructive).toBe(false);
    expect(accessNotices(ted)).toEqual([]);
  });

  it("표가 비어도 슬랙에 이어진 관리자가 있으면 첫 설정이 아니에요", () => {
    const kim = resolve("kim@roam.kr", ok({ roles: [], overrides: [] }));
    expect(kim.bootstrap).toBe(false);
    expect(kim.role).toBe("member");
    expect(resolve("ted@roam.kr", ok({ roles: [], overrides: [] })).role).toBe("approver");
  });

  it("관리자 목록 밖 사람은 승인자로 보지 않아요", () => {
    expect(resolve("stranger@roam.kr", ok({ roles: [], overrides: [] }), true, NO_SLACK).role).toBe("member");
  });

  it("승인자 줄이 한 줄 생기면 이 규칙은 꺼져요", () => {
    const t: RoleTables = { roles: [role("aside@roam.kr", "approver")], overrides: [] };
    const kim = resolve("kim@roam.kr", ok(t), true, NO_SLACK);
    expect(kim.bootstrap).toBe(false);
    expect(accessNotices(kim).some((n) => n.includes("승인자가 아직 없고"))).toBe(false);
  });
});

describe("슬랙 승인자가 0명", () => {
  for (const [name, env] of [
    ["env 없음", {}],
    ["빈 값", { SLACK_APPROVER_USER_IDS: "", ADMIN_SLACK_USER_IDS: "" }],
    ["서로 안 이어짐", { SLACK_APPROVER_USER_IDS: "UOTHER", ADMIN_SLACK_USER_IDS: "ted@roam.kr:UTED" }],
  ] as const) {
    it(`${name}: 관리자 누구나 슬랙 승인자로 보고, 맨 위에 한 줄`, () => {
      const kim = resolve("kim@roam.kr", { state: "missing" }, true, env);
      expect(kim.noSlack).toBe(true);
      expect(kim.slackApprover).toBe(true);
      expect(kim.perms.approve && kim.perms["manage-roles"]).toBe(true);
      expect(judgeAccess(kim, "approve", { slackApprover: true }).ok).toBe(true);
      expect(hasAccess(kim, { role: "approver" })).toBe(true);
      // 표 없음이면 표 없음 줄에 합쳐 한 줄, 표를 읽었으면 슬랙 0명 줄.
      expect(accessNotices(kim)).toHaveLength(1);
      expect(accessNotices(kim)[0]).toContain("관리자 누구나 승인할 수 있어요");
      expect(accessNotices(resolve("kim@roam.kr", ok(tables()), true, env))).toContain(NO_SLACK_APPROVER_NOTICE);
    });
  }

  it("표가 있어도(줄 없음) Ted는 승인자예요. 0089 적용 뒤 잠기지 않아요", () => {
    const ted = resolve("ted@roam.kr", ok({ roles: [role("kim@roam.kr", "approver")], overrides: [] }), true, {});
    expect(ted.role).toBe("approver");
    expect(ted.perms["manage-roles"]).toBe(true);
  });

  it("관리자 목록 밖 사람은 열지 않아요", () => {
    expect(resolve("stranger@roam.kr", { state: "missing" }, true, {}).slackApprover).toBe(false);
  });
  // #297 검증: 슬랙 0명이면 관리자 모두가 "슬랙 승인자"라 팀원과 대행도 권한 바꾸기가 켜졌다(권한 상승).
  it("팀원이나 대행 줄이 있으면 승인과 권한 바꾸기가 꺼져요(잠김 막기는 실제 슬랙 연결자만)", () => {
    const t = ok(tables({ roles: [role("kim@roam.kr", "member"), role("aside@roam.kr", "proxy")] }));
    for (const email of ["kim@roam.kr", "aside@roam.kr"]) {
      const a = resolve(email, t, true, {});
      expect(a.slackApprover).toBe(false);
      expect(a.perms["manage-roles"]).toBe(false);
      expect(a.perms.approve).toBe(false);
      expect(judgeAccess(a, "manage-roles").ok).toBe(false);
      expect(judgeAccess(a, "approve", { slackApprover: true }).ok).toBe(false);
    }
  });

  it("줄 없는 관리자와 승인자 줄은 그대로 승인자예요(잠김 없음)", () => {
    const t = ok(tables({ roles: [role("kim@roam.kr", "member")] }));
    const ted = resolve("ted@roam.kr", t, true, {});
    const aside = resolve("aside@roam.kr", t, true, {});
    for (const a of [ted, aside]) {
      expect(a.slackApprover).toBe(true);
      expect(a.perms["manage-roles"] && a.perms.approve && a.perms.read).toBe(true);
    }
  });

  it("슬랙이 설정돼 있으면 잠김 막기는 슬랙 연결자에게만, 승인자 줄이어도 슬랙 없으면 승인 확인은 못 지나요", () => {
    const t = ok(tables({ roles: [role("kim@roam.kr", "approver")], overrides: [over("ted@roam.kr", "manage-roles", false)] }));
    expect(resolve("ted@roam.kr", t).perms["manage-roles"]).toBe(true);
    const kim = resolve("kim@roam.kr", t);
    expect(kim.perms["manage-roles"]).toBe(true);
    expect(kim.slackApprover).toBe(false);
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
    expect(accessNotices(ted)[0]).toContain("ADMIN_EMAILS 기준");
  });

  it("읽기 실패도 같은 규칙으로 열고, 다른 한 줄을 띄워요", () => {
    const a = resolve("ted@roam.kr", { state: "error", message: "timeout" });
    expect(a.fallbackReason).toBe("error");
    expect(a.perms["manage-roles"]).toBe(true);
    expect(accessNotices(a)[0]).toContain("읽지 못해서");
  });

  it("표를 읽었고 슬랙 승인자도 있으면 알림 줄이 없어요", () => {
    expect(accessNotices(resolve("ted@roam.kr", ok(tables())))).toEqual([]);
  });

  it("게이트가 꺼진 로컬 개발은 지금처럼 열어요(승인은 슬랙 승인자만)", () => {
    const a = resolve(null, ok(tables()), false);
    expect(a.fallbackReason).toBe("no-gate");
    expect(a.perms.read && a.perms.edit && a.perms.destructive).toBe(true);
    expect(a.perms.approve).toBe(false);
    expect(accessNotices(a)).toEqual([]);
  });
});

describe("게이트가 켜졌는데 메일이 비면", () => {
  it("전부 닫아요(예전 규칙으로도 열지 않아요)", () => {
    const a = resolve(null, { state: "missing" });
    expect(a.fallbackReason).toBe("no-email");
    expect(Object.values(a.perms).some(Boolean)).toBe(false);
    expect(judgeAccess(a, "approve", { fallbackAnyAdmin: true }).ok).toBe(false);
  });
});

describe("judgeAccess 조건", () => {
  it("slackApprover: 표에서 승인을 켜도 슬랙 승인자 연결이 없으면 막혀요", () => {
    const kim = resolve("kim@roam.kr", ok(tables({ roles: [role("kim@roam.kr", "member")], overrides: [over("kim@roam.kr", "approve", true)] })));
    expect(judgeAccess(kim, "approve").ok).toBe(true);
    expect(judgeAccess(kim, "approve", { slackApprover: true })).toEqual({ ok: false, message: SLACK_APPROVER_MESSAGE });
    expect(judgeAccess(resolve("ted@roam.kr", ok(tables())), "approve", { slackApprover: true }).ok).toBe(true);
  });

  it("fallbackAnyAdmin: 표가 아직 없을 때(missing)만 관리자 누구나. 읽기 실패(error)엔 열지 않아요", () => {
    const opts = { slackApprover: true, fallbackAnyAdmin: true };
    expect(judgeAccess(resolve("kim@roam.kr", { state: "missing" }), "approve", opts).ok).toBe(true);
    expect(judgeAccess(resolve("kim@roam.kr", { state: "error", message: "x" }), "approve", opts).ok).toBe(false);
    expect(judgeAccess(resolve("ted@roam.kr", { state: "error", message: "x" }), "approve", opts).ok).toBe(true);
    expect(judgeAccess(resolve("kim@roam.kr", ok(tables())), "approve", opts).ok).toBe(false);
  });
});

describe("deniedMessage", () => {
  it("해요체로 알려요", () => {
    expect(deniedMessage({ role: "approver" })).toBe("이 화면은 승인자만 볼 수 있어요");
    expect(deniedMessage("destructive")).toContain("삭제, 합치기, 운영 등록");
    for (const k of ["read", "edit", "approve", "destructive", "manage-roles"] as const) expect(deniedMessage(k)).toMatch(/요$/);
  });
});

// Ted 12-08: 슬랙 승인자 0명 + 역할 표 못 읽음(error)이면 승인을 멈춘다. 읽기 화면은 막지 않는다.
describe("슬랙 0명 + 역할 표 읽기 실패", () => {
  const err = { state: "error" as const, message: "fetch failed" };
  it("아무도 승인과 권한 바꾸기를 못 지나가고, 맨 위에 한 줄", () => {
    for (const email of ["ted@roam.kr", "kim@roam.kr"]) {
      const a = resolve(email, err, true, {});
      expect(a.slackApprover).toBe(false);
      expect(a.perms.approve || a.perms["manage-roles"]).toBe(false);
      expect(judgeAccess(a, "approve", { slackApprover: true }).ok).toBe(false);
      expect(judgeAccess(a, "manage-roles").ok).toBe(false);
      expect(judgeAccess(a, "read").ok && judgeAccess(a, "edit").ok).toBe(true);
      // 멈춤 줄 하나만, 읽기는 열려 있다고 같은 줄에(ADMIN_EMAILS로 열었다는 줄과 엇갈리지 않게).
      expect(accessNotices(a)).toEqual([`${APPROVAL_PAUSED_NOTICE}. 읽기 화면은 그대로 열려 있어요`]);
    }
  });
  it("표가 아직 없으면(missing) 예전대로 관리자 누구나 승인돼요", () => {
    const a = resolve("kim@roam.kr", { state: "missing" }, true, {});
    expect(a.slackApprover && a.perms.approve && a.perms["manage-roles"]).toBe(true);
    expect(accessNotices(a)).not.toContain(APPROVAL_PAUSED_NOTICE);
    expect(accessNotices(a)).toEqual(["역할 표(0089)가 아직 운영에 없어서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 슬랙 승인자가 없어서 관리자 누구나 승인할 수 있어요"]);
  });
  it("슬랙 연결자는 표를 못 읽어도 그대로 승인돼요", () => {
    const ted = resolve("ted@roam.kr", err);
    expect(ted.slackApprover && ted.perms.approve && ted.perms["manage-roles"]).toBe(true);
    expect(accessNotices(ted).some((l) => l.startsWith(APPROVAL_PAUSED_NOTICE))).toBe(false);
    expect(accessNotices(ted)[0]).toContain("ADMIN_EMAILS 기준으로 열어 두었어요");
  });
});
