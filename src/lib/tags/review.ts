// 취향 태그 검토 규칙(0083). mock과 supabase 저장소가 같이 쓰는 순수 함수만 둔다.
// 기획 Roam-design docs/product/2026-12-02_취향-태그-시스템-PRD.md 4-1절.
import type {
  AssetTag,
  BrandTag,
  TagCandidate,
  TagReviewLog,
  TagReviewQueue,
  TagReviewQueueItem,
  TagVerdictInput,
  TaxonomyAxis,
  TaxonomyFacet,
  TaxonomyTag,
} from "@/lib/types";

/** 이 값보다 확신이 낮은 자동 태그는 사람이 꼭 본다[가설: P1 시범 뒤 다시 정한다]. */
export const LOW_CONFIDENCE = 0.7;

/** 한국 날짜 하루의 시작(UTC ISO). 검토 화면 "오늘 본 수"의 기준이다. */
/** 갈래 한글 이름(검토 화면). what 축은 "무엇". */
export const FACET_LABEL: Record<TaxonomyFacet | "what", string> = {
  what: "무엇",
  style: "스타일",
  material: "재료",
  color: "색",
  motif: "모티프",
  technique: "기법",
  mood: "분위기",
};

/** 태그 이름: 한글 대표 이름, 없으면 영어 이름, 없으면 id. */
export function tagLabel(t: Pick<TaxonomyTag, "id" | "nameKo" | "nameEn">): string {
  return t.nameKo?.trim() || t.nameEn?.trim() || t.id;
}

/**
 * 태그마다 조상 이름 목록(맨 위부터, 자기 자신 포함). 깊이가 3단까지라 몇 번만 읽는다.
 * get은 저장소의 getTaxonomyTags다. 고리가 있어도 멈춘다.
 */
export async function collectTagPaths(
  tags: TaxonomyTag[],
  get: (ids: string[]) => Promise<TaxonomyTag[]>,
): Promise<Record<string, string[]>> {
  const known = new Map(tags.map((t) => [t.id, t]));
  for (let round = 0; round < 8; round++) {
    const missing = [...new Set([...known.values()].map((t) => t.parentId).filter((id): id is string => !!id && !known.has(id)))];
    if (missing.length === 0) break;
    const got = await get(missing);
    if (got.length === 0) break;
    for (const t of got) known.set(t.id, t);
  }
  const out: Record<string, string[]> = {};
  for (const t of tags) {
    const path: string[] = [];
    const seen = new Set<string>();
    let cur: TaxonomyTag | undefined = t;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      path.unshift(tagLabel(cur));
      cur = cur.parentId ? known.get(cur.parentId) : undefined;
    }
    out[t.id] = path;
  }
  return out;
}

export function kstDayStartIso(at: Date = new Date()): string {
  const kst = new Date(at.getTime() + 9 * 3600_000);
  const midnightKstAsUtc = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600_000;
  return new Date(midnightKstAsUtc).toISOString();
}

/**
 * 박람회 하나의 검토 큐. 태그나 후보가 하나라도 있는 브랜드를 담는다(다 본 곳도 담아 "N / 전체"를 센다).
 * 순서: 안 본 것이 남은 곳 → (priorityExhibitorIds를 주면) 정답 묶음 브랜드 → 꼭 볼 곳(확신 낮은 태그나 후보)
 * → 가장 낮은 확신이 낮은 순 → 후보 많은 순 → 이름 순. priorityExhibitorIds를 안 주면 순서는 예전과 같다.
 */
