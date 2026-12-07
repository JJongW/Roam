// 봇 이름으로 토큰을 골라 슬랙 Web API를 부르는 얇은 클라이언트. 맥 launchd 스크립트가 쓴다.
//
// 하는 일: chat.postMessage(스레드 포함), chat.update, 채널 이름 → id(conversations.list), 스레드 답장 읽기(conversations.replies),
// 채널 최근 글 읽기(conversations.history, 우편펭귄 대화).
// dryRun이면 토큰 없이 보낼 내용을 log로만 내보낸다(Ted가 토큰으로 돌리기 전에 모양을 본다).
// 옛 워크스페이스 보고(worker/sweep.ts의 SLACK_WEBHOOK_URL)는 이 모듈을 쓰지 않는다.
//
// 보내는 메시지마다 username(한글 이름)과 icon_url을 붙인다. 앱 manifest의 봇 이름은 영문 소문자만 받아서
// 메시지에 영어 이름이 보였다. 둘 다 앱에 chat:write.customize가 있어야 먹힌다(없으면 슬랙이 조용히 무시한다).
// icon_url은 레포에 아이콘 파일이 있을 때만 붙인다(없는 주소를 주면 깨진 사진이 보일 수 있다).
// 설계: docs/decisions/2026-12-02_슬랙-봇-다섯과-점검비버.md "한글 이름과 아이콘"
import { existsSync } from "node:fs";
import path from "node:path";
import { SLACK_BOTS, botChannelEnv, botIconRepoPath, botIconUrl, botTokenEnv, type SlackBot } from "./bots";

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
  /** 스레드 부모 글의 답 수(conversations.history가 준다). */
  reply_count?: number;
  /** 봇 글의 보낸 이름(chat:write.customize username). */
  username?: string;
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
  /** 아이콘 파일이 레포에 있는가. 기본은 `public/slack-bots/{bot}.png`를 실제로 본다(테스트가 바꿔 끼운다). */
  hasIcon?: (bot: SlackBot) => boolean;
}

/** 레포 루트 기준으로 본다. 워커는 `npm run`으로 돌아 cwd가 늘 레포 루트다(vitest도 같다). */
export function iconFileExists(bot: SlackBot, root: string = process.cwd()): boolean {
  return existsSync(path.join(root, botIconRepoPath(bot)));
}

/** 메시지에 붙일 이름과 사진. 사진 파일이 없으면 이름만. */
export function botIdentity(bot: SlackBot, hasIcon: (bot: SlackBot) => boolean = (b) => iconFileExists(b)): { username: string; icon_url?: string } {
  return { username: SLACK_BOTS[bot].label, ...(hasIcon(bot) ? { icon_url: botIconUrl(bot) } : {}) };
}

/** 채널 id 모양(C… 공개, G… 옛 비공개). 이름이 아니라 id를 넣었으면 찾지 않고 그대로 쓴다. */
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

export function createSlackClient(opts: SlackClientOptions) {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? ((s: string) => console.log(s));
  const label = SLACK_BOTS[opts.bot].label;
  const identity = botIdentity(opts.bot, opts.hasIcon);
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
      ...identity,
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

  /**
   * 봇이 보낸 메시지를 고친다(chat.update). 달력토끼가 스레드 답장으로 고친 추천안을 다시 그릴 때 쓴다.
   * 슬랙 문서의 chat.update 인자 목록엔 username과 icon_url이 없다. 모르는 인자는 슬랙이 무시하니 같이 보내 둔다
   * (원래 메시지의 이름과 사진이 고친 뒤에도 남는지는 첫 실제 전송에서 본다).
   */
  async function updateMessage(input: { channel: string; ts: string; text: string; blocks?: unknown[] }): Promise<void> {
    const channel = await findChannelId(input.channel);
    if (opts.dryRun) {
      log(`[dry-run] ${label} 메시지 고치기 ${channel} ${input.ts}`);
      log(input.text);
      return;
    }
    await call("chat.update", {
      body: { channel, ts: input.ts, text: input.text, ...identity, ...(input.blocks ? { blocks: input.blocks } : {}) },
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

  /**
   * 채널의 최근 글(스레드 답장 제외), latest보다 앞선 것만, 오래된 것 먼저. 우편펭귄이 대화를 읽을 때 앞 대화 몇 줄을 본다.
   * 한 쪽만 읽는다(limit 줄). channels:history(비공개면 groups:history)가 필요하다.
   */
  async function history(channel: string, opts2: { latest?: string; limit?: number } = {}): Promise<SlackMessage[]> {
    if (opts.dryRun) {
      log(`[dry-run] ${label} 채널 읽기 ${channel}`);
      return [];
    }
    const id = await findChannelId(channel);
    const page = await call<{ messages?: SlackMessage[] }>("conversations.history", {
      query: { channel: id, limit: String(opts2.limit ?? 10), ...(opts2.latest ? { latest: opts2.latest, inclusive: "false" } : {}) },
    });
    // 슬랙은 새 글부터 준다.
    return [...(page.messages ?? [])].reverse();
  }

  return { bot: opts.bot, label, dryRun: !!opts.dryRun, findChannelId, postMessage, updateMessage, replies, history };
}

export type SlackClient = ReturnType<typeof createSlackClient>;
