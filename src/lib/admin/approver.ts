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
 * 이 관리자를 "슬랙 승인자"로 보나. 슬랙 승인자와 이어졌으면 그렇다.
 * 슬랙 승인자가 한 명도 설정되지 않았으면 ADMIN_EMAILS 관리자 누구나 그렇다.
 */
export function isApproverAdmin(email: string | null, allowlist: string[], env: Env): boolean {
  if (!email) return false;
  const e = norm(email);
  if (adminApproverSlackId(e, env)) return true;
  return !slackApproversConfigured(allowlist, env) && allowlist.map(norm).includes(e);
}

export const NO_SLACK_APPROVER_NOTICE = "슬랙 승인자가 설정되지 않아 관리자 모두에게 승인 권한이 열려 있어요(ADMIN_SLACK_USER_IDS)";
