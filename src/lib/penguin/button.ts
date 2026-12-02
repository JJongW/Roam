import "server-only";
// 우편펭귄 초안 버튼 [보내 주세요] [고치기] [버리기]. /api/slack/interactions가 penguin 앱일 때만 부른다.
// 돌려주는 본문은 response_url로 간다(누른 메시지를 바꾸거나, 누른 사람에게만 보이는 한 줄).
import { PENGUIN_DISCARD, PENGUIN_EDIT, PENGUIN_SEND, discardedLine, handedLine, settledDraftMessage } from "./format";
import { handOff } from "./handle";
import type { PenguinStore } from "./store";

export interface PenguinButtonInput {
  actionId: string;
  draftId: string | undefined;
  userId: string;
  approvers: string[];
  message: { text?: string; blocks?: unknown[] } | undefined;
  /** 누른 메시지의 채널. 넘기는 글을 같은 스레드에 올린다. */
  channel: string | undefined;
  nowMs: number;
  store: PenguinStore;
  asideUserId: string | null;
  /** 초안 스레드에 글 올리기(봇 토큰). */
  post: (input: { channel: string; threadTs: string; text: string }) => Promise<{ ts: string }>;
}

const ephemeral = (text: string) => ({ response_type: "ephemeral", replace_original: false, text });

export async function handlePenguinButton(input: PenguinButtonInput): Promise<Record<string, unknown> | null> {
  if (!input.approvers.includes(input.userId)) return ephemeral("초안 버튼은 승인자만 누를 수 있어요.");
  if (!input.draftId) return ephemeral("어느 초안인지 몰라요.");
  const draft = await input.store.getDraft(input.draftId);
  if (!draft) return ephemeral("초안을 찾지 못했어요.");

  if (input.actionId === PENGUIN_EDIT) {
    if (draft.status !== "draft") return ephemeral("이미 넘기거나 버린 초안이에요.");
    return ephemeral("이 스레드에 고칠 점을 한 줄로 써 주세요. 예: `더 짧게`, `사진 요청 빼 줘`");
  }
  if (input.actionId === PENGUIN_DISCARD) {
    if (draft.status !== "draft") return ephemeral("이미 넘기거나 버린 초안이에요.");
    await input.store.updateDraft(draft.id, { status: "discarded" });
    return settledDraftMessage(input.message, discardedLine(input.userId, input.nowMs));
  }
  if (input.actionId === PENGUIN_SEND) {
    const channel = input.channel ?? draft.channel;
    const done = await handOff(draft, (text) => input.post({ channel, threadTs: draft.threadTs, text }), {
      store: input.store,
      asideUserId: input.asideUserId,
    });
    return done ? settledDraftMessage(input.message, handedLine(input.userId, input.nowMs)) : null;
  }
  return null;
}
