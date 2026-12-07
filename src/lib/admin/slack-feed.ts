import "server-only";
import { SLACK_BOTS, SLACK_BOT_NAMES, botChannelEnv, botTokenEnv, type SlackBot } from "@/lib/slack/bots";
import { createSlackClient, SlackApiError, type SlackMessage } from "@/lib/slack/client";

/**
 * 관리자 소통 화면의 채널 글(2026-12-07 PRD 인터뷰 12, 시안 A). 슬랙 글은 저장하지 않고 열 때마다 읽기만 한다.
 * 봇마다 자기 채널을 그 봇 토큰으로 conversations.history 한 쪽만 읽는다(channels:history 범위, 2026-12-02 결정 문서의 앱 권한).
 * 토큰이 서버에 없거나 범위가 모자라면 글 대신 그 이유를 돌려준다. 토큰 값은 어디에도 내지 않는다.
 */

export const CHANNEL_READ_LIMIT = 20;

export interface ChannelPost {
  ts: string;
  author: string;
  text: string;
  replies: number;
}

export type ChannelFeed =
  | { bot: SlackBot; state: "ok"; channelId: string; posts: ChannelPost[] }
  | { bot: SlackBot; state: "no-token" | "no-scope" | "not-found" | "error"; reason: string };

export const FEED_REASON = {
  "no-token": (bot: SlackBot) => `서버에 토큰이 없어 읽지 못했어요: ${botTokenEnv(bot)}`,
  "no-scope": "봇 토큰에 channels:history(비공개 채널이면 groups:history) 범위가 없어요",
  "not-found": "채널을 찾지 못했어요. 비공개 채널이면 채널 id를 넣어야 해요",
  error: "슬랙을 읽지 못했어요",
} as const;

/** 슬랙 오류 코드 → 화면 상태. 오류 문장에 토큰이 들어가지 않는다(코드만 본다). */
export function feedStateOf(err: unknown): "no-scope" | "not-found" | "error" {
  const code = err instanceof SlackApiError ? err.code : "";
  if (/missing_scope|not_allowed_token_type|no_permission/.test(code)) return "no-scope";
  if (/channel_not_found|not_in_channel/.test(code)) return "not-found";
  return "error";
}

export function toPost(m: SlackMessage, fallback: string): ChannelPost {
  return { ts: m.ts, author: m.username ?? (m.bot_id ? fallback : "사람"), text: m.text ?? "", replies: m.reply_count ?? 0 };
}

/** 읽은 글을 서버에 이만큼 둔다. 화면을 여러 번 열어도 슬랙 API를 그만큼 부르지 않게(conversations.history 호출 한도). */
export const CHANNEL_CACHE_MS = 60_000;

/** 봇과 채널마다 따로 두는 캐시. 잘 읽은 것만 넣는다(오류는 다음 요청에 다시 읽는다). */
const cache = new Map<string, { at: number; feed: ChannelFeed }>();
export const clearChannelCache = () => cache.clear();
const cacheKey = (bot: SlackBot, env: Record<string, string | undefined>) =>
  `${bot}:${(env[botChannelEnv(bot)] || SLACK_BOTS[bot].channel).replace(/^#/, "")}`;

export async function readChannel(
  bot: SlackBot,
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
  now: () => number = Date.now,
): Promise<ChannelFeed> {
  // 토큰부터 본다. 토큰을 뺐으면 캐시가 남아 있어도 더 보여 주지 않는다.
  if (!env[botTokenEnv(bot)]) return { bot, state: "no-token", reason: FEED_REASON["no-token"](bot) };
  const key = cacheKey(bot, env);
  const hit = cache.get(key);
  if (hit && now() - hit.at < CHANNEL_CACHE_MS) return hit.feed;
  try {
    const client = createSlackClient({ bot, env, fetch: fetchImpl, log: () => {}, hasIcon: () => false });
    const channelId = await client.findChannelId();
    const msgs = await client.history(channelId, { limit: CHANNEL_READ_LIMIT });
    // 스레드 안 답은 history에 안 온다. 새 글이 위로.
    const posts = msgs.filter((m) => !m.thread_ts || m.thread_ts === m.ts).map((m) => toPost(m, SLACK_BOTS[bot].label)).reverse();
    const feed: ChannelFeed = { bot, state: "ok", channelId, posts };
    cache.set(key, { at: now(), feed });
    return feed;
  } catch (e) {
    const state = feedStateOf(e);
    return { bot, state, reason: FEED_REASON[state] };
  }
}

export async function readChannels(env: Record<string, string | undefined> = process.env, fetchImpl?: typeof fetch): Promise<ChannelFeed[]> {
  return Promise.all(SLACK_BOT_NAMES.map((b) => readChannel(b, env, fetchImpl)));
}

/** 슬랙에서 그 채널을 여는 주소. 워크스페이스 주소를 몰라도 슬랙이 맞는 곳으로 보낸다. */
export const slackChannelUrl = (channelId: string) => `https://slack.com/app_redirect?channel=${encodeURIComponent(channelId)}`;
