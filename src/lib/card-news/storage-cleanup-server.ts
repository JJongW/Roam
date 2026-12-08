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
        for (let offset = 0; ; offset += PAGE) {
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
          if (!data || data.length < PAGE) break;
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

type EpisodeRow = { id: string; no: number; status: CardNewsStatus; posted_at: string | null; exhibition: { slug: string } | { slug: string }[] | null };

export function supabaseCleanupData(db: SupabaseClient): CleanupData {
  return {
    async episodes() {
      const rows: EpisodeRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from("card_news_episode")
          .select("id, no, status, posted_at, exhibition:exhibition_id(slug)")
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          if (isMissingTableError(error)) throw new MissingTableError("card_news_episode", error.code);
          throw new Error(`[storage-cleanup] 카드뉴스 편 읽기 실패: ${error.message}`);
        }
        rows.push(...((data ?? []) as unknown as EpisodeRow[]));
        if (!data || data.length < PAGE) break;
      }
      return rows.map((r): CleanupEpisode => {
        const ex = Array.isArray(r.exhibition) ? r.exhibition[0] : r.exhibition;
        // 박람회 slug를 모르면 그 편 사진을 "편을 모르는 사진"으로 잘못 볼 수 있다. 멈춘다.
        if (!ex?.slug) throw new Error(`[storage-cleanup] 편 ${r.id}의 박람회 slug를 읽지 못했어요`);
        return { id: r.id, no: r.no, status: r.status, postedAt: r.posted_at, slug: ex.slug };
      });
    },
    async previewPaths() {
      const out: { episodeId: string; paths: string[] }[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from("card_news_preview")
          .select("episode_id, slide_urls")
          .order("episode_id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          // 0086 적용 전이면 --preview가 남긴 줄도, 비공개 버킷 사진도 있을 수 없다.
          if (isMissingTableError(error)) return [];
          throw new Error(`[storage-cleanup] 미리보기 읽기 실패: ${error.message}`);
        }
        for (const r of (data ?? []) as { episode_id: string; slide_urls: string[] | null }[]) out.push({ episodeId: r.episode_id, paths: r.slide_urls ?? [] });
        if (!data || data.length < PAGE) break;
      }
      return out;
    },
  };
}
