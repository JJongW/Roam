// 날짜별 리포트 스냅샷(0112 report_snapshot). 2026-12-22 Ted 결정(공통 기반, 봇 기획서 공통 규칙 12).
// "슬랙은 짧게, 페이지는 전부, 스냅샷은 보존": 봇이 그날 한 번 계산한 결과를 JSON으로 넣고, /reports/<봇>/<날짜>는 읽기만 한다.
// 처음 넣은 값을 덮지 않는다(계산이 바뀌어도 과거 스냅샷은 그대로). 다시 계산하지 않아 운영 DB 전송량도 늘지 않는다.
// 메모리(키 없음, 시험)와 Supabase 두 가지. 실패는 던진다.
import type { SupabaseClient } from "@supabase/supabase-js";

export const REPORT_BOTS = {
  owl: { label: "지표부엉이", title: "지표" },
  chamsae: { label: "소식참새", title: "소식" },
} as const;

export type ReportBot = keyof typeof REPORT_BOTS;
export const REPORT_BOT_NAMES = Object.keys(REPORT_BOTS) as ReportBot[];

export const isReportBot = (s: string): s is ReportBot => (REPORT_BOT_NAMES as string[]).includes(s);
export const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export interface ReportSnapshot {
  bot: ReportBot;
  day: string;
  version: number;
  data: unknown;
  createdAt: string;
}

export interface ReportSnapshotStore {
  /** 처음이면 넣고 true, 그 날이 이미 있으면 덮지 않고 false. */
  insert(s: { bot: ReportBot; day: string; version: number; data: unknown }): Promise<boolean>;
  get(bot: ReportBot, day: string): Promise<ReportSnapshot | null>;
  /** 날짜 목록(최근 것 먼저). 내용은 읽지 않는다. */
  listDays(bot: ReportBot, limit?: number): Promise<string[]>;
}

/** 페이지 링크(슬랙 글에 단다). 실제 화면은 관리자 안(/admin/reports)이고 /reports는 그리로 보낸다. */
export function reportPath(bot: ReportBot, day: string): string {
  return `/reports/${bot}/${day}`;
}

export function createMemoryReportSnapshotStore(): ReportSnapshotStore & { rows: Map<string, ReportSnapshot> } {
  const rows = new Map<string, ReportSnapshot>();
  const k = (bot: string, day: string) => `${bot}\u0000${day}`;
  return {
    rows,
    async insert(s) {
      if (rows.has(k(s.bot, s.day))) return false;
      rows.set(k(s.bot, s.day), { ...s, data: structuredClone(s.data), createdAt: new Date().toISOString() });
      return true;
    },
    async get(bot, day) {
      const r = rows.get(k(bot, day));
      return r ? { ...r, data: structuredClone(r.data) } : null;
    },
    async listDays(bot, limit = 60) {
      return [...rows.values()]
        .filter((r) => r.bot === bot)
        .map((r) => r.day)
        .sort((a, b) => b.localeCompare(a))
        .slice(0, limit);
    },
  };
}

const UNIQUE_VIOLATION = "23505";

function fail(what: string, error: { message: string; code?: string }): never {
  const e = new Error(`${what}: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  throw e;
}

export function createSupabaseReportSnapshotStore(db: SupabaseClient): ReportSnapshotStore {
  return {
    async insert(s) {
      const { error } = await db.from("report_snapshot").insert({ bot: s.bot, day: s.day, version: s.version, data: s.data });
      if (!error) return true;
      if (error.code === UNIQUE_VIOLATION) return false;
      fail("리포트 스냅샷 쓰기", error);
    },
    async get(bot, day) {
      const { data, error } = await db.from("report_snapshot").select("bot, day, version, data, created_at").eq("bot", bot).eq("day", day).maybeSingle();
      if (error) fail("리포트 스냅샷 읽기", error);
      if (!data) return null;
      return { bot: data.bot as ReportBot, day: data.day as string, version: data.version as number, data: data.data, createdAt: data.created_at as string };
    },
    async listDays(bot, limit = 60) {
      const { data, error } = await db.from("report_snapshot").select("day").eq("bot", bot).order("day", { ascending: false }).limit(limit);
      if (error) fail("리포트 날짜 읽기", error);
      return (data ?? []).map((r) => r.day as string);
    },
  };
}
