// 슬랙 Events API 봉투 거르기. 순수 — 무엇을 처리할지만 정한다.
// 이유를 이름으로 돌려줘 라우트가 "[penguin] 건너뜀" 로그에 남긴다(값은 남기지 않는다).
import { stripAsideHead } from "./aside";
import type { PenguinMessage } from "./handle";
import { asideUserIdOf } from "@/lib/slack/mentions";

export interface SlackEnvelope {
  type?: string;
  challenge?: string;
  api_app_id?: string;
  event_id?: string;
  authorizations?: { user_id?: string; is_bot?: boolean }[];
  event?: {
    type?: string;
    subtype?: string;
    user?: string;
    bot_id?: string;
    text?: string;
    ts?: string;
    thread_ts?: string;
    channel?: string;
  };
}

export type Screen =
  | { ok: true; eventId: string; message: PenguinMessage }
  | { ok: false; reason: "not-event" | "not-message" | "subtype" | "bot" | "self" | "empty" | "other-channel" | "no-event-id" };

/** 채널 id 모양. SLACK_PENGUIN_CHANNEL이 이름(#연락)이면 거르지 않는다(이름 → id는 API를 불러야 한다). */
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

/**
 * Aside 글 판정(2026-12-22 Ted 결정). Aside는 봇이 아니라 Ted 슬랙 계정으로 쓰고 글 앞에 `[Aside]`를 붙인다.
 * - 글쓴이가 SLACK_ASIDE_USER_ID(= Ted 계정 id)이고 `[Aside]`로 시작하면 Aside 글이다. 머리말을 뗀 본문을 넘긴다.
 * - 같은 계정이라도 머리말이 없으면 사람(Ted) 말이다.
 * - 봇 글은 모두 버린다(Aside 봇 토큰은 없다, 12-07의 봇 가정은 걷어 냈다).
 */
export function screenEnvelope(body: SlackEnvelope, env: Record<string, string | undefined>): Screen {
  if (body.type !== "event_callback") return { ok: false, reason: "not-event" };
  const ev = body.event;
  if (!ev || ev.type !== "message") return { ok: false, reason: "not-message" };
  // 펭귄 자신의 글은 무엇보다 먼저 버린다. Aside env를 펭귄 id로 잘못 넣어도 자기 글을 읽지 않는다(무한 루프 막기).
  const self = body.authorizations?.find((a) => a.is_bot)?.user_id;
  if (self && ev.user === self) return { ok: false, reason: "self" };
  // 고친 글, 지운 글, 들어옴 알림, 옛 방식 봇 글(bot_message)은 subtype이 붙는다. 새로 쓴 사람 글만 본다.
  if (ev.subtype) return { ok: false, reason: "subtype" };
  // 봇 글은 모두 무시한다(무한 루프 막기).
  if (ev.bot_id) return { ok: false, reason: "bot" };
  if (!ev.user || !ev.text?.trim() || !ev.ts || !ev.channel) return { ok: false, reason: "empty" };
  const asideUser = asideUserIdOf(env);
  const asideText = asideUser && ev.user === asideUser ? stripAsideHead(ev.text) : null;
  const text = asideText ?? ev.text;
  if (!text.trim()) return { ok: false, reason: "empty" };
  const only = env.SLACK_PENGUIN_CHANNEL?.replace(/^#/, "").trim();
  if (only && CHANNEL_ID.test(only) && ev.channel !== only) return { ok: false, reason: "other-channel" };
  if (!body.event_id) return { ok: false, reason: "no-event-id" };
  return {
    ok: true,
    eventId: body.event_id,
    message: {
      user: ev.user,
      ...(asideText !== null ? { aside: true } : {}),
      text,
      ts: ev.ts,
      // 스레드 부모 글 자신은 thread_ts === ts로 올 수 있다. 그건 채널 글로 본다.
      threadTs: ev.thread_ts && ev.thread_ts !== ev.ts ? ev.thread_ts : null,
      channel: ev.channel,
    },
  };
}
