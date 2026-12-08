// 관리자 권한 판정(2026-12-08 PRD 인터뷰 13 "역할 표로 실제 화면 막기"). 순수, env와 표 읽기 결과는 인자로 받는다.
//
// 들어오는 문은 그대로 ADMIN_EMAILS(isAdminAuthed)다. 이 파일은 들어온 사람이 무엇을 할 수 있는지만 정한다.
// - 역할 표(0089)를 읽었으면 표대로: 역할 기본값 위에 사람마다 덮어쓴 값(lib/admin/roles.ts effectiveAccess).
// - 표가 없거나(0089 적용 전) 읽기에 실패하면 예전 규칙으로 돌아간다(fallback). 화면 위에 한 줄로 알린다.
//   예전 규칙: 관리자면 읽기, 빈칸 채우기, 삭제와 운영 등록까지 돼요. 승인과 권한 바꾸기는 슬랙 승인자와 이어진 관리자만.
// - 슬랙 승인자 기준은 approver.ts 한 곳: 기본 역할은 isApproverAdmin, 누를 수 있는지는 passesApproverCheck(슬랙 0명이면 표의 실효 역할이 승인자인 관리자).
// - 첫 설정: 승인자 역할 줄 0개이고 슬랙에 이어진 관리자 0명(roles.ts firstSetup). 줄 없는 관리자는 승인자, 줄 있는 관리자는 그 줄. 화면 맨 위에 알린다.
// - 잠김 막기: 실제로 슬랙 승인자와 이어진 관리자(isSlackLinked)는 표가 무엇을 말하든 "읽기와 보고"와 "권한 바꾸기"를 갖는다.
//   표를 잘못 고쳐도 그 사람은 설정 화면에 들어가 되돌릴 수 있다. 역할 바꾸기 API도 같은 기준(roles-service.ts)이다.
// 서버 쪽 입구는 http.ts requireAdmin(permission)(API)과 access-server.ts checkAdminAccess(페이지)다.
import type { AdminPermissionKey, AdminRoleKey } from "@/lib/types";
import { PERMISSIONS, PERMISSION_KEYS, ROLE_LABEL, effectiveAccess, firstSetup } from "./roles";
import { NO_SLACK_APPROVER_NOTICE, isApproverAdmin, isSlackLinked, passesApproverCheck, slackApproversConfigured, APPROVAL_PAUSED_NOTICE, TABLE_UNREADABLE } from "./approver";
import type { RoleTablesLoad } from "./roles-service";

type Env = Record<string, string | undefined>;

export interface AdminAccess {
  /** 판정에 쓴 메일(소문자). 게이트가 꺼진 로컬 개발에선 null일 수 있다. */
  email: string | null;
  /** 표에서 읽었나(table), 예전 규칙으로 돌아갔나(fallback). */
  source: "table" | "fallback";
  /** fallback일 때 이유. 표 없음(missing), 읽기 실패(error), 게이트 꺼짐(no-gate, 로컬 개발),
   *  게이트가 켜졌는데 누구인지 모름(no-email: 전부 닫는다). */
  fallbackReason: "missing" | "error" | "no-gate" | "no-email" | null;
  /** 표에서 읽은 역할. fallback이면 승인자 연결로 읽은 역할. */
  role: AdminRoleKey;
  perms: Record<AdminPermissionKey, boolean>;
  /** 승인자 확인을 지나나(approver.ts passesApproverCheck: 슬랙 연결자, 슬랙 0명이면 표의 실효 역할이 승인자인 관리자). */
  slackApprover: boolean;
  /** 슬랙 승인자가 한 명도 설정되지 않아 예전 규칙(관리자 누구나)으로 연 상태. */
  noSlack: boolean;
  /** 첫 설정: 승인자 역할 줄 0개이고 슬랙에 이어진 관리자 0명(roles.ts firstSetup). */
  bootstrap: boolean;
}

/** 승인자만 볼 화면 같은 역할 조건. 권한 하나로 거는 게 기본이고, 역할로 거는 건 PRD가 역할을 말한 화면만(개발 진행). */
export type AdminNeed = AdminPermissionKey | { role: "approver" };

const all = (v: boolean) => Object.fromEntries(PERMISSION_KEYS.map((k) => [k, v])) as Record<AdminPermissionKey, boolean>;

/** 예전 규칙(ADMIN_EMAILS와 슬랙 승인자 연결). 표가 없을 때 이대로 돌아간다. */
export function fallbackPerms(approver: boolean): Record<AdminPermissionKey, boolean> {
  return { ...all(true), approve: approver, "manage-roles": approver };
}

