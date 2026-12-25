// 점검비버가 한 회차에 운영 DB에서 읽는 것 전부. 필요한 칸만 고르고, 숫자는 count head로 센다.
// 2026-12-22 Ted 결정(비버 1차). 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md
//
// 12-13 운영 DB 전송 한도 초과의 주범이 비버였다(한 회차 요청 267번, 본문 30.7MB, gzip 약 5.4MB). 관리자 홈 계산(loadAdminToday)을
// 통째로 돌며 브랜드 그래프, 부스 목록, 초안 후보 1,100줄, 오류 로그 select *를 매번 읽었다.
// 여기는 그 대신 숫자 하나씩만 세고, 무거운 계산(데이터 이슈, 연락 대기)은 지문(줄 수와 마지막 고친 시각)이 바뀐 회차에만 부른다(worker/beaver.ts).
//
// Repository 밖에 둔 이유: 맥 워커만 쓰는 좁은 읽기라 records.ts, metric-alert-store.ts처럼 Supabase 클라이언트를 바로 받는다.
// 읽기 실패는 던진다(빈 목록으로 위장하지 않는다). 쓰기는 없다.
import type { SupabaseClient } from "@supabase/supabase-js";

export interface FairRow {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
}

export interface DraftArticle {
  id: string;
  title: string;
  createdAt: string;
}

export interface PendingEpisode {
  id: string;
  exhibitionId: string;
  no: number;
  title: string;
  plannedAt: string;
  status: string;
}

export interface IssueRow {
  path: string | null;
  message: string;
  createdAt: string;
}

export interface BeaverReads {
  fairs(): Promise<FairRow[]>;
  /** 승인 대기 아티클(오래된 것부터, 상한까지). */
  articleDrafts(limit: number): Promise<{ rows: DraftArticle[]; total: number }>;
  /** 승인 대기에서 빠진 아티클의 지금 상태. */
  articleStatuses(ids: string[]): Promise<{ id: string; status: string }[]>;
  /** 올리지 않았고 보류도 아닌, 올릴 시각이 since 뒤인 편. */
  pendingEpisodes(sinceIso: string): Promise<PendingEpisode[]>;
  /** 편마다 승인한 게시 시각들(0086). */
  approvals(episodeIds: string[]): Promise<{ episodeId: string; plannedAt: string }[]>;
  countLinkCandidates(): Promise<number>;
  countPendingDrafts(): Promise<number>;
  countIssuesSince(iso: string): Promise<number>;
  issuesSince(iso: string, limit: number): Promise<IssueRow[]>;
  /** 행사 하나의 데이터 이슈 지문: 부스 수와 저작 정보 마지막 고친 시각. */
  dataFingerprint(exhibitionId: string): Promise<string>;
  /** 기록 어긋남(평가 있는데 다녀온 시각 없음) 수. 모든 행사 합. */
  countNoteMismatch(): Promise<number>;
  /** 연락 대기 지문: 출전 허락 줄 수와 마지막 고친 시각, 연락처 마지막 고친 시각. */
  contactFingerprint(): Promise<string>;
}

