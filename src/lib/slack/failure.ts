// 봇 실패를 점검비버 채널(#어드민)에 알린다. 같은 실패가 하루에 여러 번 나면 새 메시지를 쌓지 않고 한 메시지를 고친다.
// 2026-12-22 Ted 결정(공통 기반). 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md "실패 알림"
//
// 묶는 열쇠 = (봇, 무엇을 하다, 실패 코드). 같은 열쇠가 같은 KST 날에 또 나면 그 메시지의 숫자와 마지막 시각만 고친다.
// 날이 바뀌면 새 메시지다(어제 메시지를 고치면 오늘 알림이 묻힌다).
// 기록 표(slack_message)를 못 읽어도(DB 막힘) 알림은 보낸다. 그때는 이 프로세스 안에서만 묶는다.
// 이 모듈이 보내다 실패하면 로그만 남긴다(실패 알림이 실패를 다시 알리며 돌지 않게).
import { SLACK_BOTS, type SlackBot } from "./bots";
import { kstStamp } from "./ack";
import { SlackApiError, type SlackClient } from "./client";
import { clip, type SlackRecordStore } from "./records";
import { kstToday } from "@/lib/tokki/dates";

export const FAILURE_KIND = "failure";

export interface FailureInput {
  /** 실패한 봇. */
  bot: SlackBot;
  /** 무엇을 하다 실패했나(해요체 한 문장). 예: "#지표에 보내지 못했어요." */
  what: string;
  /** 같은 실패를 묶는 열쇠의 앞부분(예: post, update, report). */
  step: string;
  error: unknown;
}

/** 실패 코드. 슬랙 API 오류는 코드(channel_not_found 등), 그 밖은 첫 줄에서 숫자를 걷어 낸 앞부분. */
export function failureCode(error: unknown): string {
  if (error instanceof SlackApiError) return error.code;
  const msg = error instanceof Error ? error.message : String(error);
  return (clip(msg.split("\n")[0], 80) ?? "unknown").replace(/\d+/g, "#");
}

export function failureKey(f: Pick<FailureInput, "bot" | "step" | "error">): string {
  return `${f.bot}:${f.step}:${failureCode(f.error)}`.slice(0, 200);
}

/** 알림 본문. 짧은 해요체, 꾸밈말 없음(2026-12-22 Ted 결정). */
export function failureText(f: FailureInput, count: number, nowMs: number): string {
  const reason = f.error instanceof SlackApiError ? f.error.code : (clip(f.error instanceof Error ? f.error.message : String(f.error), 200) ?? "이유 없음");
  const lines = [`${SLACK_BOTS[f.bot].label}: ${f.what}`, `이유: ${reason}`];
  lines.push(count > 1 ? `오늘 같은 실패 ${count}번, 마지막 ${kstStamp(nowMs)}` : `시각: ${kstStamp(nowMs)}`);
  return lines.join("\n");
}

export type FailureReporter = (f: FailureInput) => Promise<void>;

export interface FailureReporterDeps {
  /** 점검비버 클라이언트. 토큰이 없어 못 만들었으면 null — 로그만 남긴다. */
  beaver: SlackClient | null;
  /** null이면 기록 없이(프로세스 안에서만 묶는다). */
  store: SlackRecordStore | null;
  nowMs?: () => number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export function createFailureReporter(deps: FailureReporterDeps): FailureReporter {
  const now = deps.nowMs ?? Date.now;
  const log = deps.log ?? ((msg, extra) => console.error(msg, extra ?? ""));
  /** DB를 못 읽을 때 쓰는 프로세스 안 묶음. */
  const local = new Map<string, { day: string; channel: string; ts: string; count: number }>();

  return async (f) => {
    const key = failureKey(f);
    const nowMs = now();
    const day = kstToday(nowMs);
    log("[slack] 봇 실패", { bot: f.bot, step: f.step, code: failureCode(f.error) });
    if (!deps.beaver) return;
    if (deps.beaver.dryRun) {
      log("[slack] 실패 알림(dry-run)", { text: failureText(f, 1, nowMs) });
      return;
    }
    const target = { bot: "beaver" as const, kind: FAILURE_KIND, targetKey: key };
    let prev: { channel: string; ts: string; count: number } | null = null;
    try {
      if (deps.store) {
        const row = await deps.store.getMessage(target);
        if (row && !row.closedAt && row.notifyDay === day) prev = { channel: row.channel, ts: row.ts, count: row.notifyCount };
      }
    } catch (e) {
      log("[slack] 실패 묶음 읽기 실패, 프로세스 안에서만 묶어요", { error: failureCode(e) });
    }
    const mem = local.get(key);
    if (!prev && mem && mem.day === day) prev = mem;

    try {
      const count = (prev?.count ?? 0) + 1;
      const text = failureText(f, count, nowMs);
      let channel: string;
      let ts: string;
      if (prev) {
        await deps.beaver.updateMessage({ channel: prev.channel, ts: prev.ts, text });
        ({ channel, ts } = prev);
      } else {
        ({ channel, ts } = await deps.beaver.postMessage({ text }));
      }
      local.set(key, { day, channel, ts, count });
      if (deps.store) {
        await deps.store
          .saveMessage({ ...target, channel, ts, notifyDay: day, notifyCount: count })
          .catch((e) => log("[slack] 실패 묶음 쓰기 실패", { error: failureCode(e) }));
        await deps.store
          .appendLog({ bot: "beaver", action: prev ? "update" : "post", ok: true, kind: FAILURE_KIND, targetKey: key, channel, ts, summary: text })
          .catch(() => {});
      }
    } catch (e) {
      // 실패 알림 자신의 실패는 다시 알리지 않는다.
      log("[slack] 실패 알림을 보내지 못했어요", { error: failureCode(e) });
    }
  };
}