export function resolveAdminAccess(input: {
  email: string | null;
  /** ADMIN_EMAILS(소문자). 슬랙 승인자 0명 판정과 첫 설정 승인자 판정에 쓴다. */
  allowlist: string[];
  /** ADMIN_EMAILS 게이트가 켜져 있나(env.adminEmailGateActive). 꺼진 로컬 개발은 지금처럼 연다. */
  gateActive: boolean;
  load: RoleTablesLoad;
  env: Env;
}): AdminAccess {
  const email = input.email?.trim().toLowerCase() || null;
  const allowlist = input.allowlist.map((e) => e.trim().toLowerCase());
  const noSlack = !slackApproversConfigured(allowlist, input.env);
  const approver = isApproverAdmin(email, allowlist, input.env);
  const fallback = (reason: AdminAccess["fallbackReason"]): AdminAccess => {
    // 승인 확인: 표를 못 읽었으면(error) 슬랙 0명일 때 아무도 못 지나간다(승인 멈춤). 읽기 화면은 그대로 연다.
    const passes = passesApproverCheck(email, allowlist, input.env, reason === "error" ? TABLE_UNREADABLE : null);
    const perms = fallbackPerms(approver);
    if (!passes) {
      perms.approve = false;
      perms["manage-roles"] = false;
    }
    return {
      email,
      source: "fallback",
      fallbackReason: reason,
      role: approver ? "approver" : "member",
      perms,
      slackApprover: passes,
      noSlack,
      bootstrap: false,
    };
  };
  if (!input.gateActive) return { ...fallback("no-gate"), noSlack: false };
  // 게이트가 켜졌는데 메일이 없으면 누구인지 모른다. 예전 규칙으로도 열지 않고 전부 닫는다.
  if (!email)
    return { email: null, source: "fallback", fallbackReason: "no-email", role: "member", perms: all(false), slackApprover: false, noSlack: false, bootstrap: false };
  if (input.load.state !== "ok") return fallback(input.load.state);

  const bootstrap = firstSetup(input.load.tables, !noSlack);
  const a = effectiveAccess({ email, approver }, input.load.tables);
  const perms = Object.fromEntries(a.permissions.map((p) => [p.key, p.effective])) as Record<AdminPermissionKey, boolean>;
  // 잠김 막기는 실제 슬랙 연결자에게만(#297 검증: 슬랙 0명일 때 팀원과 대행까지 권한 바꾸기가 켜졌다).
  if (isSlackLinked(email, input.env)) {
    perms.read = true;
    perms["manage-roles"] = true;
  }
  return {
    email,
    source: "table",
    fallbackReason: null,
    role: a.role,
    perms,
    slackApprover: passesApproverCheck(email, allowlist, input.env, a.role),
    noSlack,
    bootstrap,
  };
}

export function hasAccess(access: AdminAccess, need: AdminNeed): boolean {
  if (typeof need === "string") return access.perms[need];
  return access.role === "approver" && access.perms.read;
}

export interface AdminCheckOptions {
  /** 누른 사람의 슬랙 id를 남기는 승인: 권한에 더해 슬랙 승인자와 이어진 관리자여야 한다(ADMIN_SLACK_USER_IDS). */
  slackApprover?: boolean;
  /** 표가 아직 없을 때(0089 적용 전, missing)는 관리자 누구나(그 라우트의 지금 운영과 같게). 읽기 실패(error)엔 열지 않는다. */
  fallbackAnyAdmin?: boolean;
}

export const SLACK_APPROVER_MESSAGE = "슬랙 승인자와 이어진 관리자만 할 수 있어요(ADMIN_SLACK_USER_IDS)";

/** 권한 하나와 선택 조건을 같이 본다. 페이지와 API가 같은 판정을 쓴다. */
export function judgeAccess(
  access: AdminAccess,
  need: AdminNeed,
  opts: AdminCheckOptions = {},
): { ok: true } | { ok: false; message: string } {
  const anyAdmin = access.fallbackReason === "missing" || access.fallbackReason === "no-gate";
  if (opts.fallbackAnyAdmin && anyAdmin) return { ok: true };
  if (!hasAccess(access, need)) return { ok: false, message: deniedMessage(need) };
  if (opts.slackApprover && !access.slackApprover) return { ok: false, message: SLACK_APPROVER_MESSAGE };
  return { ok: true };
}

/** 막혔을 때 보여 줄 말(해요체). 페이지와 API 403이 같은 말을 쓴다. */
export function deniedMessage(need: AdminNeed): string {
  if (typeof need !== "string") return `이 화면은 ${ROLE_LABEL[need.role]}만 볼 수 있어요`;
  switch (need) {
    case "read":
      return "이 화면을 볼 권한이 없어요. 승인자에게 \"읽기와 보고\"를 켜 달라고 해 주세요";
    case "manage-roles":
      return "권한 바꾸기는 승인자만 할 수 있어요";
    default: {
      const what = PERMISSIONS.find((p) => p.key === need)!.what;
      return `"${what}" 권한이 없어요. 승인자에게 켜 달라고 해 주세요`;
    }
  }
}

/** 관리자 화면 맨 위에 띄울 줄들. 표 없음이나 읽기 실패, 슬랙 승인자 0명, 첫 설정(승인자 줄 0개). 없으면 빈 배열. */
export function accessNotices(access: AdminAccess): string[] {
  const out: string[] = [];
  const missingNoSlack = access.fallbackReason === "missing" && access.noSlack;
  if (access.fallbackReason === "missing")
    out.push(
      // 슬랙 0명이면 실제로 관리자 누구나 승인하니 그대로 적는다(12-08 검증). 슬랙 0명 줄은 겹치니 뺀다.
      missingNoSlack
        ? "역할 표(0089)가 아직 운영에 없어서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 슬랙 승인자가 없어서 관리자 누구나 승인할 수 있어요"
        : "역할 표(0089)가 아직 운영에 없어서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 승인과 권한 바꾸기는 슬랙 승인자만 돼요",
    );
  // 슬랙 0명 + 표 못 읽음은 멈춤 줄 하나만(ADMIN_EMAILS로 열었다는 줄과 엇갈리지 않게, 12-08 검증).
  if (access.fallbackReason === "error" && access.noSlack) out.push(`${APPROVAL_PAUSED_NOTICE}. 읽기 화면은 그대로 열려 있어요`);
  else {
    if (access.fallbackReason === "error") out.push("역할 표를 읽지 못해서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 잠시 뒤 새로 고쳐 주세요");
    if (access.noSlack && !missingNoSlack) out.push(NO_SLACK_APPROVER_NOTICE);
  }
  if (access.bootstrap)
    out.push("역할 표에 승인자가 아직 없고 슬랙 승인자도 없어서, 표에 줄이 없는 관리자를 승인자로 보고 있어요. 설정에서 승인자를 한 명 이상 정하면 이 규칙은 꺼져요");
  return out;
}