function fail(what: string, error: { message: string; code?: string }): never {
  const e = new Error(`${what}: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  throw e;
}

type Res<T> = { data: T | null; error: { message: string; code?: string } | null; count?: number | null };

function rowsOr<T>(what: string, r: Res<T[]>): T[] {
  if (r.error) fail(what, r.error);
  return r.data ?? [];
}

function countOr(what: string, r: Res<unknown>): number {
  if (r.error) fail(what, r.error);
  if (typeof r.count !== "number") throw new Error(`${what}: 숫자가 오지 않았어요`);
  return r.count;
}

/** in 목록이 길면 주소 길이 상한에 걸린다. 비버가 묻는 id는 수십 개라 100개씩이면 넉넉하다. */
async function chunked<T>(ids: string[], run: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await run(ids.slice(i, i + 100))));
  return out;
}

const HEAD = { count: "exact", head: true } as const;

export function createSupabaseBeaverReads(db: SupabaseClient): BeaverReads {
  return {
    async fairs() {
      const r = await db.from("exhibition").select("id, slug, name, start_date, end_date").order("start_date", { ascending: false }).limit(200);
      return rowsOr<Record<string, string>>("행사 목록", r).map((x) => ({
        id: x.id,
        slug: x.slug,
        name: x.name,
        startDate: x.start_date,
        endDate: x.end_date ?? x.start_date,
      }));
    },
    async articleDrafts(limit) {
      const r = await db
        .from("article")
        .select("id, title, created_at", { count: "exact" })
        .eq("status", "draft")
        .order("created_at", { ascending: true })
        .limit(limit);
      const rows = rowsOr<Record<string, string>>("승인 대기 아티클", r).map((x) => ({ id: x.id, title: x.title, createdAt: x.created_at }));
      return { rows, total: typeof r.count === "number" ? r.count : rows.length };
    },
    async articleStatuses(ids) {
      if (!ids.length) return [];
      return chunked(ids, async (slice) =>
        rowsOr<{ id: string; status: string }>("아티클 상태", await db.from("article").select("id, status").in("id", slice)),
      );
    },
    async pendingEpisodes(sinceIso) {
      const r = await db
        .from("card_news_episode")
        .select("id, exhibition_id, no, title, planned_at, status")
        .not("status", "in", "(posted,held)")
        .is("posted_at", null)
        .gte("planned_at", sinceIso)
        .order("planned_at", { ascending: true })
        .limit(100);
      return rowsOr<Record<string, unknown>>("승인 대기 카드뉴스", r).map((x) => ({
        id: String(x.id),
        exhibitionId: String(x.exhibition_id),
        no: Number(x.no),
        title: String(x.title ?? ""),
        plannedAt: String(x.planned_at),
        status: String(x.status),
      }));
    },
    async approvals(episodeIds) {
      if (!episodeIds.length) return [];
      return chunked(episodeIds, async (slice) =>
        rowsOr<{ episode_id: string; planned_at: string }>(
          "카드뉴스 승인",
          await db.from("card_news_approval").select("episode_id, planned_at").in("episode_id", slice),
        ).map((x) => ({ episodeId: x.episode_id, plannedAt: x.planned_at })),
      );
    },
    async countLinkCandidates() {
      return countOr("브랜드 확인 대기", await db.from("exhibitor_link_candidate").select("id", HEAD).eq("status", "pending"));
    },
    async countPendingDrafts() {
      return countOr("초안 검수 대기", await db.from("enrichment_candidate").select("id", HEAD).eq("status", "pending"));
    },
    async countIssuesSince(iso) {
      return countOr("새 오류 수", await db.from("issue_log").select("id", HEAD).gt("created_at", iso));
    },
    async issuesSince(iso, limit) {
      const r = await db
        .from("issue_log")
        .select("path, message, created_at")
        .gt("created_at", iso)
        .order("created_at", { ascending: false })
        .limit(limit);
      return rowsOr<{ path: string | null; message: string; created_at: string }>("오류 로그", r).map((x) => ({
        path: x.path,
        message: x.message,
        createdAt: x.created_at,
      }));
    },
    async dataFingerprint(exhibitionId) {
      const [booths, last] = await Promise.all([
        db.from("booth").select("id", HEAD).eq("exhibition_id", exhibitionId),
        db
          .from("booth_enrichment")
          .select("updated_at, booth!inner(exhibition_id)")
          .eq("booth.exhibition_id", exhibitionId)
          .order("updated_at", { ascending: false })
          .limit(1),
      ]);
      const n = countOr("부스 수", booths);
      const at = rowsOr<{ updated_at: string }>("저작 정보 시각", last)[0]?.updated_at ?? "-";
      return `${n}|${at}`;
    },
    async countNoteMismatch() {
      return countOr(
        "기록 어긋남 수",
        await db.from("booth_note").select("booth_id", HEAD).not("verdict", "is", null).is("visited_at", null),
      );
    },
    async contactFingerprint() {
      const [perm, permLast, outreachLast] = await Promise.all([
        db.from("participant_permission").select("participant_id", HEAD),
        db.from("participant_permission").select("updated_at").order("updated_at", { ascending: false }).limit(1),
        db.from("brand_outreach").select("updated_at").order("updated_at", { ascending: false }).limit(1),
      ]);
      const n = countOr("출전 허락 수", perm);
      const a = rowsOr<{ updated_at: string }>("출전 허락 시각", permLast)[0]?.updated_at ?? "-";
      const b = rowsOr<{ updated_at: string }>("연락처 시각", outreachLast)[0]?.updated_at ?? "-";
      return `${n}|${a}|${b}`;
    },
  };
}
