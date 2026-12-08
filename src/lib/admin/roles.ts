// 관리자 > 설정 > 관리자와 권한: 역할 표(0089, 2026-12-08 PRD 인터뷰 13, 역할 시안 A). 순수, env는 인자로 받는다.
//
// 역할 셋(승인자, 팀원, 대행) 위에 사람마다 권한 한 칸씩 덮어쓴다. 권한 다섯 줄은 지금 설정 화면의 다섯 줄과 같다.
// - 표에 줄이 없는 사람의 역할은 지금 규칙에서 읽는다: 슬랙 승인자와 이어진 관리자면 승인자, 아니면 팀원.
// - 바꾸기는 슬랙 승인자와 이어진 관리자(adminApproverSlackId)만 한다. 이 표의 "권한 바꾸기"만으로는 바꾸지 못한다.
// - 마지막 승인자는 못 뺀다. 자기 자신의 "권한 바꾸기"는 끌 수 없다.
// - 관리자 화면과 API는 이 표로 막는다(lib/admin/access.ts, 2026-12-08_역할-표로-화면-막기.md).
import type { FieldDiffs } from "@/lib/audit/diff";
import type { AdminPermissionKey, AdminPermissionOverride, AdminRoleKey, AdminRoleRow } from "@/lib/types";
import type { Person } from "@/lib/admin/settings";
import { ro } from "@/lib/admin/sales";

export const ROLE_KEYS: AdminRoleKey[] = ["approver", "member", "proxy"];
export const ROLE_LABEL: Record<AdminRoleKey, string> = { approver: "승인자", member: "팀원", proxy: "대행" };

/** 설정 화면의 다섯 줄(lib/admin/settings.ts permissionsOf)과 같은 순서, 같은 이름. */
export const PERMISSIONS: { key: AdminPermissionKey; what: string }[] = [
  { key: "read", what: "읽기와 보고" },
  { key: "edit", what: "빈칸 채우기, 보드 상태 바꾸기" },
  { key: "approve", what: "게시, 발송, 연락 금지 승인" },
  { key: "destructive", what: "삭제, 합치기, 운영 등록" },
  { key: "manage-roles", what: "권한 바꾸기" },
];
export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

/**
 * 역할 기본값(시안 A). 인터뷰 5 규칙: 읽기, 빈칸 채우기, 보드 상태는 승인 없이. 대행(Aside)은 게시 승인 없이(인터뷰 13 질문 4).
 */
export const ROLE_DEFAULTS: Record<AdminRoleKey, Record<AdminPermissionKey, boolean>> = {
  approver: { read: true, edit: true, approve: true, destructive: true, "manage-roles": true },
  member: { read: true, edit: true, approve: false, destructive: false, "manage-roles": false },
  proxy: { read: true, edit: true, approve: false, destructive: false, "manage-roles": false },
};

export interface RoleTables {
  roles: AdminRoleRow[];
  overrides: AdminPermissionOverride[];
}

export interface EffectivePermission {
  key: AdminPermissionKey;
  what: string;
  roleDefault: boolean;
  /** 이 사람에게 덮어쓴 값. 없으면 null. */
  override: boolean | null;
  effective: boolean;
}

export interface EffectiveAccess {
  role: AdminRoleKey;
  /** 역할을 표에서 읽었나, 지금 규칙(승인자 연결)에서 읽었나, 첫 설정(승인자 줄 0개라 관리자를 승인자로)인가. */
  roleFrom: "table" | "default" | "bootstrap";
  permissions: EffectivePermission[];
}

const key = (email: string) => email.trim().toLowerCase();

/** 표에 줄이 없을 때의 역할: 슬랙 승인자와 이어진 관리자면 승인자, 아니면 팀원. */
export const defaultRole = (p: Pick<Person, "approver">): AdminRoleKey => (p.approver ? "approver" : "member");

type Who = Pick<Person, "email" | "approver"> & { admin?: boolean };

/** 보통 규칙의 역할: 표의 줄, 없으면 승인자 연결. */
const normalRole = (p: Who, t: RoleTables): AdminRoleKey => t.roles.find((r) => r.email === key(p.email))?.role ?? defaultRole(p);

/**
 * 첫 설정(헤더 12-08 잠김 막기): 관리자 가운데 보통 규칙으로 승인자인 사람이 한 명도 없나
 * (승인자 역할 줄이 없고, 줄 없는 슬랙 승인자도 없음). 그러면 ADMIN_EMAILS 관리자를 승인자로 본다.
 * 승인자가 한 명이라도 생기면 꺼진다.
 */
