// 관리자 권한 판정(2026-12-08 PRD 인터뷰 13 "역할 표로 실제 화면 막기"). 순수, env와 표 읽기 결과는 인자로 받는다.
//
// 들어오는 문은 그대로 ADMIN_EMAILS(isAdminAuthed)다. 이 파일은 들어온 사람이 무엇을 할 수 있는지만 정한다.
// - 역할 표(0089)를 읽었으면 표대로: 역할 기본값 위에 사람마다 덮어쓴 값(lib/admin/roles.ts effectiveAccess).
// - 표가 없거나(0089 적용 전) 읽기에 실패하면 예전 규칙으로 돌아간다(fallback). 화면 위에 한 줄로 알린다.
//   예전 규칙: 관리자면 읽기, 빈칸 채우기, 삭제와 운영 등록까지 돼요. 승인과 권한 바꾸기는 슬랙 승인자와 이어진 관리자만.
// - 잠김 막기: 슬랙 승인자와 이어진 관리자(adminApproverSlackId)는 표가 무엇을 말하든 "읽기와 보고"와 "권한 바꾸기"를 갖는다.
//   표를 잘못 고쳐도 그 사람은 설정 화면에 들어가 되돌릴 수 있다. 역할 바꾸기 API도 같은 기준(roles-service.ts)이다.
// 서버 쪽 입구는 http.ts requireAdmin(permission)(API)과 access-server.ts checkAdminAccess(페이지)다.
import type { AdminPermissionKey, AdminRoleKey } from "@/lib/types";
import { adminApproverSlackId } from "@/lib/ops/approvals";
import { PERMISSIONS, PERMISSION_KEYS, ROLE_LABEL, effectiveAccess } from "./roles";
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
  /** ADMIN_EMAILS 게이트가 켜져 있나(env.adminEmailGateActive). 꺼진 로컬 개발은 지금처럼 연다. */
  gateActive: boolean;
  load: RoleTablesLoad;
  env: Env;
}): AdminAccess {
  const email = input.email?.trim().toLowerCase() || null;
  const approver = !!adminApproverSlackId(email, input.env);
  const fallback = (reason: AdminAccess["fallbackReason"]): AdminAccess => ({
    email,
    source: "fallback",
    fallbackReason: reason,
    role: approver ? "approver" : "member",
    perms: fallbackPerms(approver),
  });
  if (!input.gateActive) return fallback("no-gate");
  // 게이트가 켜졌는데 메일이 없으면 누구인지 모른다. 예전 규칙으로도 열지 않고 전부 닫는다.
  if (!email) return { email: null, source: "fallback", fallbackReason: "no-email", role: "member", perms: all(false) };
  if (input.load.state !== "ok") return fallback(input.load.state);

  const a = effectiveAccess({ email, approver }, input.load.tables);
  const perms = Object.fromEntries(a.permissions.map((p) => [p.key, p.effective])) as Record<AdminPermissionKey, boolean>;
  if (approver) {
    perms.read = true;
    perms["manage-roles"] = true;
  }
  return { email, source: "table", fallbackReason: null, role: a.role, perms };
}

export function hasAccess(access: AdminAccess, need: AdminNeed): boolean {
  if (typeof need === "string") return access.perms[need];
  return access.role === "approver" && access.perms.read;
}

export interface AdminCheckOptions {
  /** 누른 사람의 슬랙 id를 남기는 승인: 권한에 더해 슬랙 승인자와 이어진 관리자여야 한다(ADMIN_SLACK_USER_IDS). */
  slackApprover?: boolean;
  /** 표를 못 읽어 예전 규칙으로 돌아갔을 때는 관리자 누구나(그 라우트의 지금 운영과 같게). */
  fallbackAnyAdmin?: boolean;
}

export const SLACK_APPROVER_MESSAGE = "슬랙 승인자와 이어진 관리자만 할 수 있어요(ADMIN_SLACK_USER_IDS)";

/** 권한 하나와 선택 조건을 같이 본다. 페이지와 API가 같은 판정을 쓴다. */
export function judgeAccess(
  access: AdminAccess,
  need: AdminNeed,
  opts: AdminCheckOptions = {},
  env: Env = process.env,
): { ok: true } | { ok: false; message: string } {
  const anyAdmin = access.fallbackReason === "missing" || access.fallbackReason === "error" || access.fallbackReason === "no-gate";
  if (opts.fallbackAnyAdmin && anyAdmin) return { ok: true };
  if (!hasAccess(access, need)) return { ok: false, message: deniedMessage(need) };
  if (opts.slackApprover && !adminApproverSlackId(access.email, env)) return { ok: false, message: SLACK_APPROVER_MESSAGE };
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

/** 표를 못 읽어 예전 규칙으로 돌아갔을 때 화면 위에 띄울 한 줄. 표에서 읽었으면 null. */
export function fallbackNotice(access: AdminAccess): string | null {
  if (access.fallbackReason === "missing")
    return "역할 표(0089)가 아직 운영에 없어서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 승인과 권한 바꾸기는 슬랙 승인자만 돼요";
  if (access.fallbackReason === "error")
    return "역할 표를 읽지 못해서 지금은 ADMIN_EMAILS 기준으로 열어 두었어요. 잠시 뒤 새로 고쳐 주세요";
  return null;
}
