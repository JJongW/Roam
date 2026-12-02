// 봇 이름으로 토큰을 골라 슬랙 Web API를 부르는 얇은 클라이언트. 맥 launchd 스크립트가 쓴다.
//
// 하는 일: chat.postMessage(스레드 포함), chat.update, 채널 이름 → id(conversations.list), 스레드 답장 읽기(conversations.replies).
// dryRun이면 토큰 없이 보낼 내용을 log로만 내보낸다(Ted가 토큰으로 돌리기 전에 모양을 본다).
// 옛 워크스페이스 보고(worker/sweep.ts의 SLACK_WEBHOOK_URL)는 이 모듈을 쓰지 않는다.
import { SLACK_BOTS, botChannelEnv, botTokenEnv, type SlackBot } from "./bots";

const API = "https://slack.com/api";

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
  ) {
    super(`슬랙 ${method} 실패: ${code}`);
  }
}

export interface SlackMessage {
  ts: string;
  user?: string;
  bot_id?: string;
  text?: string;
  thread_ts?: string;
  reactions?: { name: string; users: string[]; count: number }[];
}

export interface PostInput {
  text: string;
  blocks?: unknown[];
  /** 스레드 답장이면 부모 메시지 ts. */
  threadTs?: string;
  /** 비우면 봇의 기본 채널. */
  channel?: string;
}

export interface SlackClientOptions {
  bot: SlackBot;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  dryRun?: boolean;
  log?: (line: string) => void;
}

/** 채널 id 모양(C… 공개, G… 옛 비공개). 이름이 아니라 id를 넣었으면 찾지 않고 그대로 쓴다. */
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

export function createSlackClient(opts: SlackClientOptions) {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? ((s: string) => console.log(s));
  const label = SLACK_BOTS[opts.bot].label;
  const token = env[botTokenEnv(opts.bot)];
  if (!opts.dryRun && !token) throw new Error(`${botTokenEnv(opts.bot)} 없음(${label})`);

  /** 기본 채널. env SLACK_<BOT>_CHANNEL이 있으면 그 값(이름이나 id)이 이긴다. */
  const wanted = (env[botChannelEnv(opts.bot)] || SLACK_BOTS[opts.bot].channel).replace(/^#/, "");
  const channelCache = new Map<string, string>();

  async function call<T extends Record<string, unknown>>(
    method: string,
    init: { query?: Record<string, string>; body?: Record<string, unknown> },
  ): Promise<T> {
    const url = new URL(`${API}/${method}`);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    const res = await doFetch(url.toString(), {
      method: init.body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { "content-type": "application/json; charset=utf-8" } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    if (!res.ok) throw new SlackApiError(method, `http_${res.status}`);
    const json = (await res.json()) as T & { ok?: boolean; error?: string };
    if (!json.ok) throw new SlackApiError(method, json.error ?? "unknown");
    return json;
  }

  /**
   * 채널 이름 → id. 공개 채널만 찾는다(앱에 groups:read가 없어 비공개 채널 목록은 못 읽는다).
   * 비공개 채널이면 SLACK_<BOT>_CHANNEL에 id를 넣는다.
   */
  async function findChannelId(name: string = wanted): Promise<string> {
    const n = name.replace(/^#/, "");
    if (CHANNEL_ID.test(n)) return n;
    if (opts.dryRun) return `#${n}`;
    const hit = channelCache.get(n);
    if (hit) return hit;
    let cursor = "";
    do {
      const page = await call<{ channels?: { id: string; name: string }[]; response_metadata?: { next_cursor?: string } }>(
        "conversations.list",
        { query: { types: "public_channel", exclude_archived: "true", limit: "200", ...(cursor ? { cursor } : {}) } },
      );
      for (const c of page.channels ?? []) channelCache.set(c.name, c.id);
      if (channelCache.has(n)) return channelCache.get(n)!;
      cursor = page.response_metadata?.next_cursor ?? "";
    } while (cursor);
    throw new SlackApiError("conversations.list", `channel_not_found:#${n}`);
  }

  async function postMessage(input: PostInput): Promise<{ channel: string; ts: string }> {
    const channel = await findChannelId(input.channel ?? wanted);
    const body = {
      channel,
      text: input.text,
      ...(input.blocks ? { blocks: input.blocks } : {}),
      ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      // 링크 미리보기가 보고를 덮지 않게 끈다.
      unfurl_links: false,
      unfurl_media: false,
    };
    if (opts.dryRun) {
      log(`[dry-run] ${label} → ${channel}${input.threadTs ? ` (스레드 ${input.threadTs})` : ""}`);
      log(input.text);
      if (input.blocks) log(JSON.stringify(input.blocks, null, 2));
      return { channel, ts: "dry-run" };
    }
    const r = await call<{ channel: string; ts: string }>("chat.postMessage", { body });
    return { channel: r.channel, ts: r.ts };
  }

  /** 봇이 보낸 메시지를 고친다(chat.update). 달력토끼가 스레드 답장으로 고친 추천안을 다시 그릴 때 쓴다. */
  async function updateMessage(input: { channel: string; ts: string; text: string; blocks?: unknown[] }): Promise<void> {
    const channel = await findChannelId(input.channel);
    if (opts.dryRun) {
      log(`[dry-run] ${label} 메시지 고치기 ${channel} ${input.ts}`);
      log(input.text);
      return;
    }
    await call("chat.update", {
      body: { channel, ts: input.ts, text: input.text, ...(input.blocks ? { blocks: input.blocks } : {}) },
    });
  }

  /** 스레드의 부모와 답장 전부(부모가 맨 앞). 답장의 반응(reactions)도 같이 온다. */
  async function replies(channel: string, ts: string): Promise<SlackMessage[]> {
    if (opts.dryRun) {
      log(`[dry-run] ${label} 스레드 읽기 ${channel} ${ts}`);
      return [];
    }
    const id = await findChannelId(channel);
    const out: SlackMessage[] = [];
    let cursor = "";
    do {
      const page = await call<{ messages?: SlackMessage[]; response_metadata?: { next_cursor?: string } }>(
        "conversations.replies",
        { query: { channel: id, ts, limit: "200", ...(cursor ? { cursor } : {}) } },
      );
      out.push(...(page.messages ?? []));
      cursor = page.response_metadata?.next_cursor ?? "";
    } while (cursor);
    return out;
  }

  return { bot: opts.bot, label, dryRun: !!opts.dryRun, findChannelId, postMessage, updateMessage, replies };
}

export type SlackClient = ReturnType<typeof createSlackClient>;
