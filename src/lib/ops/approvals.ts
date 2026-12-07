import type { Repository } from "@/lib/repositories/types";
import type { PenguinStore } from "@/lib/penguin/store";
import { parseApprovers } from "@/lib/articles/slack";

/**
 * 자동화 화면의 승인 대기(2026-12-07 Ted, PRD 인터뷰 7: "슬랙과 관리자 어느 쪽이든 먼저 누른 쪽. 다른 쪽은 처리됨").
 * 지금 슬랙 버튼으로 승인을 받는 것 가운데 DB에 대기 상태가 남는 것만 모은다.
 * - 게시: 아티클 초안(status draft). 슬랙 [승인] [반려](점검비버, 아침 보고)와 같은 handleArticleButton을 부른다.
 * - 발송: 우편펭귄 답장 초안(status draft). 슬랙 [보내 주세요] [버리기]와 같은 handlePenguinButton을 부른다.
 * 대화 확인 [네](처리함 기록 등)는 슬랙 메시지에만 있고 DB에 대기 상태가 없어 여기 오지 않는다.
 */

export type ApprovalKind = "article" | "penguin-draft";

export interface ApprovalItem {
  kind: ApprovalKind;
  id: string;
  /** 무엇을 승인하나(게시, 발송). */
  verb: string;
  title: string;
  detail: string;
  /** 올린 봇. */
  from: string;
  createdAt: string;
  approveLabel: string;
  rejectLabel: string;
}

export const APPROVAL_LIMIT = 20;

export async function loadApprovals(
  repo: Pick<Repository, "listArticles">,
  store: Pick<PenguinStore, "listDraftsByStatus">,
): Promise<{ items: ApprovalItem[]; errors: string[] }> {
  const errors: string[] = [];
  const [articles, drafts] = await Promise.all([
    repo.listArticles({ status: ["draft"], limit: APPROVAL_LIMIT }).catch(() => {
      errors.push("아티클 초안을 읽지 못했어요");
      return [];
    }),
    store.listDraftsByStatus(["draft"], APPROVAL_LIMIT).catch(() => {
      errors.push("우편펭귄 초안을 읽지 못했어요");
      return [];
    }),
  ]);
  const items: ApprovalItem[] = [
    ...articles.map(
      (a): ApprovalItem => ({
        kind: "article",
        id: a.id,
        verb: "게시",
        title: a.title,
        detail: a.excerpt,
        from: "아티클 초안(점검비버, 아침 보고가 슬랙에 올림)",
        createdAt: a.createdAt,
        approveLabel: "승인",
        rejectLabel: "반려",
      }),
    ),
    ...drafts.map(
      (d): ApprovalItem => ({
        kind: "penguin-draft",
        id: d.id,
        verb: "발송",
        title: `${d.brand} 답장 초안을 Aside에게 넘기기`,
        detail: `받는 곳 ${d.recipient}. ${d.body.replace(/\s+/g, " ").slice(0, 120)}`,
        from: "우편펭귄 초안(#연락)",
        createdAt: d.createdAt,
        approveLabel: "Aside에게 넘기기",
        rejectLabel: "버리기",
      }),
    ),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, errors };
}

/**
 * 관리자 계정의 슬랙 승인자 id. 승인자 확인은 슬랙과 같은 SLACK_APPROVER_USER_IDS다(Ted 12-07).
 * 관리자 로그인은 Google 이메일이라 슬랙 id와 잇는 표가 따로 있어야 한다: ADMIN_SLACK_USER_IDS="메일:U…,메일:U…".
 * 이어져 있지 않거나 그 id가 승인자 목록에 없으면 null(관리자 화면에서 승인 버튼을 막는다).
 */
export function adminApproverSlackId(email: string | null, env: Record<string, string | undefined> = process.env): string | null {
  if (!email) return null;
  const approvers = parseApprovers(env.SLACK_APPROVER_USER_IDS);
  for (const pair of (env.ADMIN_SLACK_USER_IDS ?? "").split(",")) {
    const at = pair.lastIndexOf(":");
    if (at < 0) continue;
    const mail = pair.slice(0, at).trim().toLowerCase();
    const id = pair.slice(at + 1).trim();
    if (mail === email.trim().toLowerCase() && approvers.includes(id)) return id;
  }
  return null;
}
