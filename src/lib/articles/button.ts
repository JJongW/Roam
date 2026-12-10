// 아티클 [승인] [반려] [되돌리기] 슬랙 버튼. /api/slack/interactions가 옛 앱이나 점검비버 서명일 때만 부른다.
//
// 저장소는 인자로 받는다(테스트에서 mock 저장소로 돈다).
// 누른 사람이 승인자(SLACK_APPROVER_USER_IDS)여야 상태가 바뀐다. 아니면 누른 사람에게만 보이는 한 줄로 알린다.
// 메시지 바꾸기는 response_url(replace_original)로 한다 — 달력토끼 rewriteTaskLine과 같은 방식(12-02 Ted).
//   [승인]이나 [반려] → 그 아티클 버튼 줄이 [되돌리기] 하나로 바뀌고, 바로 위에 "반려함(<@누른 사람>)" 줄이 생긴다.
//   [되돌리기] → 아티클이 다시 승인 대기(draft)가 되고 [승인] [반려]가 돌아온다. 위 줄은 "되돌림(<@누른 사람>)".
// 승인과 반려는 관리자 화면과 같은 decideArticle(draft일 때만 바뀜)을, 되돌리기는 reopenArticle을 지난다.
//   이미 결정된 글의 옛 [승인] [반려](관리자 화면에서 결정했거나 [되돌리기]가 생기기 전 메시지) → 상태와 기록은 그대로 두고
//   버튼 줄만 [되돌리기]로 바꾼 뒤, 누른 사람에게만 한 줄로 알린다(12-02 Ted). 그래서 돌려주는 값이 둘일 수 있다(차례대로 보냄).
import { decideArticle, reopenArticle, STATUS_LABEL } from "./decision";
import {
  SLACK_ACTION,
  articleActionsBlockId,
  articleDecisionActions,
  articleStatusBlockId,
  articleUndoActions,
  slackEscape,
} from "./slack";
import type { Repository } from "@/lib/repositories/types";

type Block = Record<string, unknown> & { block_id?: string };

const ephemeral = (text: string) => ({ response_type: "ephemeral", replace_original: false, text });

/** "이미 반려된 글이라" 같은 문장에 쓰는 꼴. */
const DECIDED_ADJ = { approved: "승인된", rejected: "반려된" } as const;

/**
 * 원래 메시지에서 그 아티클의 버튼 줄만 바꾼다. status를 주면 버튼 줄 바로 위 상태 줄을 그 글로 바꾸거나 새로 넣는다
 * (undefined면 상태 줄은 그대로). 버튼 줄을 못 찾으면 null.
 */
export function rewriteArticleActions(
  message: { text?: string; blocks?: unknown[] } | undefined,
  articleId: string,
  actions: Block,
  status?: string,
): { replace_original: true; text: string; blocks: unknown[] } | null {
  const blocks = (message?.blocks ?? []) as Block[];
  const actId = articleActionsBlockId(articleId);
  const statusId = articleStatusBlockId(articleId);
  if (!blocks.some((b) => b.block_id === actId)) return null;
  const statusBlock = status === undefined ? null : { type: "context", block_id: statusId, elements: [{ type: "mrkdwn", text: status }] };
  const next: unknown[] = [];
  for (const b of blocks) {
    if (b.block_id === statusId) {
      next.push(statusBlock ?? b);
    } else if (b.block_id === actId) {
      if (statusBlock && !blocks.some((x) => x.block_id === statusId)) next.push(statusBlock);
      next.push(actions);
    } else {
      next.push(b);
    }
  }
  return { replace_original: true, text: message?.text ?? "", blocks: next };
}

/** 조용히 끝나는 길의 이유. 값과 비밀값은 남기지 않는다(Vercel 로그에서 버튼 무반응을 찾으려고). */
function warn(reason: string, extra: Record<string, unknown>) {
  console.warn("[slack] 아티클 버튼", { reason, ...extra });
}

