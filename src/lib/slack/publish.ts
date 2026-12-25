// 봇이 슬랙에 보내는 공용 길. 2026-12-22 Ted 결정(공통 기반).
// 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
//
// 1. upsert: 같은 대상(봇, 종류, 대상 키)은 새로 보내지 않고 원래 메시지를 고친다(chat.update). 이력은 그 메시지 스레드에.
//    원래 메시지가 지워졌으면(message_not_found) 새로 보내고 표를 덮는다. 대상이 끝나면 close로 마지막 글을 고치고 닫는다.
// 2. 보낸 것과 실패를 slack_log 한 표에 남긴다. 실패하면 점검비버 채널로 알린다(failure.ts, 같은 실패는 묶음).
// 3. 슬랙 보내기가 먼저고 기록은 그 뒤다. 기록이 실패해도(DB 막힘) 보내기는 성공으로 끝난다 — 운영 DB가 막혀도 슬랙은 간다.
//    표를 못 읽으면 새로 보낸다(같은 대상이 두 번 보일 수는 있어도 조용히 빠지지 않는다).
// dry-run 클라이언트면 기록하지 않는다.
import { SLACK_BOTS } from "./bots";
import { SlackApiError, type PostInput, type SlackClient } from "./client";
import type { FailureReporter } from "./failure";
import type { SlackLogEntry, SlackMessageRow, SlackRecordStore, SlackTarget } from "./records";
import { kstToday } from "@/lib/tokki/dates";

/** 원래 메시지가 없어 고칠 수 없을 때 슬랙이 주는 코드. 이때는 새로 보낸다. */
const GONE = new Set(["message_not_found", "cant_update_message", "channel_not_found", "is_archived"]);

/** 하루에 같은 대상을 알리는 상한(공통 규칙 4: 브리핑 1 + 상황 1). */
export const DAILY_NOTIFY_MAX = 2;

/** 오늘 이 대상을 한 번 더 알려도 되나. 고치기(update)는 알림이 아니라 세지 않는다 — 부르는 쪽이 notify를 켠 것만 센다. */
export function canNotify(row: Pick<SlackMessageRow, "notifyDay" | "notifyCount"> | null, today: string, max = DAILY_NOTIFY_MAX): boolean {
  if (!row || row.notifyDay !== today) return true;
  return row.notifyCount < max;
}

