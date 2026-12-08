// 역할 표 쓰기(0089). 설정 화면의 역할 고르기, 권한 스위치, 기본값으로 돌리기와 변경 이력 되돌리기가 이 함수를 지난다.
// 규칙은 lib/admin/roles.ts(순수). 쓸 때마다 change_log(entity admin_role, 열쇠는 메일)에 한 줄 남긴다.
import type { Repository } from "@/lib/repositories/types";
import { isMissingTableError } from "@/lib/repositories/errors";
import { APPROVAL_PAUSED_NOTICE, TABLE_UNREADABLE, isApproverAdmin, mayPassApproverCheck, passesApproverCheck } from "@/lib/admin/approver";
import { buildPeople, type Person } from "@/lib/admin/settings";
import { PERMISSION_KEYS, personState, planRoleChange, type PersonRoleState, type RoleChange, type RoleTables, effectiveAccess } from "./roles";

type Env = Record<string, string | undefined>;

export const MISSING_0089 = "역할 표(0089)가 아직 운영에 없어서 바꾸지 못했어요. 0089를 적용하면 여기서 바꿀 수 있어요";

export type RoleTablesLoad = { state: "ok"; tables: RoleTables } | { state: "missing" } | { state: "error"; message: string };

/** 역할 표 읽기. 표가 없으면 missing(지금처럼 읽기 전용), 그 밖의 실패는 error. 던지지 않는다. */
export async function loadRoleTables(repo: Repository): Promise<RoleTablesLoad> {
  try {
    const [roles, overrides] = await Promise.all([repo.listAdminRoles(), repo.listAdminPermissionOverrides()]);
    return { state: "ok", tables: { roles, overrides } };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error("[admin/roles] 역할 표 읽기 실패", e);
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

export type RoleWrite = { ok: true; state: PersonRoleState } | { ok: false; status: 403 | 404 | 409 | 503; reason: string };

/** 메일 하나의 사람 모양. 관리자 목록에서 빠진 사람(되돌리기 대상)도 만든다. */
function personOf(email: string, people: Person[], allowlist: string[], env: Env): Pick<Person, "email" | "approver" | "admin"> {
  const e = email.trim().toLowerCase();
  return (
    people.find((p) => p.email === e) ?? {
      email: e,
      admin: allowlist.map((x) => x.trim().toLowerCase()).includes(e),
      approver: isApproverAdmin(e, allowlist, env),
    }
  );
}

/** 상태를 표에 쓴다(바뀐 칸만). */
async function writeState(repo: Repository, email: string, before: PersonRoleState, next: PersonRoleState, actor: string): Promise<void> {
  if (before.role !== next.role) await repo.setAdminRole(email, next.role, actor);
  for (const k of PERMISSION_KEYS) if (before.perms[k] !== next.perms[k]) await repo.setAdminPermissionOverride(email, k, next.perms[k], actor);
}

/**
 * 한 사람의 역할이나 권한을 바꾼다. change나 next(되돌리기) 중 하나를 준다.
 * 승인자가 아니면 403, 마지막 승인자와 자기 "권한 바꾸기" 끄기는 409, 표가 없으면 503.
 */
export async function changeRole(
  repo: Repository,
  input: {
    actor: string | null;
    email: string;
    change?: RoleChange;
    next?: PersonRoleState;
    reasonPrefix?: string;
    allowlist: string[];
    env: Env;
  },
): Promise<RoleWrite> {
  const { actor, env, allowlist } = input;
  // 승인자 확인은 표를 읽기 전에 한다(표가 없어도 403이 먼저).
  if (!actor || !mayPassApproverCheck(actor, allowlist, env)) return { ok: false, status: 403, reason: "권한은 승인자만 바꿀 수 있어요(슬랙 승인자가 설정돼 있으면 슬랙 승인자와 이어진 관리자만)" };
  const load = await loadRoleTables(repo);
  if (load.state === "missing") return { ok: false, status: 503, reason: MISSING_0089 };
  if (load.state === "error") {
    // 슬랙 0명 + 표 못 읽음이면 승인자를 알 수 없어 멈춘다(403, Ted 12-08). 슬랙 연결자는 예전처럼 오류.
    if (!passesApproverCheck(actor, allowlist, env, TABLE_UNREADABLE)) return { ok: false, status: 403, reason: APPROVAL_PAUSED_NOTICE };
    throw new Error(load.message);
  }
  const people = buildPeople(allowlist, env);
  const target = personOf(input.email, people, allowlist, env);
  // 표를 읽은 뒤 다시 본다(#297 검증): 슬랙 0명이면 표의 실효 역할이 승인자인 관리자만. 팀원과 대행은 자기를 올리지 못한다.
  const actorRole = effectiveAccess(personOf(actor, people, allowlist, env), load.tables).role;
  const actorIsApprover = passesApproverCheck(actor, allowlist, env, actorRole);
  const plan = planRoleChange({ actor, actorIsApprover, target, people, tables: load.tables, change: input.change, next: input.next });
  if (!plan.ok) return { ok: false, status: plan.status, reason: plan.reason };
  const before = personState(target.email, load.tables);
  try {
    await writeState(repo, target.email, before, plan.next, actor);
  } catch (e) {
    if (isMissingTableError(e)) return { ok: false, status: 503, reason: MISSING_0089 };
    throw e;
  }
  await repo.recordChange({
    entity: "admin_role",
    entityId: target.email,
    source: "admin",
    actor,
    reason: `${input.reasonPrefix ?? ""}${plan.reason}`,
    fieldDiffs: plan.diffs,
  });
  return { ok: true, state: plan.next };
}