export function buildReviewQueue(input: {
  exhibitionId: string;
  participants: { exhibitorId: string; displayName: string }[];
  brandTags: Pick<BrandTag, "exhibitorId" | "verdict" | "confidence" | "reviewedAt">[];
  assetTags: Pick<AssetTag, "exhibitorId" | "verdict" | "confidence" | "reviewedAt">[];
  candidates: Pick<TagCandidate, "exhibitorId" | "status">[];
  /** "오늘"의 시작(UTC ISO). 기본은 지금의 한국 날짜. */
  todayStartIso?: string;
  /**
   * 먼저 볼 브랜드(정답 묶음, lib/tags/learning/gold.ts). 안 본 것이 남은 곳 사이에서만 앞으로 온다.
   * 박람회를 넘는 정답 묶음을 먼저 채워야 규칙을 바꿀 때 잴 기준이 생긴다(docs/decisions/2026-12-03_태그-학습-고리.md).
   */
  priorityExhibitorIds?: string[];
}): TagReviewQueue {
  const names = new Map<string, string>();
  for (const p of input.participants) if (!names.has(p.exhibitorId)) names.set(p.exhibitorId, p.displayName);
  const today = input.todayStartIso ?? kstDayStartIso();
  const rows = new Map<string, TagReviewQueueItem>();
  const row = (exhibitorId: string) => {
    let r = rows.get(exhibitorId);
    if (!r) {
      r = {
        exhibitorId,
        name: names.get(exhibitorId) ?? exhibitorId,
        pendingTags: 0,
        lowConfidenceTags: 0,
        pendingAssetTags: 0,
        pendingCandidates: 0,
        minConfidence: null,
        needsReview: false,
        totalTags: 0,
        done: true,
      };
      rows.set(exhibitorId, r);
    }
    return r;
  };
  const low = (c: number | null) => c == null || c < LOW_CONFIDENCE;
  const seeMin = (r: TagReviewQueueItem, c: number | null) => {
    if (c != null && (r.minConfidence == null || c < r.minConfidence)) r.minConfidence = c;
  };
  let reviewedToday = 0;
  let replacedToday = 0;
  const seeReviewed = (t: { verdict: string; reviewedAt: string | null }) => {
    if (t.verdict === "pending" || !t.reviewedAt || t.reviewedAt < today) return;
    reviewedToday += 1;
    if (t.verdict === "replaced") replacedToday += 1;
  };
  for (const t of input.brandTags) {
    if (!names.has(t.exhibitorId)) continue;
    const r = row(t.exhibitorId);
    r.totalTags += 1;
    seeReviewed(t);
    if (t.verdict !== "pending") continue;
    r.pendingTags += 1;
    if (low(t.confidence)) r.lowConfidenceTags += 1;
    seeMin(r, t.confidence);
  }
  for (const t of input.assetTags) {
    if (!names.has(t.exhibitorId)) continue;
    const r = row(t.exhibitorId);
    seeReviewed(t);
    if (t.verdict !== "pending") continue;
    r.pendingAssetTags += 1;
    if (low(t.confidence)) r.lowConfidenceTags += 1;
    seeMin(r, t.confidence);
  }
  for (const c of input.candidates) {
    if (c.status !== "pending" || !c.exhibitorId || !names.has(c.exhibitorId)) continue;
    row(c.exhibitorId).pendingCandidates += 1;
  }
  const items = [...rows.values()];
  for (const r of items) {
    r.done = r.pendingTags === 0 && r.pendingAssetTags === 0;
    r.needsReview = r.lowConfidenceTags > 0 || r.pendingCandidates > 0;
  }
  const priority = new Set(input.priorityExhibitorIds ?? []);
  const first = (r: TagReviewQueueItem) => Number(!r.done && priority.has(r.exhibitorId));
  items.sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      first(b) - first(a) ||
      Number(b.needsReview) - Number(a.needsReview) ||
      (a.minConfidence ?? -1) - (b.minConfidence ?? -1) ||
      b.pendingCandidates - a.pendingCandidates ||
      a.name.localeCompare(b.name, "ko"),
  );
  return {
    exhibitionId: input.exhibitionId,
    items,
    remaining: items.filter((r) => !r.done).length,
    reviewedToday,
    replacedToday,
  };
}

