// 슬랙 Events API 봉투 거르기. 순수 — 무엇을 처리할지만 정한다.
// 이유를 이름으로 돌려줘 라우트가 "[penguin] 건너뜀" 로그에 남긴다(값은 남기지 않는다).
import type { PenguinMessage } from "./handle";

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
 * 봇이 쓴 글 가운데 Aside 글인지 본다(2026-12-07, Aside는 봇으로 글을 쓴다).
 * - 요즘 봇 글은 봇의 사용자 id(user)를 달고 온다 → SLACK_ASIDE_USER_ID와 같으면 Aside
 * - SLACK_ASIDE_BOT_ID(B…)가 있으면 bot_id가 같아도 Aside
 * SLACK_ASIDE_USER_ID가 없으면 봇 글은 하나도 받지 않는다. handle.ts가 Aside를 그 id로만 알아보기 때문이다.
 */
function isAsideBotPost(ev: NonNullable<SlackEnvelope["event"]>, asideUser: string | null, asideBot: string | null): boolean {
  if (!asideUser) return false;
  if (ev.user === asideUser) return true;
  return !!asideBot && ev.bot_id === asideBot;
}

export function screenEnvelope(body: SlackEnvelope, env: Record<string, string | undefined>): Screen {
  if (body.type !== "event_callback") return { ok: false, reason: "not-event" };
  const ev = body.event;
  if (!ev || ev.type !== "message") return { ok: false, reason: "not-message" };
  // 펭귄 자신의 글은 무엇보다 먼저 버린다. Aside env를 펭귄 id로 잘못 넣어도 자기 글을 읽지 않는다(무한 루프 막기).
  const self = body.authorizations?.find((a) => a.is_bot)?.user_id;
  if (self && ev.user === self) return { ok: false, reason: "self" };
  const asideUser = env.SLACK_ASIDE_USER_ID?.trim() || null;
  const asideBot = env.SLACK_ASIDE_BOT_ID?.trim() || null;
  const botAuthored = !!ev.bot_id || ev.subtype === "bot_message";
  const fromAside = botAuthored && isAsideBotPost(ev, asideUser, asideBot);
  // 고친 글, 지운 글, 들어옴 알림은 subtype이 붙는다. 새로 쓴 글만 본다.
  // 예외는 Aside의 옛 방식 봇 글(subtype: bot_message) 하나다.
  if (ev.subtype && !(ev.subtype === "bot_message" && fromAside)) return { ok: false, reason: "subtype" };
  // 봇 글은 Aside 것만 받는다. 다른 봇은 모두 무시한다(무한 루프 막기).
  if (botAuthored && !fromAside) return { ok: false, reason: "bot" };
  // 옛 방식 봇 글은 user가 없을 수 있다. handle.ts가 Aside로 알아보도록 Aside 사용자 id로 맞춘다.
  const user = fromAside ? asideUser! : ev.user;
  if (!user || !ev.text?.trim() || !ev.ts || !ev.channel) return { ok: false, reason: "empty" };
  const only = env.SLACK_PENGUIN_CHANNEL?.replace(/^#/, "").trim();
  if (only && CHANNEL_ID.test(only) && ev.channel !== only) return { ok: false, reason: "other-channel" };
  if (!body.event_id) return { ok: false, reason: "no-event-id" };
  return {
    ok: true,
    eventId: body.event_id,
    message: {
      user,
      ...(fromAside ? { viaBot: true } : {}),
      text: ev.text,
      ts: ev.ts,
      // 스레드 부모 글 자신은 thread_ts === ts로 올 수 있다. 그건 채널 글로 본다.
      threadTs: ev.thread_ts && ev.thread_ts !== ev.ts ? ev.thread_ts : null,
      channel: ev.channel,
    },
  };
}
