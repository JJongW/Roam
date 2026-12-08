import "server-only";
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { isMissingTableError } from "@/lib/repositories/errors";
import { createMemoryDecisionInboxStore, createSupabaseDecisionInboxStore, type DecisionInboxStore } from "./decision-inbox-store";
import type { DecisionItem } from "./decision-inbox";

let memory: DecisionInboxStore | null = null;

/** 서버(화면, API)용. Supabase 키가 없으면(로컬 mock, 시험) 프로세스 안 메모리 저장소. */
export function getDecisionInboxStore(): DecisionInboxStore {
  if (hasSupabase) return createSupabaseDecisionInboxStore(createServiceClient());
  memory ??= createMemoryDecisionInboxStore();
  return memory;
}

/** 시험용: 메모리 저장소를 비운다. */
export function resetDecisionInboxMemory() {
  memory = null;
}

export const MISSING_0096 = "0096(결정으로 넘어온 것 표)이 아직 운영에 없어요";

export type DecisionLoad = { state: "ok"; items: DecisionItem[] } | { state: "missing" } | { state: "error" };

/** 화면용. 던지지 않는다 — 표가 없으면 missing, 못 읽으면 error. */
export async function loadDecisions(store: DecisionInboxStore = getDecisionInboxStore()): Promise<DecisionLoad> {
  try {
    return { state: "ok", items: await store.list() };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error("[decisions] 결정으로 넘어온 것 읽기 실패", e);
    return { state: "error" };
  }
}