export const noApprovers = (people: Who[], t: RoleTables) => !people.some((p) => p.admin && normalRole(p, t) === "approver");

/** bootstrap이 참이면(첫 설정) 관리자는 승인자. 사람 목록이 있으면 accessIn을 쓴다. */
export function effectiveAccess(p: Who, t: RoleTables, bootstrap = false): EffectiveAccess {
  const row = t.roles.find((r) => r.email === key(p.email));
  const boot = bootstrap && !!p.admin;
  const role = boot ? "approver" : normalRole(p, t);
  const permissions = PERMISSIONS.map(({ key: k, what }) => {
    const o = t.overrides.find((x) => x.email === key(p.email) && x.permission === k);
    const roleDefault = ROLE_DEFAULTS[role][k];
    return { key: k, what, roleDefault, override: o ? o.allow : null, effective: o ? o.allow : roleDefault };
  });
  return { role, roleFrom: boot ? "bootstrap" : row ? "table" : "default", permissions };
}

/** 사람 목록까지 보고 정한 실제 권한(첫 설정 규칙 포함). */
export const accessIn = (p: Who, people: Who[], t: RoleTables) => effectiveAccess(p, t, noApprovers(people, t));

/** 사람 하나의 바꿀 수 있는 상태: 표의 역할(없으면 null)과 권한마다 덮어쓴 값(없으면 null). change_log에 남기는 값도 이것이다. */
export interface PersonRoleState {
  role: AdminRoleKey | null;
  perms: Record<AdminPermissionKey, boolean | null>;
}

export function personState(email: string, t: RoleTables): PersonRoleState {
  const k = key(email);
  const perms = Object.fromEntries(
    PERMISSION_KEYS.map((pk) => [pk, t.overrides.find((o) => o.email === k && o.permission === pk)?.allow ?? null]),
  ) as PersonRoleState["perms"];
  return { role: t.roles.find((r) => r.email === k)?.role ?? null, perms };
}

export type RoleChange =
  | { type: "role"; role: AdminRoleKey }
  | { type: "permission"; permission: AdminPermissionKey; allow: boolean }
  | { type: "reset" };

/** 한 사람의 바뀐 상태를 표에 맞춰 넣은 새 표(계산용). */
function applyState(t: RoleTables, email: string, s: PersonRoleState): RoleTables {
  const k = key(email);
  const roles = t.roles.filter((r) => r.email !== k);
  if (s.role) roles.push({ email: k, role: s.role, updatedBy: null, updatedAt: "" });
  const overrides = t.overrides.filter((o) => o.email !== k);
  for (const pk of PERMISSION_KEYS) {
    const v = s.perms[pk];
    if (v !== null) overrides.push({ email: k, permission: pk, allow: v, setBy: null, setAt: "" });
  }
  return { roles, overrides };
}

/** 승인자 수: 보통 규칙으로 역할이 승인자이고 "권한 바꾸기"가 켜진 관리자(첫 설정 규칙은 세지 않는다). */
export function approverCount(people: Pick<Person, "email" | "approver" | "admin">[], t: RoleTables): number {
  return people.filter((p) => {
    if (!p.admin) return false;
    const a = effectiveAccess(p, t);
    return a.role === "approver" && a.permissions.find((x) => x.key === "manage-roles")!.effective;
  }).length;
}

export type RolePlan =
  | { ok: true; next: PersonRoleState; diffs: FieldDiffs; reason: string }
  | { ok: false; status: 403 | 409; reason: string };

/**
 * 바꾸기 계획(바꿀 사람의 새 상태와 change_log 줄). 막는 것:
 * - 바꾸는 사람이 승인자가 아니면 403(슬랙 승인자와 이어진 관리자만, 다른 승인 화면과 같은 기준).
 * - 바꾸고 나서 승인자가 한 명도 안 남으면 409(마지막 승인자).
 * - 바꾸는 사람이 자기 "권한 바꾸기"를 끄게 되면 409(역할을 바꿔 꺼지는 것도 같다).
 * 덮어쓴 값이 역할 기본값과 같아지면 덮어쓰기를 지운다(표에 의미 없는 줄을 남기지 않게).
 */
