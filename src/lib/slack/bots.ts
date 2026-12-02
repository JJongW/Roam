// 새 슬랙 워크스페이스의 봇 다섯(2026-12-02 Ted 결정). 순수 — env는 인자로 받는다.
//
// 봇마다 채널과 역할이 다르다. 토큰, 채널 덮어쓰기, 서명 비밀값, 앱 id는 봇 이름에서 env 이름을 만든다.
// 예: beaver → SLACK_BEAVER_BOT_TOKEN, SLACK_BEAVER_CHANNEL, SLACK_BEAVER_SIGNING_SECRET, SLACK_BEAVER_APP_ID.
// 설계: docs/decisions/2026-12-02_슬랙-봇-다섯과-점검비버.md
import { verifySlackSignature } from "@/lib/articles/slack";

export const SLACK_BOTS = {
  tokki: { label: "달력토끼", channel: "일정", buttons: true },
  penguin: { label: "우편펭귄", channel: "연락", buttons: true },
  chamsae: { label: "소식참새", channel: "소식", buttons: false },
  beaver: { label: "점검비버", channel: "어드민", buttons: true },
  owl: { label: "지표부엉이", channel: "지표", buttons: false },
} as const;

export type SlackBot = keyof typeof SLACK_BOTS;
export const SLACK_BOT_NAMES = Object.keys(SLACK_BOTS) as SlackBot[];

type Env = Record<string, string | undefined>;

const up = (bot: SlackBot) => bot.toUpperCase();
export const botTokenEnv = (bot: SlackBot) => `SLACK_${up(bot)}_BOT_TOKEN`;
export const botChannelEnv = (bot: SlackBot) => `SLACK_${up(bot)}_CHANNEL`;
export const botSigningEnv = (bot: SlackBot) => `SLACK_${up(bot)}_SIGNING_SECRET`;
export const botAppIdEnv = (bot: SlackBot) => `SLACK_${up(bot)}_APP_ID`;

/**
 * 메시지 위에 보일 프로필 사진 주소. env로 받지 않고 고정한다(사이트 주소와 파일 자리가 바뀌지 않는다).
 * 파일은 레포 `public/slack-bots/{bot}.png`에 두고 Vercel이 roam.ai.kr로 내보낸다.
 */
export const SLACK_BOT_ICON_BASE = "https://roam.ai.kr/slack-bots";
export const botIconUrl = (bot: SlackBot) => `${SLACK_BOT_ICON_BASE}/${bot}.png`;
/** 레포 안 아이콘 파일 자리(레포 루트 기준). */
export const botIconRepoPath = (bot: SlackBot) => `public/slack-bots/${bot}.png`;

/**
 * 버튼을 받는 앱. "legacy"는 옛 워크스페이스 앱(SLACK_SIGNING_SECRET)이다 — Ted가 끌 때까지 아티클 버튼이 그대로 돈다.
 * 버튼 없는 봇(소식참새, 지표부엉이)은 서명 비밀값이 없으니 여기 오지 않는다.
 */
export type SlackApp = SlackBot | "legacy";

/** 지금 설정된 서명 비밀값. 비어 있는 값은 뺀다. */
export function signingSecrets(env: Env): { app: SlackApp; secret: string }[] {
  const out: { app: SlackApp; secret: string }[] = [];
  if (env.SLACK_SIGNING_SECRET) out.push({ app: "legacy", secret: env.SLACK_SIGNING_SECRET });
  for (const bot of SLACK_BOT_NAMES) {
    if (!SLACK_BOTS[bot].buttons) continue;
    const secret = env[botSigningEnv(bot)];
    if (secret) out.push({ app: bot, secret });
  }
  return out;
}

/**
 * 어느 앱이 보낸 요청인가. 설정된 비밀값을 하나씩 대 보고 서명이 맞는 앱을 돌려준다.
 * 시각(5분)이 지났으면 어느 비밀값으로도 통과하지 않으니 바로 stale.
 */
export function matchSlackApp(input: {
  env: Env;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowSec?: number;
}): { ok: true; app: SlackApp } | { ok: false; reason: "no-secret" | "missing" | "stale" | "bad-signature" } {
  const secrets = signingSecrets(input.env);
  if (!secrets.length) return { ok: false, reason: "no-secret" };
  for (const { app, secret } of secrets) {
    const v = verifySlackSignature({ ...input, secret });
    if (v.ok) return { ok: true, app };
    if (v.reason !== "bad-signature") return v;
  }
  return { ok: false, reason: "bad-signature" };
}

/**
 * payload의 api_app_id가 그 봇의 앱 id(SLACK_<BOT>_APP_ID)와 맞는가. 앱 id를 넣지 않았으면 서명만으로 믿는다.
 * 서명은 맞는데 앱 id가 다르면 비밀값이 섞인 것이라 거절한다.
 */
export function appIdMatches(app: SlackApp, apiAppId: string | undefined, env: Env): boolean {
  if (app === "legacy") return true;
  const expected = env[botAppIdEnv(app)];
  return !expected || expected === apiAppId;
}