export interface RecordedSlackDeps {
  client: SlackClient;
  /** null이면 기록하지 않는다(키 없음). dry-run 클라이언트도 기록하지 않는다. */
  store: SlackRecordStore | null;
  /** null이면 실패를 로그로만 남긴다. */
  reportFailure?: FailureReporter | null;
  nowMs?: () => number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface UpsertInput {
  text: string;
  blocks?: unknown[];
  /** 새로 보낼 때의 채널. 비우면 봇의 기본 채널. */
  channel?: string;
  /** 변화 이력 한 줄. 있으면 메시지 스레드에 단다(새 메시지면 그 스레드 첫 줄). */
  threadNote?: string;
  /** 이번 일을 "알림"으로 셀까(하루 상한). 기본 true. 숫자만 고치는 조용한 갱신이면 false. */
  notify?: boolean;
}

export type UpsertResult = { mode: "posted" | "updated"; channel: string; ts: string };

const WHAT: Record<"post" | "update" | "thread", (channel: string) => string> = {
  post: (c) => `${c}에 보내지 못했어요.`,
  update: (c) => `${c}의 메시지를 고치지 못했어요.`,
  thread: (c) => `${c} 스레드에 달지 못했어요.`,
};

export function createRecordedSlack(deps: RecordedSlackDeps) {
  const { client } = deps;
  const store = client.dryRun ? null : deps.store;
  const now = deps.nowMs ?? Date.now;
  const log = deps.log ?? ((msg, extra) => console.log(msg, extra ?? ""));

  async function record(e: Omit<SlackLogEntry, "bot">) {
    if (!store) return;
    try {
      await store.appendLog({ ...e, bot: client.bot });
    } catch (err) {
      log("[slack] 보낸 기록 쓰기 실패", { bot: client.bot, error: err instanceof Error ? err.message.split("\n")[0] : String(err) });
    }
  }

  async function failed(action: "post" | "update" | "thread", e: unknown, ctx: { channel?: string; kind?: string; targetKey?: string }) {
    const code = e instanceof SlackApiError ? e.code : e instanceof Error ? e.message : String(e);
    await record({ action: "fail", ok: false, kind: ctx.kind ?? null, targetKey: ctx.targetKey ?? null, channel: ctx.channel ?? null, summary: action, error: code });
    if (deps.reportFailure) await deps.reportFailure({ bot: client.bot, what: WHAT[action](ctx.channel ?? `#${SLACK_BOTS[client.bot].channel}`), step: action, error: e }).catch(() => {});
  }

  /** 새 메시지 하나(대상 없이). 브리핑처럼 매번 새로 보내는 글. */
  async function post(input: PostInput & { kind?: string; targetKey?: string }): Promise<{ channel: string; ts: string }> {
    const action = input.threadTs ? "thread" : "post";
    try {
      const r = await client.postMessage(input);
      await record({ action, ok: true, kind: input.kind ?? null, targetKey: input.targetKey ?? null, channel: r.channel, ts: r.ts, summary: input.text });
      return r;
    } catch (e) {
      await failed(action, e, { channel: input.channel, kind: input.kind, targetKey: input.targetKey });
      throw e;
    }
  }

  async function readRow(t: SlackTarget): Promise<SlackMessageRow | null> {
    if (!store) return null;
    try {
      return await store.getMessage(t);
    } catch (e) {
      log("[slack] 메시지 표 읽기 실패, 새로 보내요", { bot: t.bot, kind: t.kind, error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
      return null;
    }
  }

  async function saveRow(row: Parameters<SlackRecordStore["saveMessage"]>[0]) {
    if (!store) return;
    try {
      await store.saveMessage(row);
    } catch (e) {
      log("[slack] 메시지 표 쓰기 실패", { bot: row.bot, kind: row.kind, error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
    }
  }

  /** 같은 대상이면 원래 메시지를 고치고, 없거나 닫혔거나 지워졌으면 새로 보낸다. */
  async function upsert(target: { kind: string; targetKey: string }, input: UpsertInput): Promise<UpsertResult> {
    const t: SlackTarget = { bot: client.bot, ...target };
    const row = await readRow(t);
    const today = kstToday(now());
    let result: UpsertResult | null = null;

    if (row && !row.closedAt) {
      try {
        await client.updateMessage({ channel: row.channel, ts: row.ts, text: input.text, blocks: input.blocks });
        await record({ action: "update", ok: true, kind: t.kind, targetKey: t.targetKey, channel: row.channel, ts: row.ts, summary: input.text });
        result = { mode: "updated", channel: row.channel, ts: row.ts };
      } catch (e) {
        if (!(e instanceof SlackApiError && GONE.has(e.code))) {
          await failed("update", e, { channel: row.channel, ...target });
          throw e;
        }
        log("[slack] 원래 메시지가 없어 새로 보내요", { bot: t.bot, kind: t.kind, code: e.code });
      }
    }
    if (!result) {
      const r = await post({ text: input.text, blocks: input.blocks, channel: input.channel, ...target });
      result = { mode: "posted", channel: r.channel, ts: r.ts };
    }

    if (input.threadNote) {
      // 이력 줄이 실패해도 본 메시지는 이미 맞다. 실패는 post가 기록하고 알린다.
      await post({ text: input.threadNote, channel: result.channel, threadTs: result.ts, ...target }).catch(() => {});
    }

    const counts = input.notify !== false;
    const sameDay = !!row && !row.closedAt && result.mode === "updated" && row.notifyDay === today;
    const base = sameDay ? row!.notifyCount : 0;
    await saveRow({
      ...t,
      channel: result.channel,
      ts: result.ts,
      notifyDay: counts || sameDay ? today : null,
      notifyCount: base + (counts ? 1 : 0),
    });
    return result;
  }

  /** 대상이 끝났다. 마지막 글로 고치고(있으면) 닫는다. 다음 변화 때는 새 메시지를 만든다. */
  async function close(target: { kind: string; targetKey: string }, input?: { text: string; blocks?: unknown[] }): Promise<boolean> {
    const t: SlackTarget = { bot: client.bot, ...target };
    const row = await readRow(t);
    if (!row || row.closedAt) return false;
    if (input) {
      try {
        await client.updateMessage({ channel: row.channel, ts: row.ts, text: input.text, blocks: input.blocks });
        await record({ action: "update", ok: true, kind: t.kind, targetKey: t.targetKey, channel: row.channel, ts: row.ts, summary: input.text });
      } catch (e) {
        if (!(e instanceof SlackApiError && GONE.has(e.code))) {
          await failed("update", e, { channel: row.channel, ...target });
          throw e;
        }
      }
    }
    if (store) {
      try {
        await store.closeMessage(t, new Date(now()).toISOString());
      } catch (e) {
        log("[slack] 메시지 닫기 실패", { bot: t.bot, kind: t.kind, error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
      }
    }
    return true;
  }

  /** 오늘 이 대상을 더 알려도 되나(하루 상한). 표를 못 읽으면 true — 빠지는 것보다 한 번 더 보이는 쪽이 낫다. */
  async function mayNotify(target: { kind: string; targetKey: string }, max = DAILY_NOTIFY_MAX): Promise<boolean> {
    return canNotify(await readRow({ bot: client.bot, ...target }), kstToday(now()), max);
  }

  return { bot: client.bot, dryRun: client.dryRun, post, upsert, close, mayNotify };
}

export type RecordedSlack = ReturnType<typeof createRecordedSlack>;
