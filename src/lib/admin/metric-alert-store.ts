// 지표 나빠짐 기준, 바로 알림 기록, 분석 문장 표(0094) 저장소. 2026-12-08 Ted PRD 인터뷰 14.
// Repository 밖에 따로 둔 이유: 지표 화면, 홈, 지표부엉이만 쓰는 작은 표 셋이라 인스타 성과(insights-store.ts)처럼
// 메모리(키 없음, 시험)와 Supabase 두 가지만 둔다. 읽기와 쓰기 실패는 던진다(빈 값으로 위장하지 않는다).
// 0094 적용 전이면 isMissingTableError로 가려 화면은 기본 기준과 "0094 적용 전"을 보인다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseThresholds, type MetricThresholds } from "./metric-thresholds";
import type { MetricAnalysis } from "./metric-analysis";

export interface SavedThresholds {
  thresholds: MetricThresholds;
  updatedBy: string | null;
  updatedAt: string;
}

export interface MetricAlertStore {
  /** 저장한 기준. 저장한 적이 없으면 null(기본값을 쓴다). */
  getThresholds(): Promise<SavedThresholds | null>;
  saveThresholds(t: MetricThresholds, by: string | null): Promise<void>;
  /** 같은 경고(행사, 종류, KST 날)를 하루 한 번만 보내려고 먼저 잡는다. 이미 잡혀 있으면 false. */
  claimAlert(key: { fairId: string; kind: string; day: string }, text: string): Promise<boolean>;
  /** 보내기에 실패하면 잡은 것을 푼다(다음 회차에 다시 보낸다). */
  releaseAlert(key: { fairId: string; kind: string; day: string }): Promise<void>;
  getAnalysis(fairId: string): Promise<MetricAnalysis | null>;
  /** 행사 하나에 한 번. 이미 있으면 false(덮지 않는다). */
  insertAnalysis(a: MetricAnalysis): Promise<boolean>;
}

export function createMemoryMetricAlertStore(): MetricAlertStore & { sent: Map<string, string>; analyses: Map<string, MetricAnalysis> } {
  let saved: SavedThresholds | null = null;
  const sent = new Map<string, string>();
  const analyses = new Map<string, MetricAnalysis>();
  const k = (x: { fairId: string; kind: string; day: string }) => `${x.fairId}\u0000${x.kind}\u0000${x.day}`;
  return {
    sent,
    analyses,
    async getThresholds() {
      return saved ? { ...saved, thresholds: { ...saved.thresholds } } : null;
    },
    async saveThresholds(t, by) {
      saved = { thresholds: { ...t }, updatedBy: by, updatedAt: new Date().toISOString() };
    },
    async claimAlert(key, text) {
      if (sent.has(k(key))) return false;
      sent.set(k(key), text);
      return true;
    },
    async releaseAlert(key) {
      sent.delete(k(key));
    },
    async getAnalysis(fairId) {
      const a = analyses.get(fairId);
      return a ? structuredClone(a) : null;
    },
    async insertAnalysis(a) {
      if (analyses.has(a.fairId)) return false;
      analyses.set(a.fairId, structuredClone(a));
      return true;
    },
  };
}

const UNIQUE_VIOLATION = "23505";

function fail(what: string, error: { message: string; code?: string }): never {
  const e = new Error(`${what}: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  throw e;
}

type AnalysisRow = {
  fair_id: string;
  status: MetricAnalysis["status"];
  sentences: MetricAnalysis["sentences"];
  facts: MetricAnalysis["facts"];
  reason: string | null;
  dropped: number;
  written_at: string;
};

export function createSupabaseMetricAlertStore(db: SupabaseClient): MetricAlertStore {
  return {
    async getThresholds() {
      const { data, error } = await db.from("metric_alert_setting").select("thresholds, updated_by, updated_at").eq("id", "default").maybeSingle();
      if (error) fail("나빠짐 기준 읽기", error);
      if (!data) return null;
      return { thresholds: parseThresholds(data.thresholds), updatedBy: (data.updated_by as string | null) ?? null, updatedAt: data.updated_at as string };
    },
    async saveThresholds(t, by) {
      const { error } = await db
        .from("metric_alert_setting")
        .upsert({ id: "default", thresholds: t, updated_by: by, updated_at: new Date().toISOString() }, { onConflict: "id" });
      if (error) fail("나빠짐 기준 저장", error);
    },
    async claimAlert(key, text) {
      const { error } = await db.from("metric_alert_sent").insert({ fair_id: key.fairId, kind: key.kind, day: key.day, text: text.slice(0, 500) });
      if (!error) return true;
      if (error.code === UNIQUE_VIOLATION) return false;
      fail("바로 알림 기록", error);
    },
    async releaseAlert(key) {
      const { error } = await db.from("metric_alert_sent").delete().eq("fair_id", key.fairId).eq("kind", key.kind).eq("day", key.day);
      if (error) fail("바로 알림 기록 풀기", error);
    },
    async getAnalysis(fairId) {
      const { data, error } = await db
        .from("metric_analysis")
        .select("fair_id, status, sentences, facts, reason, dropped, written_at")
        .eq("fair_id", fairId)
        .maybeSingle();
      if (error) fail("분석 문장 읽기", error);
      if (!data) return null;
      const r = data as AnalysisRow;
      return {
        fairId: r.fair_id,
        status: r.status,
        sentences: Array.isArray(r.sentences) ? r.sentences : [],
        facts: Array.isArray(r.facts) ? r.facts : [],
        reason: r.reason,
        dropped: r.dropped ?? 0,
        writtenAt: r.written_at,
      };
    },
    async insertAnalysis(a) {
      const { error } = await db.from("metric_analysis").insert({
        fair_id: a.fairId,
        status: a.status,
        sentences: a.sentences,
        facts: a.facts,
        reason: a.reason,
        dropped: a.dropped,
        written_at: a.writtenAt,
      });
      if (!error) return true;
      if (error.code === UNIQUE_VIOLATION) return false;
      fail("분석 문장 저장", error);
    },
  };
}
