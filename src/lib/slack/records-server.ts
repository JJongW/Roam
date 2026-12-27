import "server-only";
// 맥 워커가 봇 하나를 여는 한 줄: 슬랙 클라이언트 + 기록(0112) + 실패 알림(점검비버).
// 다음 봇별 PR에서 worker/*.ts가 createSlackClient 대신 이걸 부른다. 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { botTokenEnv, type SlackBot } from "./bots";
import { createSlackClient, type SlackClient } from "./client";
import { createFailureReporter } from "./failure";
import { createRecordedSlack, type RecordedSlack } from "./publish";
import { createMemorySlackRecordStore, createSupabaseSlackRecordStore, type SlackRecordStore } from "./records";

let memory: SlackRecordStore | null = null;

/** Supabase 키가 없으면(로컬 mock) 프로세스 안 메모리 저장소. */
export function getSlackRecordStore(): SlackRecordStore {
  if (hasSupabase) return createSupabaseSlackRecordStore(createServiceClient());
  memory ??= createMemorySlackRecordStore();
  return memory;
}

export interface BotSlackOptions {
  dryRun?: boolean;
  env?: Record<string, string | undefined>;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

/**
 * 봇 하나의 기록되는 슬랙. 점검비버 토큰이 없으면 실패 알림은 로그로만 남는다(봇은 그대로 돈다).
 * 봇 자신의 토큰이 없으면 createSlackClient가 던진다(지금과 같다).
 */
export function openBotSlack(bot: SlackBot, opts: BotSlackOptions = {}): { client: SlackClient; slack: RecordedSlack } {
  const env = opts.env ?? process.env;
  const client = createSlackClient({ bot, env, dryRun: opts.dryRun });
  const store = opts.dryRun ? null : getSlackRecordStore();
  let beaver: SlackClient | null = null;
  if (bot === "beaver") beaver = client;
  else if (opts.dryRun || env[botTokenEnv("beaver")]) beaver = createSlackClient({ bot: "beaver", env, dryRun: opts.dryRun });
  const reportFailure = createFailureReporter({ beaver, store, log: opts.log });
  return { client, slack: createRecordedSlack({ client, store, reportFailure, log: opts.log }) };
}
