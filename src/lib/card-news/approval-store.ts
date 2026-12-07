import "server-only";
// 카드뉴스 게시 승인(0086). 미리보기(card_news_preview)와 승인 기록(card_news_approval)을 읽고, 승인 한 줄을 덧붙인다.
// Repository 밖에 따로 둔 이유: 관리자 콘텐츠 화면과 승인 API만 쓰는 작은 표라, 우편펭귄 초안(penguin/store.ts)처럼
// 메모리(키 없음, 시험)와 Supabase 두 가지만 둔다. 쓰기 실패는 던진다(빈 값으로 위장하지 않는다).
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import type { CardNewsApproval, CardNewsPreview } from "./approval";

export interface CardNewsApprovalStore {
  /** 편들의 미리보기. 없는 편은 빠진다. */
  listPreviews(episodeIds: string[]): Promise<CardNewsPreview[]>;
  /** 편마다 가장 최근 승인 하나. */
  latestApprovals(episodeIds: string[]): Promise<CardNewsApproval[]>;
  /**
   * 승인 한 줄을 덧붙인다. 같은 편, 같은 올릴 시각, 같은 미리보기로 이미 남은 줄이 있으면(동시에 두 번 보낸 경우 포함)
   * 새로 쓰지 않고 그 줄을 돌려준다(0086 unique). created는 이번에 새로 썼는지.
   */
  addApproval(a: Omit<CardNewsApproval, "id" | "approvedAt">): Promise<{ approval: CardNewsApproval; created: boolean }>;
}

const sameKey = (x: Pick<CardNewsApproval, "episodeId" | "plannedAt" | "previewPreparedAt">, y: typeof x) =>
  x.episodeId === y.episodeId && Date.parse(x.plannedAt) === Date.parse(y.plannedAt) && Date.parse(x.previewPreparedAt) === Date.parse(y.previewPreparedAt);

export function createMemoryApprovalStore(seed: { previews?: CardNewsPreview[] } = {}): CardNewsApprovalStore & {
  previews: CardNewsPreview[];
  approvals: CardNewsApproval[];
} {
  const previews = [...(seed.previews ?? [])];
  const approvals: CardNewsApproval[] = [];
  let n = 0;
  return {
    previews,
    approvals,
    async listPreviews(ids) {
      return previews.filter((p) => ids.includes(p.episodeId)).map((p) => ({ ...p, slideUrls: [...p.slideUrls] }));
    },
    async latestApprovals(ids) {
      const out = new Map<string, CardNewsApproval>();
      for (const a of approvals) if (ids.includes(a.episodeId)) out.set(a.episodeId, { ...a });
      return [...out.values()];
    },
    async addApproval(a) {
      const existing = approvals.find((x) => sameKey(x, a));
      if (existing) return { approval: { ...existing }, created: false };
      const row = { ...a, id: `ap_${++n}`, approvedAt: new Date(Date.now() + n).toISOString() };
      approvals.push(row);
      return { approval: { ...row }, created: true };
    },
  };
}

type PreviewRow = { episode_id: string; slide_urls: string[]; caption: string; prepared_by: string | null; prepared_at: string };
type ApprovalRow = {
  id: string;
  episode_id: string;
  approved_by: string;
  approved_at: string;
  planned_at: string;
  slide_count: number;
  caption_sha256: string;
  preview_prepared_at: string;
};

const fromPreview = (r: PreviewRow): CardNewsPreview => ({
  episodeId: r.episode_id,
  slideUrls: r.slide_urls ?? [],
  caption: r.caption,
  preparedBy: r.prepared_by,
  preparedAt: r.prepared_at,
});
const fromApproval = (r: ApprovalRow): CardNewsApproval => ({
  id: r.id,
  episodeId: r.episode_id,
  approvedBy: r.approved_by,
  approvedAt: r.approved_at,
  plannedAt: r.planned_at,
  slideCount: r.slide_count,
  captionSha256: r.caption_sha256,
  previewPreparedAt: r.preview_prepared_at,
});

const PAGE = 1000;
/** Postgres unique 위반. */
const UNIQUE_VIOLATION = "23505";

function fail(what: string, error: { message: string }): never {
  throw new Error(`[card-news] ${what} 실패: ${error.message}`);
}

function supabaseStore(): CardNewsApprovalStore {
  const db = () => createServiceClient();
  return {
    async listPreviews(ids) {
      if (ids.length === 0) return [];
      const { data, error } = await db().from("card_news_preview").select("*").in("episode_id", ids);
      if (error) fail("미리보기 읽기", error);
      return ((data ?? []) as PreviewRow[]).map(fromPreview);
    },
    async latestApprovals(ids) {
      if (ids.length === 0) return [];
      // PostgREST는 한 번에 1천 줄까지만 준다. 잘린 채 "승인 없음"으로 보이지 않게 끝까지 넘겨 읽는다.
      const rows: ApprovalRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db()
          .from("card_news_approval")
          .select("*")
          .in("episode_id", ids)
          .order("approved_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) fail("승인 기록 읽기", error);
        rows.push(...((data ?? []) as ApprovalRow[]));
        if (!data || data.length < PAGE) break;
      }
      const out = new Map<string, CardNewsApproval>();
      for (const r of rows) if (!out.has(r.episode_id)) out.set(r.episode_id, fromApproval(r));
      return [...out.values()];
    },
    async addApproval(a) {
      const { data, error } = await db()
        .from("card_news_approval")
        .insert({
          episode_id: a.episodeId,
          approved_by: a.approvedBy,
          planned_at: a.plannedAt,
          slide_count: a.slideCount,
          caption_sha256: a.captionSha256,
          preview_prepared_at: a.previewPreparedAt,
        })
        .select("*")
        .single();
      if (error?.code === UNIQUE_VIOLATION) {
        // 같은 승인이 이미 있다(동시에 두 번 보냄). 그 줄을 돌려준다.
        const { data: rows, error: readError } = await db()
          .from("card_news_approval")
          .select("*")
          .eq("episode_id", a.episodeId)
          .eq("planned_at", a.plannedAt)
          .eq("preview_prepared_at", a.previewPreparedAt)
          .limit(1);
        if (readError) fail("이미 남은 승인 읽기", readError);
        if (!rows?.[0]) fail("승인 기록 남기기", { message: "겹친다고 했지만 기존 줄을 찾지 못했어요" });
        return { approval: fromApproval(rows[0] as ApprovalRow), created: false };
      }
      if (error || !data) fail("승인 기록 남기기", error ?? { message: "저장된 행이 없어요" });
      return { approval: fromApproval(data as ApprovalRow), created: true };
    },
  };
}

// 키가 없을 때(mock)의 저장소. MockRepository처럼 globalThis에 둬서 HMR과 라우트 사이에서 같은 것을 쓴다.
const g = globalThis as unknown as { __roamCardNewsApprovals?: ReturnType<typeof createMemoryApprovalStore> };

export function getCardNewsApprovalStore(): CardNewsApprovalStore {
  if (hasSupabase) return supabaseStore();
  g.__roamCardNewsApprovals ??= createMemoryApprovalStore();
  return g.__roamCardNewsApprovals;
}
