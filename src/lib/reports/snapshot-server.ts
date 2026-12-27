import "server-only";
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { createMemoryReportSnapshotStore, createSupabaseReportSnapshotStore, type ReportSnapshotStore } from "./snapshot-store";

let memory: ReportSnapshotStore | null = null;

/** 서버(관리자 화면)와 맥 워커용. Supabase 키가 없으면(로컬 mock) 프로세스 안 메모리 저장소. */
export function getReportSnapshotStore(): ReportSnapshotStore {
  if (hasSupabase) return createSupabaseReportSnapshotStore(createServiceClient());
  memory ??= createMemoryReportSnapshotStore();
  return memory;
}

export const MISSING_0112 = "0112(슬랙 봇 공통 기반 표)가 아직 운영에 없어요";
