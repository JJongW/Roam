// 슬랙 봇 공통 기록 저장소(0112): 메시지 ts 표(slack_message)와 보낸 기록(slack_log). 2026-12-22 Ted 결정, 공통 기반.
// 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
//
// Repository 밖에 따로 둔 이유: 맥 워커만 쓰는 작은 표 둘이라 지표 알림(metric-alert-store.ts)처럼 메모리(키 없음, 시험)와
// Supabase 두 가지만 둔다. 읽기와 쓰기 실패는 던진다. 삼키는 건 부르는 쪽(publish.ts)이 정한다 — 보내기를 막지 않게.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SlackBot } from "./bots";

/** 같은 대상을 가리키는 열쇠. (봇, 종류, 대상 키)가 같으면 같은 메시지다. */
export interface SlackTarget {
  bot: SlackBot;
  /** 코드가 정하는 종류(예: beaver-item, tokki-task, failure). 40자까지. */
  kind: string;
  /** 대상 열쇠(할 일 id, 감시 항목 이름, 실패 묶음 열쇠). 200자까지. */
  targetKey: string;
}

export interface SlackMessageRow extends SlackTarget {
  channel: string;
  ts: string;
  /** 마지막으로 알린 KST 날(YYYY-MM-DD). */
  notifyDay: string | null;
  /** notifyDay에 알린 횟수. */
  notifyCount: number;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SlackLogAction = "post" | "update" | "thread" | "fail";

export interface SlackLogEntry {
  bot: SlackBot;
  action: SlackLogAction;
  ok: boolean;
  kind?: string | null;
  targetKey?: string | null;
  channel?: string | null;
  ts?: string | null;
  /** 보낸 글 앞부분. 저장할 때 200자로 자른다. */
  summary?: string | null;
  /** 실패 이유 첫 줄. 저장할 때 500자로 자른다. */
  error?: string | null;
}

export interface SlackRecordStore {
  getMessage(t: SlackTarget): Promise<SlackMessageRow | null>;
  /** 새로 보냈거나 고친 메시지를 적는다(같은 열쇠면 덮는다). closedAt을 비운다. */
  saveMessage(row: SlackTarget & { channel: string; ts: string; notifyDay: string | null; notifyCount: number }): Promise<void>;
  /** 대상이 끝났다(해소됨). 다음 변화 때 새 메시지를 만든다. */
  closeMessage(t: SlackTarget, at: string): Promise<void>;
  appendLog(e: SlackLogEntry): Promise<void>;
}

export const SUMMARY_MAX = 200;
export const ERROR_MAX = 500;

/** 기록에 남길 첫 줄. 줄바꿈을 걷고 길이를 자른다. */
export function clip(s: string | null | undefined, max: number): string | null {
  if (!s) return null;
  const one = s.replace(/\s+/g, " ").trim();
  return one ? one.slice(0, max) : null;
}

const keyOf = (t: SlackTarget) => `${t.bot}\u0000${t.kind}\u0000${t.targetKey}`;

export function createMemorySlackRecordStore(): SlackRecordStore & { messages: Map<string, SlackMessageRow>; logs: SlackLogEntry[] } {
  const messages = new Map<string, SlackMessageRow>();
  const logs: SlackLogEntry[] = [];
  return {
    messages,
    logs,
    async getMessage(t) {
      const r = messages.get(keyOf(t));
      return r ? { ...r } : null;
    },
    async saveMessage(row) {
      const now = new Date().toISOString();
      const prev = messages.get(keyOf(row));
      messages.set(keyOf(row), {
        bot: row.bot,
        kind: row.kind,
        targetKey: row.targetKey,
        channel: row.channel,
        ts: row.ts,
        notifyDay: row.notifyDay,
        notifyCount: row.notifyCount,
        closedAt: null,
        createdAt: prev && prev.ts === row.ts ? prev.createdAt : now,
        updatedAt: now,
      });
    },
    async closeMessage(t, at) {
      const r = messages.get(keyOf(t));
      if (r) messages.set(keyOf(t), { ...r, closedAt: at, updatedAt: at });
    },
    async appendLog(e) {
      logs.push({ ...e, summary: clip(e.summary, SUMMARY_MAX), error: clip(e.error, ERROR_MAX) });
    },
  };
}

function fail(what: string, error: { message: string; code?: string }): never {
  const e = new Error(`${what}: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  throw e;
}

type MessageRow = {
  bot: SlackBot;
  kind: string;
  target_key: string;
  channel: string;
  ts: string;
  notify_day: string | null;
  notify_count: number;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

const MESSAGE_COLS = "bot, kind, target_key, channel, ts, notify_day, notify_count, closed_at, created_at, updated_at";

export function createSupabaseSlackRecordStore(db: SupabaseClient): SlackRecordStore {
  return {
    async getMessage(t) {
      const { data, error } = await db
        .from("slack_message")
        .select(MESSAGE_COLS)
        .eq("bot", t.bot)
        .eq("kind", t.kind)
        .eq("target_key", t.targetKey)
        .maybeSingle();
      if (error) fail("슬랙 메시지 표 읽기", error);
      if (!data) return null;
      const r = data as MessageRow;
      return {
        bot: r.bot,
        kind: r.kind,
        targetKey: r.target_key,
        channel: r.channel,
        ts: r.ts,
        notifyDay: r.notify_day,
        notifyCount: r.notify_count ?? 0,
        closedAt: r.closed_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    },
    async saveMessage(row) {
      const now = new Date().toISOString();
      // 돌려받지 않는다(전송량). created_at은 처음 만든 때로 남는다(덮은 때는 updated_at).
      const { error } = await db.from("slack_message").upsert(
        {
          bot: row.bot,
          kind: row.kind,
          target_key: row.targetKey,
          channel: row.channel,
          ts: row.ts,
          notify_day: row.notifyDay,
          notify_count: row.notifyCount,
          closed_at: null,
          updated_at: now,
        },
        { onConflict: "bot,kind,target_key" },
      );
      if (error) fail("슬랙 메시지 표 쓰기", error);
    },
    async closeMessage(t, at) {
      const { error } = await db
        .from("slack_message")
        .update({ closed_at: at, updated_at: at })
        .eq("bot", t.bot)
        .eq("kind", t.kind)
        .eq("target_key", t.targetKey);
      if (error) fail("슬랙 메시지 닫기", error);
    },
    async appendLog(e) {
      const { error } = await db.from("slack_log").insert({
        bot: e.bot,
        action: e.action,
        ok: e.ok,
        kind: e.kind ?? null,
        target_key: e.targetKey ?? null,
        channel: e.channel ?? null,
        ts: e.ts ?? null,
        summary: clip(e.summary, SUMMARY_MAX),
        error: clip(e.error, ERROR_MAX),
      });
      if (error) fail("슬랙 기록 쓰기", error);
    },
  };
}
