import "server-only";
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { isMissingTableError } from "@/lib/repositories/errors";
import { DEFAULT_THRESHOLDS, type MetricThresholds } from "./metric-thresholds";
import { createMemoryMetricAlertStore, createSupabaseMetricAlertStore, type MetricAlertStore } from "./metric-alert-store";

let memory: MetricAlertStore | null = null;

/** 서버(화면, API)와 맥 워커용. Supabase 키가 없으면(로컬 mock) 프로세스 안 메모리 저장소. */
export function getMetricAlertStore(): MetricAlertStore {
  if (hasSupabase) return createSupabaseMetricAlertStore(createServiceClient());
  memory ??= createMemoryMetricAlertStore();
  return memory;
}

export const MISSING_0093 = "0093(지표 기준과 분석 표)가 아직 운영에 없어요";

export interface ThresholdsLoad {
  thresholds: MetricThresholds;
  /** saved: 관리자에서 바꾼 값, default: 저장한 적 없음, missing: 0093 적용 전, error: 읽기 실패(기본값으로 판정). */
  source: "saved" | "default" | "missing" | "error";
  updatedBy?: string | null;
  updatedAt?: string;
}

/** 지금 쓰는 기준. 던지지 않는다 — 못 읽으면 기본값으로 판정하고 그 까닭을 source로 알린다. */
export async function loadThresholds(store: MetricAlertStore = getMetricAlertStore()): Promise<ThresholdsLoad> {
  try {
    const saved = await store.getThresholds();
    return saved ? { thresholds: saved.thresholds, source: "saved", updatedBy: saved.updatedBy, updatedAt: saved.updatedAt } : { thresholds: DEFAULT_THRESHOLDS, source: "default" };
  } catch (e) {
    if (isMissingTableError(e)) return { thresholds: DEFAULT_THRESHOLDS, source: "missing" };
    console.error("[metrics] 나빠짐 기준 읽기 실패", e);
    return { thresholds: DEFAULT_THRESHOLDS, source: "error" };
  }
}
