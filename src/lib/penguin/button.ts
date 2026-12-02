import "server-only";
// 우편펭귄 초안 버튼 [보내 주세요] [고치기] [버리기]와 대화 확인 [네] [아니요]. /api/slack/interactions가 penguin 앱일 때만 부른다.
// 돌려주는 본문은 response_url로 간다(누른 메시지를 바꾸거나, 누른 사람에게만 보이는 한 줄).
import { kstStamp } from "@/lib/slack/ack";
import {
  PENGUIN_CONFIRM_NO,
  PENGUIN_CONFIRM_YES,
  PENGUIN_DISCARD,
  PENGUIN_EDIT,
  PENGUIN_SEND,
  discardedLine,
  handedLine,
  settledConfirmMessage,
  settledDraftMessage,
} from "./format";
import { handOff, markDone, setStatus, type PenguinDeps } from "./handle";
import { decodeConfirm } from "./intent";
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

export interface PenguinConfirmInput {
  actionId: string;
  value: string | undefined;
  userId: string;
  message: { text?: string; blocks?: unknown[] } | undefined;
  nowMs: number;
  /** 서버 펭귄 의존성(server.ts penguinDeps). approvers, 현황판, 초안 표, 스레드 글 올리기. */
  deps: PenguinDeps;
}

/**
 * 대화로 읽은 상태 바꾸기의 [네] [아니요](2026-12-02 Ted). 승인자만 누른다.
 * [네]면 정규식 명령과 같은 함수(setStatus, markDone, handOff)로 실행하고, 묻던 글을 결과 한 줄로 바꾼다.
 * 버튼 value는 번호가 아니라 출전 id(초안 id)라 그사이 목록이 바뀌어도 물었던 그곳에 쓴다.
 */
export async function handlePenguinConfirm(input: PenguinConfirmInput): Promise<Record<string, unknown> | null> {
  const { deps } = input;
  if (!deps.approvers.includes(input.userId)) return ephemeral("확인 버튼은 승인자만 누를 수 있어요.");
  const action = decodeConfirm(input.value);
  if (!action) return ephemeral("무엇을 확인하는지 몰라요. 다시 말해 주세요.");
  const who = `<@${input.userId}>, ${kstStamp(input.nowMs)}`;
  if (input.actionId === PENGUIN_CONFIRM_NO) return settledConfirmMessage(input.message, `안 하기로 했어요(${who})`);
  if (input.actionId !== PENGUIN_CONFIRM_YES) return null;

  const lines: string[] = [];
  const collect = async (text: string) => {
    lines.push(text);
    return { ts: "" };
  };
  switch (action.k) {
    case "status":
      await setStatus({ participantId: action.pid, name: action.name }, action.no, action.word, input.userId, collect, deps);
      break;
    case "done":
      await markDone({ participantId: action.pid, name: action.name }, action.no, input.userId, collect, deps);
      break;
    case "send": {
      const draft = await deps.store.getDraft(action.draftId);
      if (!draft) lines.push("초안을 찾지 못했어요.");
      else if (await handOff(draft, (text) => deps.post({ channel: draft.channel, threadTs: draft.threadTs, text }), deps))
        lines.push("Aside에 넘겼어요.");
      else lines.push("넘기지 못했어요. 스레드를 봐 주세요.");
      break;
    }
    case "discard": {
      const draft = await deps.store.getDraft(action.draftId);
      if (!draft) lines.push("초안을 찾지 못했어요.");
      else if (draft.status !== "draft") lines.push("이미 넘기거나 버린 초안이에요.");
      else {
        await deps.store.updateDraft(draft.id, { status: "discarded" });
        lines.push("초안을 버렸어요.");
      }
      break;
    }
  }
  return settledConfirmMessage(input.message, `${lines.join(" ") || "처리했어요."}(${who})`);
}