export async function handleArticleButton(input: {
  repo: Repository;
  actionId: string;
  value: string | undefined;
  userId: string;
  approvers: string[];
  message: { text?: string; blocks?: unknown[] } | undefined;
  /** 이 버튼으로 승인(게시)했을 때 한 번. 라우트가 새 글 알림을 응답 뒤에 건다. */
  onApproved?: (articleId: string) => void;
}): Promise<Record<string, unknown> | Record<string, unknown>[] | null> {
  const { actionId, value: id, userId } = input;
  if (!id) {
    warn("value 없음", { actionId });
    return null;
  }
  if (!input.approvers.includes(userId)) {
    warn("승인자가 아님", { actionId, userId, approverCount: input.approvers.length });
    return ephemeral("이 버튼으로 결정할 수 있는 사람이 아니에요. 관리자 화면에서 결정해 주세요.");
  }
  const actor = `slack:${userId}`;
  const rewrite = (actions: Block, status: string | undefined, fallback: string) => {
    const r = rewriteArticleActions(input.message, id, actions, status);
    if (!r) {
      warn("메시지에서 버튼 줄을 못 찾음", { actionId, articleId: id, blockCount: input.message?.blocks?.length ?? null });
      return ephemeral(fallback);
    }
    return r;
  };

  if (actionId === SLACK_ACTION.approve || actionId === SLACK_ACTION.reject) {
    const approve = actionId === SLACK_ACTION.approve;
    const r = await decideArticle(input.repo, id, approve ? "approve" : "reject", actor);
    if (!r.ok && r.reason === "not-found") return ephemeral("아티클을 찾을 수 없어요.");
    // 이미 결정된 글(관리자 화면이나 다른 사람이 먼저 결정함). 상태와 기록은 그대로 두고 버튼 줄만 [되돌리기]로 바꾼다.
    // 버튼 줄을 못 찾는 옛 메시지는 누른 사람에게만 한 줄로 알린다.
    if (!r.ok) {
      const status = r.article.status;
      const label = STATUS_LABEL[status];
      const fallback = `이미 결정된 아티클이에요(${label}).`;
      if (status === "draft") return ephemeral(fallback);
      const replaced = rewriteArticleActions(input.message, id, articleUndoActions(id), `${label}(관리자 화면이나 다른 사람이 결정)`);
      if (!replaced) return ephemeral(fallback);
      return [replaced, ephemeral(`이미 ${DECIDED_ADJ[status]} 글이라 [되돌리기]로 바꿨어요.`)];
    }
    if (approve) input.onApproved?.(id);
    const done = approve ? "승인했어요" : "반려했어요";
    return rewrite(
      articleUndoActions(id),
      `${approve ? "승인함" : "반려함"}(<@${userId}>)`,
      `${done}: *${slackEscape(r.article.title)}* (<@${userId}>)`,
    );
  }

  if (actionId === SLACK_ACTION.undo) {
    const r = await reopenArticle(input.repo, id, actor, "slack");
    if (!r.ok && r.reason === "not-found") return ephemeral("아티클을 찾을 수 없어요.");
    if (!r.ok && r.reason === "subject-taken") {
      warn("같은 주제의 열린 글이 있음", { actionId, articleId: id });
      return ephemeral("같은 주제의 글이 이미 승인 대기거나 승인돼 있어서 되돌리지 못했어요. 관리자 화면에서 확인해 주세요.");
    }
    // already-draft: 다른 사람이 먼저 되돌렸다. 상태는 건드리지 않고 버튼만 [승인] [반려]로 맞춘다(상태 줄은 그대로).
    const status = r.ok ? `되돌림(<@${userId}>)` : undefined;
    return rewrite(articleDecisionActions(id), status, "다시 승인 대기로 되돌렸어요.");
  }

  warn("모르는 버튼", { actionId });
  return null;
}
