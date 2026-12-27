import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { automationApprovalSchema } from "@/lib/schemas";
import { parseApprovers, SLACK_ACTION } from "@/lib/articles/slack";
import { handleArticleButton } from "@/lib/articles/button";
import { decidePenguinDraft } from "@/lib/penguin/button";
import { PENGUIN_DISCARD, PENGUIN_SEND } from "@/lib/penguin/format";
import { getPenguinStore } from "@/lib/penguin/store";
import { penguinSlack } from "@/lib/penguin/server";
import { adminApproverSlackId } from "@/lib/ops/approvals";
import { asideUserIdOf } from "@/lib/slack/mentions";

/**
 * 자동화 화면의 승인 버튼(2026-12-07 Ted, PRD 인터뷰 7). 슬랙과 관리자 중 먼저 누른 쪽이 이긴다.
 * - /api/slack/interactions가 부르는 함수(handleArticleButton, handlePenguinButton)를 그대로 부른다.
 * - 누른 관리자는 슬랙 승인자(SLACK_APPROVER_USER_IDS)와 이어져 있어야 한다(ADMIN_SLACK_USER_IDS). 아니면 403.
 * - 이미 슬랙에서 처리됐으면 아무것도 바꾸지 않고 state "elsewhere"(화면에 "처리됨").
 * - 우편펭귄 초안은 draft → handed(또는 discarded) 조건부 고치기로 먼저 차지한 쪽만 처리하고 슬랙에 글을 올린다(decidePenguinDraft).
 *   진 쪽은 "처리됨"(elsewhere). 여기서 이기면 슬랙 초안 메시지의 버튼 줄도 같은 결과 줄로 바꾼다("처리됨"이 슬랙에도 보이게).
 *   아티클 메시지는 슬랙 메시지 위치를 저장하지 않아 미리 바꾸지 못한다. 슬랙에서 옛 버튼을 누르면 "이미 결정된 글"로 바뀐다.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("approve");
    if (denied) return denied;
    const parsed = await parseBody(req, automationApprovalSchema);
    if (!parsed.ok) return parsed.res;
    const { kind, id, decision } = parsed.data;
    const slackId = adminApproverSlackId(await getAdminActor());
    if (!slackId) return fail("FORBIDDEN", "이 관리자 계정은 슬랙 승인자와 이어져 있지 않아요(ADMIN_SLACK_USER_IDS)");
    const approvers = parseApprovers(process.env.SLACK_APPROVER_USER_IDS);
    const repo = await getRepository();

    if (kind === "article") {
      const before = await repo.getArticle(id);
      if (!before) return fail("NOT_FOUND", "아티클을 찾을 수 없어요");
      if (before.status !== "draft") return ok({ state: "elsewhere" as const, status: before.status });
      await handleArticleButton({
        repo,
        actionId: decision === "approve" ? SLACK_ACTION.approve : SLACK_ACTION.reject,
        value: id,
        userId: slackId,
        approvers,
        message: undefined,
      });
      const after = await repo.getArticle(id);
      return ok({ state: after?.status === "draft" ? ("unchanged" as const) : ("done" as const), status: after?.status ?? null });
    }

    const store = getPenguinStore();
    const draft = await store.getDraft(id);
    if (!draft) return fail("NOT_FOUND", "초안을 찾을 수 없어요");
    if (draft.status !== "draft") return ok({ state: "elsewhere" as const, status: draft.status });
    const slack = penguinSlack();
    // 슬랙 초안 메시지를 읽어 같은 함수에 넘긴다. 결과 줄로 그 메시지의 버튼을 걷는다. 못 읽어도 처리는 한다.
    let message: { text?: string; blocks?: unknown[] } | undefined;
    if (draft.messageTs) {
      try {
        const msgs = (await slack.replies(draft.channel, draft.threadTs)) as { ts: string; text?: string; blocks?: unknown[] }[];
        message = msgs.find((m) => m.ts === draft.messageTs);
      } catch (e) {
        console.warn("[automation] 초안 메시지를 읽지 못함", { draftId: id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const settled = await decidePenguinDraft({
      actionId: decision === "approve" ? PENGUIN_SEND : PENGUIN_DISCARD,
      draftId: id,
      userId: slackId,
      approvers,
      message,
      channel: draft.channel,
      nowMs: Date.now(),
      store,
      asideUserId: asideUserIdOf(process.env),
      post: async ({ channel, threadTs, text }) => {
        const r = await slack.postMessage({ channel, threadTs, text });
        return { ts: r.ts };
      },
    });
    const after = await store.getDraft(id);
    if (settled.outcome === "lost") return ok({ state: "elsewhere" as const, status: after?.status ?? null });
    if (settled.outcome !== "won") return ok({ state: "unchanged" as const, status: after?.status ?? null });
    const result = settled.response;
    if (message && draft.messageTs && result && "replace_original" in result) {
      try {
        await slack.updateMessage({
          channel: draft.channel,
          ts: draft.messageTs,
          text: String(result.text ?? ""),
          blocks: result.blocks as unknown[] | undefined,
        });
      } catch (e) {
        console.warn("[automation] 슬랙 초안 메시지를 고치지 못함", { draftId: id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return ok({ state: "done" as const, status: after?.status ?? null });
  });
}