/** 그 줄이 실제로 붙는 태그. 바꾼 줄은 고른 태그, 아님은 없음(null), 안 본 줄과 맞음은 그 태그. */
export function effectiveTagId(t: Pick<BrandTag, "tagId" | "verdict" | "replacementTagId">): string | null {
  if (t.verdict === "wrong") return null;
  if (t.verdict === "replaced") return t.replacementTagId;
  return t.tagId;
}

/** 검토 하나가 바꿀 칸과 남길 기록. 저장소는 이대로 쓰기만 한다. */
export interface VerdictPlan {
  patch: Pick<BrandTag, "verdict" | "replacementTagId" | "reviewedAt" | "reviewedBy">;
  log: Omit<TagReviewLog, "id" | "targetKind">;
}

export function planVerdict(
  row: Pick<BrandTag, "id" | "exhibitorId" | "tagId" | "verdict" | "source" | "confidence">,
  input: TagVerdictInput,
  actor: string | null,
  at: string,
): VerdictPlan {
  const replacementTagId = input.verdict === "replace" ? input.tagId : null;
  const verdict = input.verdict === "replace" ? "replaced" : input.verdict;
  const reset = verdict === "pending";
  return {
    // 처음으로 되돌리면 누가 언제도 비운다(0083 check: pending엔 reviewed_at이 없다). 기록엔 reset으로 남는다.
    patch: { verdict, replacementTagId, reviewedAt: reset ? null : at, reviewedBy: reset ? null : actor },
    log: {
      targetId: row.id,
      exhibitorId: row.exhibitorId,
      tagId: row.tagId,
      verdict: reset ? "reset" : verdict,
      replacementTagId,
      priorVerdict: row.verdict,
      priorSource: row.source,
      priorConfidence: row.confidence,
      actor,
      createdAt: at,
    },
  };
}

/** 다른 태그로 바꿀 수 있는지. 문제가 있으면 사람이 읽을 이유를 준다. */
export function checkReplacement(
  current: { tagId: string },
  target: TaxonomyTag | null,
): { ok: true } | { ok: false; code: "NOT_FOUND" | "CONFLICT" | "VALIDATION"; message: string } {
  if (!target) return { ok: false, code: "NOT_FOUND", message: "태그 데이터베이스에 없는 태그예요" };
  if (target.id === current.tagId) return { ok: false, code: "VALIDATION", message: "지금 붙은 태그와 같은 태그예요" };
  if (target.deprecatedBy) return { ok: false, code: "CONFLICT", message: "더 쓰지 않는 태그예요. 대체 태그를 골라 주세요" };
  if (!target.selectable) return { ok: false, code: "CONFLICT", message: "묶음용 태그라 붙일 수 없어요. 아래 단계 태그를 골라 주세요" };
  return { ok: true };
}

/** 이름 찾기 정규화: 소문자, 공백 제거. */
export function normalizeTagQuery(q: string): string {
  return q.toLowerCase().replace(/\s+/g, "");
}

export interface TaxonomySearchOpts {
  q: string;
  axis?: TaxonomyAxis;
  facet?: TaxonomyFacet;
  includeDeprecated?: boolean;
  limit?: number;
}

/**
 * 태그 이름 찾기(대표 이름, 영어 이름, 동의어). 같은 이름 → 앞부분이 같은 이름 → 들어 있는 이름 순,
 * 같으면 얕은 태그 먼저. 더 쓰지 않는 태그는 기본으로 빼고, 붙일 수 없는 태그(selectable=false)는 늘 뺀다.
 */
