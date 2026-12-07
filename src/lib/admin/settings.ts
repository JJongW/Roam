// 관리자 > 설정 > 관리자와 권한(2026-12-07 PRD 인터뷰 12, 시안 A). 순수, env는 인자로 받는다.
//
// 지금 관리자 문은 ADMIN_EMAILS(메일 목록) 하나라 역할과 권한 표가 없다. 이 화면은 지금 규칙을 사람마다 읽어 보여 주기만 한다.
// - 관리자인가: ADMIN_EMAILS에 있나
// - 승인자인가: adminApproverSlackId(관리자 메일이 ADMIN_SLACK_USER_IDS로 슬랙 승인자 SLACK_APPROVER_USER_IDS와 이어짐)
// 메일과 슬랙 id는 가린 값만 내고, 토큰은 "설정됨"까지만 말한다. 값 자체는 돌려주지 않는다.
import { adminApproverSlackId } from "@/lib/ops/approvals";
import { SLACK_BOTS, SLACK_BOT_NAMES, botTokenEnv, type SlackBot } from "@/lib/slack/bots";

type Env = Record<string, string | undefined>;

/** "ted@gmail.com" → "t•••@g•••.com". 모양이 메일이 아니면 첫 글자만. */
export function maskEmail(email: string): string {
  const [local, domain] = email.trim().split("@");
  if (!local || !domain) return `${email.trim().slice(0, 1)}•••`;
  const dot = domain.lastIndexOf(".");
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${local[0]}•••@${domain[0]}•••${tld}`;
}

/** "U01ABCDEF" → "U•••". */
export const maskSlackId = (id: string) => `${id.trim().slice(0, 1)}•••`;

export interface Person {
  /** 화면 열쇠(목록 순서). 메일을 주소창에 싣지 않으려고 번호를 쓴다. */
  key: string;
  email: string;
  admin: boolean;
  /** ADMIN_SLACK_USER_IDS에 이어진 슬랙 id(가린 값). 없으면 null. */
  slack: string | null;
  approver: boolean;
}

/** 메일 하나 → 이어진 슬랙 id(ADMIN_SLACK_USER_IDS "메일:U…"). */
function slackOf(email: string, env: Env): string | null {
  for (const pair of (env.ADMIN_SLACK_USER_IDS ?? "").split(",")) {
    const at = pair.lastIndexOf(":");
    if (at < 0) continue;
    if (pair.slice(0, at).trim().toLowerCase() === email) return pair.slice(at + 1).trim() || null;
  }
  return null;
}

/** 관리자 목록과 슬랙 연결표에 나오는 사람(메일 기준, 중복 없이). 관리자 먼저, 메일 순. */
export function buildPeople(allowlist: string[], env: Env): Person[] {
  const linked = (env.ADMIN_SLACK_USER_IDS ?? "")
    .split(",")
    .map((p) => p.slice(0, p.lastIndexOf(":")).trim().toLowerCase())
    .filter(Boolean);
  const emails = [...new Set([...allowlist.map((e) => e.trim().toLowerCase()), ...linked])].filter(Boolean);
  const admins = new Set(allowlist.map((e) => e.trim().toLowerCase()));
  return emails
    .map((email) => {
      const slack = slackOf(email, env);
      return { email, admin: admins.has(email), slack: slack ? maskSlackId(slack) : null, approver: !!adminApproverSlackId(email, env) };
    })
    .sort((a, b) => Number(b.admin) - Number(a.admin) || Number(b.approver) - Number(a.approver) || a.email.localeCompare(b.email))
    .map((p, i) => ({ ...p, key: String(i + 1) }));
}

export type Allow = "yes" | "no" | "nobody";

export interface PermissionRow {
  what: string;
  /** 지금 규칙이 어디에 있나. */
  rule: string;
  allow: Allow;
}

/** 지금 규칙으로 본 그 사람의 권한. 역할 표가 생기기 전까지 읽기 전용. */
export function permissionsOf(p: Pick<Person, "admin" | "approver">): PermissionRow[] {
  const admin: Allow = p.admin ? "yes" : "no";
  return [
    { what: "읽기와 보고", rule: "관리자면 돼요(ADMIN_EMAILS)", allow: admin },
    { what: "빈칸 채우기, 보드 상태 바꾸기", rule: "관리자면 돼요", allow: admin },
    {
      what: "게시, 발송, 연락 금지 승인",
      rule: "슬랙 승인자와 이어진 관리자만(자동화 승인, 카드뉴스 승인, 연락 금지)",
      allow: p.admin && p.approver ? "yes" : "no",
    },
    { what: "삭제, 합치기, 운영 등록", rule: "관리자면 돼요. 따로 막는 칸이 없어요", allow: admin },
    { what: "권한 바꾸기", rule: "역할 표가 없어요. ADMIN_EMAILS와 슬랙 연결 env를 고쳐야 해요", allow: "nobody" },
  ];
}

/** 봇 다섯의 토큰이 서버에 있나. 값은 보지 않고 있다, 없다만. */
export function botTokens(env: Env): { bot: SlackBot; label: string; set: boolean }[] {
  return SLACK_BOT_NAMES.map((bot) => ({ bot, label: SLACK_BOTS[bot].label, set: !!env[botTokenEnv(bot)] }));
}

/** 승인자 슬랙 연결 상태 요약(값 없이). */
export function approverSetup(env: Env): { approvers: number; links: number } {
  const count = (raw: string | undefined) => (raw ?? "").split(",").map((x) => x.trim()).filter(Boolean).length;
  return { approvers: count(env.SLACK_APPROVER_USER_IDS), links: count(env.ADMIN_SLACK_USER_IDS) };
}
