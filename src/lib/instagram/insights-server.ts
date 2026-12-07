import "server-only";
import { env, hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import type { IgInsightsStore } from "./insights";
import { createMemoryInsightsStore, createSupabaseInsightsStore } from "./insights-store";

/** 서버(화면, API, cron)용. Supabase 키가 없으면(로컬 mock) 빈 메모리 저장소 — 화면은 "기록 없음"이 된다. */
export function getInsightsStore(): IgInsightsStore {
  return hasSupabase ? createSupabaseInsightsStore(createServiceClient()) : createMemoryInsightsStore();
}

export const igGraphVersion = () => env.IG_GRAPH_VERSION ?? "v23.0";
