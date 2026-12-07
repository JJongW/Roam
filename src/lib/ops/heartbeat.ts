import type { Repository } from "@/lib/repositories/types";

/**
 * 봇 한 번 실행을 bot_heartbeat(0085)에 남긴다. 맥 워커(worker/heartbeat.ts)와 Vercel Cron(/api/cron/*)이 같이 쓴다.
 * 기록이 실패해도 봇은 멈추지 않는다(저장소가 loggedWrite로 로그만 남긴다). fn의 오류는 기록한 뒤 그대로 다시 던진다.
 * error에는 오류 첫 줄만 남긴다. 비밀값을 담은 오류 문장을 만들지 않는 것은 각 봇의 몫이다.
 */
export async function withHeartbeat<T>(
  repo: Pick<Repository, "recordBotHeartbeat">,
  bot: string,
  host: string,
  fn: () => Promise<T>,
  summarize?: (result: T) => string | null,
): Promise<T> {
  const startedAt = new Date().toISOString();
  try {
    const result = await fn();
    await safeRecord(repo, { bot, kind: "run", ok: true, summary: summarize?.(result) ?? null, error: null, host, startedAt });
    return result;
  } catch (e) {
    await safeRecord(repo, { bot, kind: "run", ok: false, summary: null, error: firstLine(e), host, startedAt });
    throw e;
  }
}

export const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 400);

/** 한 줄만 남긴다(던지지 않는다). Vercel Cron처럼 감쌀 함수가 없는 곳에서 쓴다. */
export const recordRun = (repo: Pick<Repository, "recordBotHeartbeat">, row: Parameters<Repository["recordBotHeartbeat"]>[0]) =>
  safeRecord(repo, row);

async function safeRecord(repo: Pick<Repository, "recordBotHeartbeat">, row: Parameters<Repository["recordBotHeartbeat"]>[0]) {
  try {
    await repo.recordBotHeartbeat(row);
  } catch (e) {
    console.error(`[heartbeat] ${row.bot} 기록 실패: ${firstLine(e)}`);
  }
}

/** 계속 도는 워커(펭귄, 상시 워커, 자동 태깅)가 살아 있음을 남기는 간격. 매 회 돌 때마다 쓰면 하루 수만 행이 된다. */
export const ALIVE_EVERY_MS = 10 * 60_000;

/**
 * 계속 도는 워커의 살아 있음 표시. 루프마다 부르면 ALIVE_EVERY_MS에 한 번만 쓴다.
 * 루프 오류가 나면 ok=false로 바로 쓴다(같은 간격 안에서는 한 번만).
 */
export function alivePinger(repo: Pick<Repository, "recordBotHeartbeat">, bot: string, host: string, now: () => number = Date.now) {
  let lastOk = 0;
  let lastFail = 0;
  return async (error?: unknown) => {
    const t = now();
    if (error === undefined) {
      if (t - lastOk < ALIVE_EVERY_MS) return;
      lastOk = t;
      await safeRecord(repo, { bot, kind: "alive", ok: true, summary: null, error: null, host, startedAt: null });
    } else {
      if (t - lastFail < ALIVE_EVERY_MS) return;
      lastFail = t;
      await safeRecord(repo, { bot, kind: "alive", ok: false, summary: null, error: firstLine(error), host, startedAt: null });
    }
  };
}
