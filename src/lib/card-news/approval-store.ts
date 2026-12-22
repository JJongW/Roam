import "server-only";
// 카드뉴스 게시 승인(0086). 미리보기(card_news_preview)와 승인 기록(card_news_approval)을 읽고, 승인 한 줄을 덧붙인다.
// Repository 밖에 따로 둔 이유: 관리자 콘텐츠 화면과 승인 API만 쓰는 작은 표라, 우편펭귄 초안(penguin/store.ts)처럼
// 메모리(키 없음, 시험)와 Supabase 두 가지만 둔다. 쓰기 실패는 던진다(빈 값으로 위장하지 않는다).
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { devFixtureBase } from "./dev-fixture-base";
import { slidesBundleSha256 } from "./bundle";
import { PREVIEW_BUCKET, thumbPathOf, type CardNewsApproval, type CardNewsPreview, type PreviewGateResult } from "./approval";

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
  /**
   * 편의 미리보기를 새로 쓴다(편마다 한 줄, 덮어씀). ig:publish --preview만 부른다. prepared_at이 바뀌므로
   * 그 전 승인은 지금 것이 아니게 된다(approvalIsCurrent).
   */
  savePreview(p: CardNewsPreview): Promise<void>;
  /**
   * 비공개 버킷(card-preview) 경로를 잠깐 쓰는 서명 주소로 바꾼다. 서버에서만 부른다. http로 시작하는 예전 주소는 그대로 둔다.
   * download를 주면 내려받기용 주소(파일 이름 붙음)를 만든다.
   */
  signSlides(paths: string[], opts?: { expiresIn?: number; download?: boolean }): Promise<string[]>;
  /**
   * 카드뉴스 뷰용. 장마다 썸네일(`thumb/NN.jpg`)과 원본 서명 주소. 썸네일이 없는 예전 미리보기는 원본 주소를 썸네일로 쓴다.
   * 같은 경로는 한동안 같은 주소를 돌려줘 브라우저 캐시가 맞게 한다(Supabase egress 한도, 2026-12-13). 원본 서명에 실패하면 던진다.
   */
  signPreview(paths: string[]): Promise<{ thumb: string; full: string }[]>;
  /** 편의 승인 줄 수(편 지우기 전에 같이 지워질 수를 보여 준다). */
  countApprovals(episodeId: string): Promise<number>;
  /**
   * 비공개 버킷의 미리보기 파일을 지운다(편 지우기). 장 경로마다 같은 폴더의 썸네일과 caption.txt까지. http 주소는 건드리지 않는다.
   * 실제로 지운 수를 돌려준다. 실패하면 던진다(부르는 쪽이 경고로 바꾼다. 남은 파일은 storage-cleanup이 30일 뒤 치운다).
   */
  removePreviewFiles(slidePaths: string[]): Promise<number>;
}

/** 미리보기 장 경로 → 같이 지울 파일(장, 썸네일, 폴더의 caption.txt). http 주소(예전 공개 주소)는 뺀다. */
export function previewFilesOf(slidePaths: string[]): string[] {
  const out = new Set<string>();
  for (const p of slidePaths) {
    if (/^https?:/.test(p)) continue;
    out.add(p);
    out.add(thumbPathOf(p));
    const i = p.lastIndexOf("/");
    out.add(i < 0 ? "caption.txt" : `${p.slice(0, i)}/caption.txt`);
  }
  return [...out];
}

/** 카드뉴스 뷰 서명 주소가 살아 있는 시간(초). 주소를 다시 쓰는 동안(아래) 브라우저 캐시가 맞는다. */
export const VIEW_SIGNED_TTL = 12 * 3600;
/** 남은 시간이 이보다 적으면 새로 서명한다. 화면을 열어 둔 채 넘겨 보는 시간보다 넉넉히. */
const VIEW_SIGNED_MIN_LEFT = 2 * 3600;

/** 서명 주소가 살아 있는 시간(초). 승인 화면을 열어 두고 다 넘겨 볼 만큼만. */
export const SIGNED_URL_TTL = 15 * 60;

const sameKey = (x: Pick<CardNewsApproval, "episodeId" | "plannedAt" | "previewPreparedAt">, y: typeof x) =>
  x.episodeId === y.episodeId && Date.parse(x.plannedAt) === Date.parse(y.plannedAt) && Date.parse(x.previewPreparedAt) === Date.parse(y.previewPreparedAt);

