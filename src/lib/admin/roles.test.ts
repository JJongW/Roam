// 역할 표(0089) 규칙: 승인자만, 마지막 승인자, 자기 "권한 바꾸기", 덮어쓰기 정리, 되돌리기 상태.
import { describe, expect, it } from "vitest";
import { approverCount, effectiveAccess, firstSetup, personState, planRoleChange, undoState, type RoleTables } from "./roles";

const ted = { email: "ted@roam.kr", approver: true, admin: true };
const kim = { email: "kim@roam.kr", approver: true, admin: true };
const pal = { email: "pal@roam.kr", approver: false, admin: true };
const empty: RoleTables = { roles: [], overrides: [] };

describe("effectiveAccess", () => {
  it("표에 줄이 없으면 지금 규칙으로 역할을 읽는다", () => {
    expect(effectiveAccess(ted, empty)).toMatchObject({ role: "approver", roleFrom: "default" });
    const a = effectiveAccess(pal, empty);
    expect(a.role).toBe("member");
    expect(a.permissions.find((p) => p.key === "approve")!.effective).toBe(false);
  });
  it("덮어쓴 칸이 역할 기본값을 이긴다", () => {
    const t: RoleTables = { roles: [], overrides: [{ email: "pal@roam.kr", permission: "approve", allow: true, setBy: null, setAt: "" }] };
    const p = effectiveAccess(pal, t).permissions.find((x) => x.key === "approve")!;
    expect(p).toMatchObject({ roleDefault: false, override: true, effective: true });
  });
});

describe("planRoleChange", () => {
  const people = [ted, kim, pal];
  it("승인자가 아니면 403", () => {
    const r = planRoleChange({ actor: "pal@roam.kr", actorIsApprover: false, target: pal, people, tables: empty, change: { type: "role", role: "approver" } });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });
  it("자기 권한 바꾸기는 끌 수 없다(스위치도, 역할로도)", () => {
    const off = planRoleChange({ actor: "ted@roam.kr", actorIsApprover: true, target: ted, people, tables: empty, change: { type: "permission", permission: "manage-roles", allow: false } });
    expect(off).toMatchObject({ ok: false, status: 409 });
    const role = planRoleChange({ actor: "ted@roam.kr", actorIsApprover: true, target: ted, people, tables: empty, change: { type: "role", role: "member" } });
    expect(role).toMatchObject({ ok: false, status: 409 });
  });
  it("마지막 승인자는 뺄 수 없다", () => {
    const t: RoleTables = { roles: [{ email: "kim@roam.kr", role: "member", updatedBy: null, updatedAt: "" }], overrides: [] };
    expect(approverCount(people, t)).toBe(1);
    const r = planRoleChange({ actor: "kim@roam.kr", actorIsApprover: true, target: ted, people, tables: t, change: { type: "role", role: "member" } });
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.reason).toContain("마지막 승인자");
  });
  it("역할 기본값과 같은 값으로 켜면 덮어쓰기를 지운다", () => {
    const t: RoleTables = { roles: [], overrides: [{ email: "pal@roam.kr", permission: "approve", allow: true, setBy: null, setAt: "" }] };
    const r = planRoleChange({ actor: "ted@roam.kr", actorIsApprover: true, target: pal, people, tables: t, change: { type: "permission", permission: "approve", allow: false } });
    expect(r.ok && r.next.perms.approve).toBeNull();
    expect(r.ok && r.diffs).toEqual({ "perm:approve": { before: true, after: null } });
  });
  it("바뀌는 게 없으면 409", () => {
    const r = planRoleChange({ actor: "ted@roam.kr", actorIsApprover: true, target: pal, people, tables: empty, change: { type: "reset" } });
    expect(r).toMatchObject({ ok: false, status: 409 });
  });
});

describe("undoState", () => {
  it("지금 값이 그 줄의 후일 때만 전으로", () => {
    const cur = personState("pal@roam.kr", { roles: [{ email: "pal@roam.kr", role: "proxy", updatedBy: null, updatedAt: "" }], overrides: [] });
    expect(undoState(cur, { role: { before: null, after: "proxy" } })?.role).toBeNull();
    expect(undoState(cur, { role: { before: null, after: "approver" } })).toBeNull();
  });
});

describe("첫 설정(firstSetup)과 내 권한 바꾸기", () => {
  const role = (email: string, r: "approver" | "member" | "proxy") => ({ email, role: r, updatedBy: null, updatedAt: "" });
  it("승인자 줄 0개이고 슬랙 승인자도 0명일 때만이에요", () => {
    expect(firstSetup({ roles: [role("kim@roam.kr", "member")], overrides: [] }, false)).toBe(true);
    expect(firstSetup({ roles: [role("kim@roam.kr", "member")], overrides: [] }, true)).toBe(false);
    expect(firstSetup({ roles: [role("kim@roam.kr", "approver")], overrides: [] }, false)).toBe(false);
  });
  it("줄 있는 관리자는 첫 설정에서도 그 줄을 따라요(대행이 승인자가 되지 않아요)", () => {
    const t: RoleTables = { roles: [role("pal@roam.kr", "proxy")], overrides: [] };
    expect(effectiveAccess({ ...pal, approver: true }, t).role).toBe("proxy");
  });
  it("다른 사람을 바꿔도 내 권한 바꾸기가 그대로면 돼요", () => {
    const people = [ted, kim, pal];
    const t: RoleTables = { roles: [role("kim@roam.kr", "approver")], overrides: [] };
    // ted는 줄 없는 승인자. kim을 바꿔도 ted는 그대로라 막히지 않는다.
    expect(planRoleChange({ actor: "ted@roam.kr", actorIsApprover: true, target: kim, people, tables: t, change: { type: "role", role: "member" } }).ok).toBe(true);
  });
});
