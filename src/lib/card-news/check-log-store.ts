import "server-only";
// 카드뉴스 편의 검사 기록 저장소(0092). 승인 저장소(approval-store.ts)처럼 Repository 밖에 메모리와 Supabase 두 가지만 둔다.
// 쓰기와 읽기 실패는 던진다(빈 값으로 위장하지 않는다). 부르는 쪽(ig:publish, 기록 명령, 화면)이 이유를 보여 준다.
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { isCheckStep, type CardNewsCheck } from "./check-log";

export interface CardNewsCheckStore {
  /** 한 줄 덧붙이기. */
  add(row: Omit<CardNewsCheck, "id" | "checkedAt"> & { checkedAt?: string }): Promise<CardNewsCheck>;
  /** 편들의 기록 전부(최근 것 먼저). */
  list(episodeIds: string[]): Promise<CardNewsCheck[]>;
}

const byNewest = (a: CardNewsCheck, b: CardNewsCheck) => b.checkedAt.localeCompare(a.checkedAt);

export function createMemoryCheckStore(seed: CardNewsCheck[] = []): CardNewsCheckStore & { rows: CardNewsCheck[] } {
  const rows = [...seed];
  let n = 0;
  return {
    rows,
    async add(r) {
      const row = { ...r, id: `ck_${++n}`, checkedAt: r.checkedAt ?? new Date(Date.now() + n).toISOString() };
      rows.push(row);
      return { ...row };
    },
    async list(ids) {
      return rows.filter((r) => ids.includes(r.episodeId)).map((r) => ({ ...r })).sort(byNewest);
    },
  };
}

type Row = {
  id: string;
  episode_id: string;
  step: string;
  result: string;
  checked_at: string;
  source: string;
  summary: string | null;
  detail: Record<string, unknown> | null;
};

/** 표에 없는 값(나중에 단계가 늘어난 줄 등)은 화면에서 빼고 지어내지 않는다. */
const fromRow = (r: Row): CardNewsCheck | null =>
  isCheckStep(r.step) && (r.result === "pass" || r.result === "fail")
    ? { id: r.id, episodeId: r.episode_id, step: r.step, result: r.result, checkedAt: r.checked_at, source: r.source, summary: r.summary, detail: r.detail }
    : null;

const PAGE = 1000;

function fail(what: string, error: { message: string }): never {
  throw new Error(`[card-news] ${what} 실패: ${error.message}`);
}

function supabaseStore(): CardNewsCheckStore {
  const db = () => createServiceClient();
  return {
    async add(r) {
      const { data, error } = await db()
        .from("card_news_check")
        .insert({
          episode_id: r.episodeId,
          step: r.step,
          result: r.result,
          source: r.source,
          summary: r.summary,
          detail: r.detail,
          ...(r.checkedAt ? { checked_at: r.checkedAt } : {}),
        })
        .select("*")
        .single();
      if (error || !data) fail("검사 기록 남기기", error ?? { message: "저장된 행이 없어요" });
      const row = fromRow(data as Row);
      if (!row) fail("검사 기록 남기기", { message: "저장된 행을 읽지 못했어요" });
      return row;
    },
    async list(ids) {
      if (!ids.length) return [];
      // 한 번에 1천 줄까지라 끝까지 넘겨 읽는다. 잘린 채 "기록 없음"으로 보이지 않게.
      const rows: Row[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db()
          .from("card_news_check")
          .select("*")
          .in("episode_id", ids)
          .order("checked_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) fail("검사 기록 읽기", error);
        rows.push(...((data ?? []) as Row[]));
        if (!data || data.length < PAGE) break;
      }
      return rows.flatMap((r) => fromRow(r) ?? []);
    },
  };
}

const g = globalThis as unknown as { __roamCardNewsChecks?: ReturnType<typeof createMemoryCheckStore> };

export function getCardNewsCheckStore(): CardNewsCheckStore {
  if (hasSupabase) return supabaseStore();
  g.__roamCardNewsChecks ??= createMemoryCheckStore();
  return g.__roamCardNewsChecks;
}
