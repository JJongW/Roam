// 게시 뒤 사진 정리의 Supabase 연결(목록 읽기, 지우기, 편과 미리보기 읽기). 규칙은 storage-cleanup.ts가 정한다.
// 클라이언트는 호출자가 넘긴다: cron은 createServiceClient(), CLI(scripts/storage-cleanup.ts)는 env로 만든 서비스 롤 클라이언트.
// 읽기 실패를 빈 목록으로 위장하지 않는다(CLAUDE.md "없음과 비어 있음"). 빈 목록이면 "편을 모르는 사진"이 늘어 더 지우게 된다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { MissingTableError, isMissingTableError } from "@/lib/repositories/errors";
import type { CardNewsStatus } from "@/lib/types";
import type { CleanupData, CleanupEpisode, CleanupStorage, StoredObject } from "./storage-cleanup";

const PAGE = 1000;

export function supabaseCleanupStorage(db: SupabaseClient): CleanupStorage {
  return {
    async list(bucket) {
      const { data: b, error: bucketError } = await db.storage.getBucket(bucket);
      if (bucketError || !b) {
        // 버킷이 없으면 없다고 돌려준다(빈 버킷과 다르다). 그 밖의 실패는 던진다.
        if (bucketError && /not.?found|does not exist/i.test(bucketError.message)) return null;
        throw new Error(`[storage-cleanup] 버킷 ${bucket} 확인 실패: ${bucketError?.message ?? "응답 없음"}`);
      }
      const out: StoredObject[] = [];
      // list()는 한 폴더만 보여 준다. 폴더(id가 null)는 따라 내려간다.
      const walk = async (prefix: string): Promise<void> => {
        // 서버가 한 번에 주는 개수를 PAGE보다 적게 막아 둘 수 있어, 받은 만큼 넘기고 빈 쪽이 올 때까지 읽는다.
        for (let offset = 0; ; ) {
          const { data, error } = await db.storage.from(bucket).list(prefix, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
          if (error) throw new Error(`[storage-cleanup] ${bucket}/${prefix} 목록 실패: ${error.message}`);
          for (const f of data ?? []) {
            const path = prefix ? `${prefix}/${f.name}` : f.name;
            if (f.id === null) await walk(path);
            else {
              const size = (f.metadata as { size?: unknown } | null)?.size;
              out.push({ bucket, path, createdAt: f.created_at, size: typeof size === "number" ? size : null });
            }
          }
          if (!data || data.length === 0) break;
          offset += data.length;
        }
      };
      await walk("");
      return out;
    },
    async remove(bucket, paths) {
      if (paths.length === 0) return [];
      const { data, error } = await db.storage.from(bucket).remove(paths);
      if (error) throw new Error(`[storage-cleanup] ${bucket} 지우기 실패: ${error.message}`);
      return (data ?? []).map((f) => f.name);
    },
  };
}

/**
 * 끊어 읽은 줄 수가 전체 개수와 같은지 본다. 서버 max_rows가 한 번에 주는 줄을 PAGE보다 적게 막아 두면 "덜 받은 쪽"이 조용히
 * 끝난 것처럼 보인다. 그러면 편과 잇지 못한 사진이 "편을 모르는 사진"이 되어 더 지우게 되니, 지우기 전에 멈춘다.
 */
function assertComplete(what: string, got: number, total: number | null) {
  if (total === null) throw new Error(`[storage-cleanup] ${what} 전체 개수를 받지 못해 멈췄어요`);
  if (got !== total) throw new Error(`[storage-cleanup] ${what}를 ${total}줄 중 ${got}줄만 읽어 멈췄어요`);
}

type EpisodeRow = { id: string; no: number; status: CardNewsStatus; posted_at: string | null; exhibition: { slug: string } | { slug: string }[] | null };

export function supabaseCleanupData(db: SupabaseClient): CleanupData {
  return {
    async episodes() {
      const rows: EpisodeRow[] = [];
      let total: number | null = null;
      for (let from = 0; ; ) {
        const { data, error, count } = await db
          .from("card_news_episode")
          .select("id, no, status, posted_at, exhibition:exhibition_id(slug)", { count: "exact" })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          if (isMissingTableError(error)) throw new MissingTableError("card_news_episode", error.code);
          throw new Error(`[storage-cleanup] 카드뉴스 편 읽기 실패: ${error.message}`);
        }
        total ??= count;
        rows.push(...((data ?? []) as unknown as EpisodeRow[]));
        from += data?.length ?? 0;
        if (!data || data.length === 0 || rows.length >= (total ?? Infinity)) break;
      }
      assertComplete("카드뉴스 편", rows.length, total);
      return rows.map((r): CleanupEpisode => {
        const ex = Array.isArray(r.exhibition) ? r.exhibition[0] : r.exhibition;
        // 박람회 slug를 모르면 그 편 사진을 "편을 모르는 사진"으로 잘못 볼 수 있다. 멈춘다.
        if (!ex?.slug) throw new Error(`[storage-cleanup] 편 ${r.id}의 박람회 slug를 읽지 못했어요`);
        return { id: r.id, no: r.no, status: r.status, postedAt: r.posted_at, slug: ex.slug };
      });
    },
    async previewPaths() {
      const out: { episodeId: string; paths: string[] }[] = [];
      let total: number | null = null;
      for (let from = 0; ; ) {
        const { data, error, count } = await db
          .from("card_news_preview")
          .select("episode_id, slide_urls", { count: "exact" })
          .order("episode_id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          // 0086 적용 전이면 --preview가 남긴 줄도, 비공개 버킷 사진도 있을 수 없다.
          if (isMissingTableError(error)) return [];
          throw new Error(`[storage-cleanup] 미리보기 읽기 실패: ${error.message}`);
        }
        total ??= count;
        for (const r of (data ?? []) as { episode_id: string; slide_urls: string[] | null }[]) out.push({ episodeId: r.episode_id, paths: r.slide_urls ?? [] });
        from += data?.length ?? 0;
        if (!data || data.length === 0 || out.length >= (total ?? Infinity)) break;
      }
      assertComplete("미리보기", out.length, total);
      return out;
    },
  };
}
