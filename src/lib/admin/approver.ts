// "슬랙 승인자" 기준 한 곳(2026-12-08 #294 재검증, 헤더 결정). 순수, env와 관리자 목록은 인자로 받는다.
//
// 승인자 확인은 원래 adminApproverSlackId(관리자 메일이 ADMIN_SLACK_USER_IDS로 SLACK_APPROVER_USER_IDS와 이어짐) 하나다.
// 그런데 운영 env에 슬랙 연결이 하나도 없으면 아무도 승인자가 아니어서 승인, 권한 바꾸기, 개발 진행이 다 닫힌다(잠김).
// 그래서 슬랙 승인자와 이어진 관리자가 한 명도 없으면 예전 규칙(ADMIN_EMAILS 관리자 누구나)으로 돌아간다.
// 관리자 화면 맨 위에 그 사실을 한 줄로 알린다(access.ts accessNotices).
import { adminApproverSlackId } from "@/lib/ops/approvals";

type Env = Record<string, string | undefined>;

const norm = (e: string) => e.trim().toLowerCase();

/** 관리자 목록 중 슬랙 승인자와 이어진 사람이 한 명이라도 있나. env가 없거나 비었거나 서로 안 이어지면 false. */
export function slackApproversConfigured(allowlist: string[], env: Env): boolean {
  return allowlist.some((e) => !!adminApproverSlackId(norm(e), env));
}

/**
 * 표에 줄이 없을 때의 기본 역할이 승인자인가(Person.approver). 슬랙 승인자와 이어졌으면 그렇다.
 * 슬랙 승인자가 한 명도 설정되지 않았으면 ADMIN_EMAILS 관리자 누구나 그렇다.
 * 누를 수 있는지(승인, 권한 바꾸기)는 이걸로 보지 않는다. passesApproverCheck를 쓴다.
 */
export function isApproverAdmin(email: string | null, allowlist: string[], env: Env): boolean {
  if (!email) return false;
  const e = norm(email);
  if (adminApproverSlackId(e, env)) return true;
  return !slackApproversConfigured(allowlist, env) && allowlist.map(norm).includes(e);
}

/** 실제로 슬랙 승인자와 이어졌나(env 연결). 잠김 막기(늘 읽기와 권한 바꾸기)는 이 사람에게만 준다. */
export function isSlackLinked(email: string | null, env: Env): boolean {
  return !!email && !!adminApproverSlackId(norm(email), env);
}

/**
 * 승인과 권한 바꾸기의 "승인자 확인"(#297 검증 반영). isApproverAdmin은 기본 역할(줄 없는 사람)에만 쓰고, 누를 수 있는지는 이걸로 본다.
 * - 슬랙 승인자가 설정돼 있으면: 실제 슬랙 연결자만.
 * - 슬랙 승인자가 0명이면: 관리자이고, 역할 표의 실효 역할이 승인자인 사람만(줄 없는 관리자는 기본 승인자라 된다).
 *   역할 표가 아직 없으면(role 인자가 null) 예전 규칙대로 관리자 누구나. 못 읽으면(TABLE_UNREADABLE) 아무도 못 지나간다(승인 멈춤, Ted 12-08).
 * 그래서 슬랙 0명이어도 팀원이나 대행 줄을 가진 사람은 자기를 올리거나 승인을 누르지 못한다.
 */
export function passesApproverCheck(
  email: string | null,
  allowlist: string[],
  env: Env,
  role: "approver" | "member" | "proxy" | null | typeof TABLE_UNREADABLE,
): boolean {
  if (!email) return false;
  if (isSlackLinked(email, env)) return true;
  if (slackApproversConfigured(allowlist, env)) return false;
  // 슬랙 0명이고 표를 못 읽으면(error) 누가 승인자인지 알 수 없으니 승인을 멈춘다(Ted 12-08). 표가 아직 없는(missing, null) 때는 예전 규칙.
  if (role === TABLE_UNREADABLE) return false;
  if (!allowlist.map(norm).includes(norm(email))) return false;
  return role === null || role === "approver";
}

/** 표를 읽기 전에 먼저 거르는 쪽(403을 먼저): 슬랙이 설정됐으면 슬랙 연결자, 아니면 관리자. 표를 읽은 뒤 passesApproverCheck로 다시 본다. */
export function mayPassApproverCheck(email: string | null, allowlist: string[], env: Env): boolean {
  return passesApproverCheck(email, allowlist, env, null);
}

/** passesApproverCheck의 role 자리: 역할 표를 읽지 못함(error). null은 표가 아직 없음(missing). */
export const TABLE_UNREADABLE = "unreadable" as const;

/** 슬랙 승인자 0명 + 역할 표 읽기 실패일 때 화면 맨 위 한 줄(Ted 12-08). */
export const APPROVAL_PAUSED_NOTICE = "역할 표를 읽지 못해 승인을 잠시 멈췄어요";

export const NO_SLACK_APPROVER_NOTICE = "슬랙 승인자가 설정되지 않아 관리자 모두에게 승인 권한이 열려 있어요(ADMIN_SLACK_USER_IDS)";