export function searchTaxonomy(tags: TaxonomyTag[], opts: TaxonomySearchOpts): TaxonomyTag[] {
  const q = normalizeTagQuery(opts.q);
  if (!q) return [];
  const scored: { tag: TaxonomyTag; score: number }[] = [];
  for (const t of tags) {
    if (opts.axis && t.axis !== opts.axis) continue;
    if (opts.facet && t.facet !== opts.facet) continue;
    if (!opts.includeDeprecated && t.deprecatedBy) continue;
    // 붙일 수 없는 태그(selectable=false)는 고르기 목록에 내지 않는다.
    if (!t.selectable) continue;
    const names = [t.nameKo, t.nameEn, ...t.synonymsKo].filter((x): x is string => !!x).map(normalizeTagQuery);
    let score = -1;
    for (const n of names) {
      const s = n === q ? 3 : n.startsWith(q) ? 2 : n.includes(q) ? 1 : -1;
      if (s > score) score = s;
    }
    // 대표 이름이 맞으면 동의어보다 앞에 둔다.
    if (score >= 0) scored.push({ tag: t, score: score * 2 + (t.nameKo && normalizeTagQuery(t.nameKo).includes(q) ? 1 : 0) });
  }
  scored.sort((a, b) => b.score - a.score || a.tag.depth - b.tag.depth || a.tag.id.localeCompare(b.tag.id));
  return scored.slice(0, opts.limit ?? 20).map((s) => s.tag);
}

/** 붙일 수 있는 태그인지(사람이 직접 더하기). 바꾸기와 같은 이유 문구를 쓴다. */
export function checkAddable(target: TaxonomyTag | null): { ok: true } | { ok: false; code: "NOT_FOUND" | "CONFLICT"; message: string } {
  if (!target) return { ok: false, code: "NOT_FOUND", message: "태그 데이터베이스에 없는 태그예요" };
  if (target.deprecatedBy) return { ok: false, code: "CONFLICT", message: "더 쓰지 않는 태그예요. 대체 태그를 골라 주세요" };
  if (!target.selectable) return { ok: false, code: "CONFLICT", message: "묶음용 태그라 붙일 수 없어요. 아래 단계 태그를 골라 주세요" };
  return { ok: true };
}

/**
 * 브랜드에 태그를 직접 더할 때 할 일(출전사 단위, brand_tag). 저장소는 이대로 쓰기만 한다.
 * - 같은 태그 줄이 맞음이면 그대로 둔다(두 번 눌러도 한 줄).
 * - 안 봤거나 아님이면 그 줄을 맞음으로 바꾼다. 줄을 새로 만들면 (exhibitor_id, tag_id) unique에 걸리고, 자동 태깅이 처음 낸 기록도 잃는다.
 * - 그 줄을 다른 태그로 바꿔 뒀거나, 다른 줄이 이 태그로 바뀌어 이미 붙어 있으면 막는다(같은 태그가 두 번 붙지 않게).
 * - 없으면 사람 태그(source=human, 맞음, 근거 없음)로 새로 넣는다.
 */
export type AddBrandTagPlan =
  | { kind: "keep"; row: BrandTag }
  | { kind: "mark-correct"; row: BrandTag }
  | { kind: "insert" }
  | { kind: "error"; code: "NOT_FOUND" | "CONFLICT"; message: string };

export function planAddBrandTag(rows: BrandTag[], target: TaxonomyTag | null): AddBrandTagPlan {
  const check = checkAddable(target);
  if (!check.ok) return { kind: "error", code: check.code, message: check.message };
  const same = rows.find((r) => r.tagId === target!.id);
  if (same) {
    if (same.verdict === "correct") return { kind: "keep", row: same };
    if (same.verdict === "replaced") return { kind: "error", code: "CONFLICT", message: "다른 태그로 바꿔 둔 태그예요. 칩에서 바꾸기를 되돌려 주세요" };
    return { kind: "mark-correct", row: same };
  }
  if (rows.some((r) => r.verdict === "replaced" && r.replacementTagId === target!.id)) {
    return { kind: "error", code: "CONFLICT", message: "이미 붙어 있는 태그예요" };
  }
  return { kind: "insert" };
}