export function planRoleChange(input: {
  actor: string | null;
  actorIsApprover: boolean;
  target: Pick<Person, "email" | "approver" | "admin">;
  people: Pick<Person, "email" | "approver" | "admin">[];
  tables: RoleTables;
  next?: PersonRoleState;
  change?: RoleChange;
}): RolePlan {
  const { actor, actorIsApprover, target, people, tables } = input;
  if (!actor || !actorIsApprover)
    return { ok: false, status: 403, reason: "권한은 슬랙 승인자와 이어진 관리자만 바꿀 수 있어요(ADMIN_SLACK_USER_IDS)" };
  const before = personState(target.email, tables);
  let next: PersonRoleState;
  if (input.next) next = input.next;
  else if (input.change?.type === "role") next = { ...before, role: input.change.role };
  else if (input.change?.type === "permission") {
    const role = before.role ?? defaultRole(target);
    const v = input.change.allow === ROLE_DEFAULTS[role][input.change.permission] ? null : input.change.allow;
    next = { ...before, perms: { ...before.perms, [input.change.permission]: v } };
  } else if (input.change?.type === "reset") next = { ...before, perms: Object.fromEntries(PERMISSION_KEYS.map((k) => [k, null])) as PersonRoleState["perms"] };
  else return { ok: false, status: 409, reason: "무엇을 바꿀지 없어요" };

  const diffs: FieldDiffs = {};
  if (before.role !== next.role) diffs.role = { before: before.role, after: next.role };
  for (const k of PERMISSION_KEYS) if (before.perms[k] !== next.perms[k]) diffs[`perm:${k}`] = { before: before.perms[k], after: next.perms[k] };
  if (Object.keys(diffs).length === 0) return { ok: false, status: 409, reason: "바뀌는 게 없어요" };

  const after = applyState(tables, target.email, next);
  if (key(target.email) === key(actor)) {
    const mine = accessIn(target, people, after).permissions.find((x) => x.key === "manage-roles")!;
    if (!mine.effective) return { ok: false, status: 409, reason: "자기 자신의 권한 바꾸기는 끌 수 없어요" };
  } else {
    // 다른 사람을 바꿨는데 내 "권한 바꾸기"가 꺼지는 경우(첫 설정에서 남을 먼저 승인자로 정하면 첫 설정 규칙이 꺼진다).
    const me = people.find((p) => p.email === key(actor));
    const manage = (t: RoleTables) => !!me && accessIn(me, people, t).permissions.find((x) => x.key === "manage-roles")!.effective;
    if (me && manage(tables) && !manage(after))
      return { ok: false, status: 409, reason: "이렇게 바꾸면 내 권한 바꾸기가 꺼져요. 먼저 내 역할을 승인자로 정해 주세요" };
  }
  if (approverCount(people, tables) > 0 && approverCount(people, after) === 0)
    return { ok: false, status: 409, reason: "마지막 승인자라 뺄 수 없어요. 다른 사람을 먼저 승인자로 두세요" };

  return { ok: true, next, diffs, reason: describe(input.change, diffs) };
}

function describe(change: RoleChange | undefined, diffs: FieldDiffs): string {
  if (change?.type === "role") return `역할을 ${ro(ROLE_LABEL[change.role])}`;
  if (change?.type === "permission") {
    const what = PERMISSIONS.find((p) => p.key === change.permission)!.what;
    return `"${what}" ${change.allow ? "켬" : "끔"}`;
  }
  if (change?.type === "reset") return "역할 기본값으로 돌리기";
  return Object.keys(diffs).length ? "되돌리기" : "";
}

/** 변경 이력 줄(entity admin_role)을 되돌릴 새 상태. 그 뒤에 같은 칸이 또 바뀌었으면 null. */
export function undoState(current: PersonRoleState, diffs: FieldDiffs): PersonRoleState | null {
  const next: PersonRoleState = { role: current.role, perms: { ...current.perms } };
  for (const [field, d] of Object.entries(diffs)) {
    if (field === "role") {
      if ((current.role ?? null) !== (d.after ?? null)) return null;
      next.role = (d.before ?? null) as AdminRoleKey | null;
    } else if (field.startsWith("perm:") && PERMISSION_KEYS.includes(field.slice(5) as AdminPermissionKey)) {
      const pk = field.slice(5) as AdminPermissionKey;
      if ((current.perms[pk] ?? null) !== (d.after ?? null)) return null;
      next.perms[pk] = (d.before ?? null) as boolean | null;
    } else return null;
  }
  return next;
}
