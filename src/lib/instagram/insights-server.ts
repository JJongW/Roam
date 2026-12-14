import "server-only";
import { env, hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { graphGetter, type GraphGet, type IgInsightsStore } from "./insights";
import { createMemoryInsightsStore, createSupabaseInsightsStore } from "./insights-store";
import { createTokenStore, loadIgToken } from "./token";

/** 서버(화면, API, cron)용. Supabase 키가 없으면(로컬 mock) 빈 메모리 저장소 — 화면은 "기록 없음"이 된다. */
export function getInsightsStore(): IgInsightsStore {
  return hasSupabase ? createSupabaseInsightsStore(createServiceClient()) : createMemoryInsightsStore();
}

export const igGraphVersion = () => env.IG_GRAPH_VERSION ?? "v23.0";

/**
 * 읽기 전용 Graph 호출(인스타 게시물 잇기의 주소 찾기). 토큰은 cron과 같은 로더(ig_token > env)로만 구하고 밖으로 내지 않는다.
 * 토큰이 없으면 null — 부르는 쪽이 "수집 뒤 목록에서 고르기"로 안내한다.
 */
export async function getIgGraph(): Promise<GraphGet | null> {
  const token = await loadIgToken(hasSupabase ? createTokenStore(createServiceClient()) : null, env.IG_ACCESS_TOKEN).catch(() => undefined);
  return token ? graphGetter({ token, version: igGraphVersion() }) : null;
}