export function createMemoryApprovalStore(
  seed: { previews?: CardNewsPreview[]; signError?: string; /** 로컬 화면 확인용(dev-fixture.ts): 버킷 경로 대신 이 주소 아래 파일을 준다. */ publicBase?: string } = {},
): CardNewsApprovalStore & {
  previews: CardNewsPreview[];
  approvals: CardNewsApproval[];
  removed: string[];
} {
  const previews = [...(seed.previews ?? [])];
  const approvals: CardNewsApproval[] = [];
  const removed: string[] = [];
  let n = 0;
  return {
    previews,
    approvals,
    removed,
    async listPreviews(ids) {
      return previews.filter((p) => ids.includes(p.episodeId)).map((p) => withBundle({ ...p, slideUrls: [...p.slideUrls] }));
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
    async savePreview(p) {
      const i = previews.findIndex((x) => x.episodeId === p.episodeId);
      if (i >= 0) previews.splice(i, 1);
      previews.push({ ...p, slideUrls: [...p.slideUrls] });
    },
    async signSlides(paths, opts) {
      if (seed.signError) throw new Error(seed.signError);
      return paths.map((x) => (/^https?:/.test(x) ? x : `signed:${opts?.download ? "dl:" : ""}${x}`));
    },
    async signPreview(paths) {
      if (seed.signError) throw new Error(seed.signError);
      const sign = (x: string) => (/^https?:/.test(x) ? x : seed.publicBase ? `${seed.publicBase}/${x}` : `signed:${x}`);
      return paths.map((x) => ({ thumb: sign(thumbPathOf(x)), full: sign(x) }));
    },
    async countApprovals(id) {
      return approvals.filter((a) => a.episodeId === id).length;
    },
    async removePreviewFiles(paths) {
      const files = previewFilesOf(paths);
      removed.push(...files);
      return files.length;
    },
  };
}

/** 장 지문이 있으면 장 묶음 지문을 붙인다. */
function withBundle(p: CardNewsPreview): CardNewsPreview {
  return { ...p, bundleSha256: p.slideSha256?.length ? slidesBundleSha256(p.slideSha256) : null };
}

type PreviewRow = {
  episode_id: string;
  slide_urls: string[];
  caption: string;
  prepared_by: string | null;
  prepared_at: string;
  // 0090. 적용 전이면 select("*")에 아예 없다(undefined).
  slide_sha256?: string[] | null;
  source?: string | null;
  gate_result?: PreviewGateResult | null;
};
type ApprovalRow = {
  id: string;
  episode_id: string;
  approved_by: string;
  approved_at: string;
  planned_at: string;
  slide_count: number;
  caption_sha256: string;
  preview_prepared_at: string;
  // 0110. 적용 전이면 없다.
  slides_bundle_sha256?: string | null;
};

const fromPreview = (r: PreviewRow): CardNewsPreview => withBundle({
  episodeId: r.episode_id,
  slideUrls: r.slide_urls ?? [],
  caption: r.caption,
  preparedBy: r.prepared_by,
  preparedAt: r.prepared_at,
  slideSha256: r.slide_sha256 ?? null,
  source: r.source ?? null,
  gateResult: r.gate_result ?? null,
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
  slidesBundleSha256: r.slides_bundle_sha256 ?? null,
});

const PAGE = 1000;
/** Postgres unique 위반. */
const UNIQUE_VIOLATION = "23505";
/** 없는 칸(Postgres 42703, PostgREST 스키마 캐시 PGRST204). 0090 적용 전이다. */
const MISSING_COLUMN = new Set(["42703", "PGRST204"]);

function fail(what: string, error: { message: string }): never {
  throw new Error(`[card-news] ${what} 실패: ${error.message}`);
}

// 서버 인스턴스 하나 안에서 같은 경로의 서명 주소를 다시 쓴다(주소가 같아야 브라우저 캐시가 맞는다).
const viewSigned = new Map<string, { url: string; until: number }>();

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
      const base = {
        episode_id: a.episodeId,
        approved_by: a.approvedBy,
        planned_at: a.plannedAt,
        slide_count: a.slideCount,
        caption_sha256: a.captionSha256,
        preview_prepared_at: a.previewPreparedAt,
      };
      const insert = (row: Record<string, unknown>) => db().from("card_news_approval").insert(row).select("*").single();
      let { data, error } = await insert(a.slidesBundleSha256 ? { ...base, slides_bundle_sha256: a.slidesBundleSha256 } : base);
      // 0110(장 묶음 지문 칸) 적용 전이면 칸 없이 한 번 더 쓴다. 승인은 미리보기 시각(preview_prepared_at)에 그대로 묶여 있다.
      if (a.slidesBundleSha256 && error && MISSING_COLUMN.has(error.code ?? "")) ({ data, error } = await insert(base));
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
    async savePreview(p) {
      const { error } = await db()
        .from("card_news_preview")
        .upsert(
          {
            episode_id: p.episodeId,
            slide_urls: p.slideUrls,
            caption: p.caption,
            prepared_by: p.preparedBy,
            prepared_at: p.preparedAt,
            slide_sha256: p.slideSha256,
            source: p.source,
            gate_result: p.gateResult,
          },
          { onConflict: "episode_id" },
        );
      if (error && MISSING_COLUMN.has(error.code ?? "")) fail("미리보기 남기기", { message: "장 지문 칸이 없어요. 마이그레이션 0090을 먼저 적용해 주세요" });
      if (error) fail("미리보기 남기기", error);
    },
    async signSlides(paths, opts) {
      const out = [...paths];
      const idx = paths.flatMap((x, i) => (/^https?:/.test(x) ? [] : [i]));
      if (idx.length === 0) return out;
      const bucket = db().storage.from(PREVIEW_BUCKET);
      const expiresIn = opts?.expiresIn ?? SIGNED_URL_TTL;
      // download: true면 원래 파일 이름(01.jpg, caption.txt)으로 내려받게 한다.
      const { data, error } = await bucket.createSignedUrls(
        idx.map((i) => paths[i]),
        expiresIn,
        opts?.download ? { download: true } : undefined,
      );
      if (error || !data) fail("카드 장 주소 만들기", error ?? { message: "주소가 없어요" });
      data.forEach((d, k) => {
        if (d.error || !d.signedUrl) fail("카드 장 주소 만들기", { message: `${paths[idx[k]]}: ${d.error ?? "주소가 없어요"}` });
        out[idx[k]] = d.signedUrl;
      });
      return out;
    },
    async signPreview(paths) {
      const now = Date.now();
      const fresh = (p: string) => {
        const hit = viewSigned.get(p);
        return hit && hit.until - now > VIEW_SIGNED_MIN_LEFT * 1000 ? hit.url : null;
      };
      const wanted = [...new Set(paths.flatMap((p) => (/^https?:/.test(p) ? [] : [p, thumbPathOf(p)])))].filter((p) => !fresh(p));
      if (wanted.length) {
        const { data, error } = await db().storage.from(PREVIEW_BUCKET).createSignedUrls(wanted, VIEW_SIGNED_TTL);
        if (error || !data) fail("카드 장 주소 만들기", error ?? { message: "주소가 없어요" });
        // 없는 썸네일(예전 미리보기)은 항목마다 error로 온다. 기억하지 않고 원본으로 대신한다.
        data.forEach((d, k) => {
          if (!d.error && d.signedUrl) viewSigned.set(wanted[k], { url: d.signedUrl, until: now + VIEW_SIGNED_TTL * 1000 });
        });
      }
      return paths.map((p) => {
        if (/^https?:/.test(p)) return { thumb: p, full: p };
        const full = fresh(p);
        if (!full) fail("카드 장 주소 만들기", { message: `${p}: 주소가 없어요` });
        return { thumb: fresh(thumbPathOf(p)) ?? full, full };
      });
    },
    async countApprovals(id) {
      // head:true 카운트는 없는 표에도 에러를 내지 않는다(CLAUDE.md). 줄을 읽어 센다(편 하나라 몇 줄뿐이다).
      const { data, error } = await db().from("card_news_approval").select("id").eq("episode_id", id).limit(1000);
      if (error) fail("승인 줄 세기", error);
      return (data ?? []).length;
    },
    async removePreviewFiles(paths) {
      const files = previewFilesOf(paths);
      if (files.length === 0) return 0;
      // 없는 파일(썸네일이 없는 예전 미리보기 등)은 응답에서 빠질 뿐 실패가 아니다.
      const { data, error } = await db().storage.from(PREVIEW_BUCKET).remove(files);
      if (error) fail("미리보기 파일 지우기", error);
      return (data ?? []).length;
    },
  };
}

// 키가 없을 때(mock)의 저장소. MockRepository처럼 globalThis에 둬서 HMR과 라우트 사이에서 같은 것을 쓴다.
const g = globalThis as unknown as { __roamCardNewsApprovals?: ReturnType<typeof createMemoryApprovalStore> };

export function getCardNewsApprovalStore(): CardNewsApprovalStore {
  if (hasSupabase) return supabaseStore();
  g.__roamCardNewsApprovals ??= createMemoryApprovalStore({ publicBase: devFixtureBase() ?? undefined });
  return g.__roamCardNewsApprovals;
}
