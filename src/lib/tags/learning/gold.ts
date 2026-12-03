// 정답 묶음(gold set). 여러 박람회에서 박람회마다 같은 수의 브랜드를 결정적으로 뽑는다(순수).
// 사람이 이 브랜드들을 먼저 검토하면, 그 판단이 규칙과 프롬프트를 바꿀 때 재는 기준이 된다.
// 한 박람회에서만 뽑지 않는다. 태그는 박람회를 넘는 취향 언어라 한 박람회에 맞춘 규칙은 다른 박람회에서 틀린다(12-03 Ted).
// 설계: docs/decisions/2026-12-03_태그-학습-고리.md
import type { ExhibitorGraph } from "@/lib/types";

export const GOLD_VERSION = "tag-gold.v1";
export const GOLD_PER_FAIR = 20;

/** 브랜드 파일(data/brands/<slug>.json, brands.v1)에서 쓰는 칸만. */
export interface BrandFileJson {
  exhibitionSlug?: string | null;
  brands: {
    key: string;
    name: string;
    exhibitorId?: string;
    category?: string;
    intro?: { text?: string; status?: string } | null;
  }[];
}

export interface FileBrand {
  key: string;
  name: string;
  exhibitorId: string | null;
  categories: string[];
  intro: string;
}

/**
 * 브랜드 파일에서 소개 원문이 있는 브랜드만. 소개는 주최 측 사이트에서 모은 원문(status collected)만 쓴다.
 * 자동 태깅 파일 드라이런(worker/autotag.ts)과 같은 규칙이다.
 */
export function fileBrandsWithIntro(json: BrandFileJson): FileBrand[] {
  return json.brands
    .filter((b) => b.intro?.status === "collected" && (b.intro.text?.trim().length ?? 0) > 0)
    .map((b) => ({
      key: b.key,
      name: b.name,
      exhibitorId: b.exhibitorId ?? null,
      categories: b.category ? [b.category] : [],
      intro: b.intro!.text!.trim(),
    }));
}

/** FNV-1a 32비트. 실행 환경과 상관없이 같은 글이면 같은 값(뽑기를 다시 해도 같게). */
export function stableHash(s: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(s.normalize("NFC"))) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * 박람회 하나에서 n곳을 뽑는다. 열쇠(운영 DB면 exhibitorId, 브랜드 파일이면 브랜드 key)의 해시 순으로 앞에서 n곳.
 * 목록 순서나 다른 브랜드가 더해져도 이미 뽑힌 곳은 해시가 그대로라 잘 바뀌지 않는다. 같은 해시면 열쇠 순.
 */
export function pickGoldBrands<T>(items: T[], n: number, keyOf: (x: T) => string): T[] {
  return [...items]
    .map((x) => ({ x, k: keyOf(x), h: stableHash(keyOf(x)) }))
    .sort((a, b) => a.h - b.h || a.k.localeCompare(b.k))
    .slice(0, Math.max(0, n))
    .map((r) => r.x);
}

export interface GoldBrand {
  key: string;
  name: string;
  /** 브랜드 파일에 적힌 운영 브랜드 id. 없으면 운영 DB의 exhibitor.metadata.brandKeys로 찾는다(mapGoldToExhibitors). */
  exhibitorId: string | null;
}

export interface GoldFair {
  slug: string;
  /** 어댑터가 아는 운영 박람회 id. 모르면 null(평가 때 slug로 운영 DB에서 찾는다). */
  exhibitionId: string | null;
  /** 소개 원문이 있는 브랜드 수(뽑기 모집단). */
  population: number;
  brands: GoldBrand[];
}

export interface GoldSet {
  version: typeof GOLD_VERSION;
  perFair: number;
  /** 어떻게 뽑았나(사람이 읽는 설명). */
  rule: string;
  fairs: GoldFair[];
}

export function buildGoldSet(
  fairs: { slug: string; exhibitionId: string | null; brands: FileBrand[] }[],
  perFair: number = GOLD_PER_FAIR,
): GoldSet {
  return {
    version: GOLD_VERSION,
    perFair,
    rule: `박람회마다 소개 원문(status collected)이 있는 브랜드 중 브랜드 key의 FNV-1a 해시 순 앞 ${perFair}곳`,
    fairs: [...fairs]
      .sort((a, b) => a.slug.localeCompare(b.slug))
      .map((f) => ({
        slug: f.slug,
        exhibitionId: f.exhibitionId,
        population: f.brands.length,
        brands: pickGoldBrands(f.brands, perFair, (b) => b.key).map((b) => ({ key: b.key, name: b.name, exhibitorId: b.exhibitorId })),
      })),
  };
}

export function parseGoldSet(json: unknown): GoldSet {
  const g = json as Partial<GoldSet> | null;
  if (!g || g.version !== GOLD_VERSION || !Array.isArray(g.fairs)) throw new Error(`정답 묶음 파일 모양이 달라요(version ${GOLD_VERSION}이어야 해요)`);
  for (const f of g.fairs) {
    if (typeof f?.slug !== "string" || !Array.isArray(f.brands)) throw new Error("정답 묶음의 박람회 칸 모양이 달라요");
  }
  return g as GoldSet;
}

export interface GoldMapping {
  /** slug → 찾은 운영 브랜드 id(뽑은 순서). */
  exhibitorIdsBySlug: Record<string, string[]>;
  /** 운영 브랜드를 못 찾은 브랜드 key(그 박람회가 아직 인입되지 않았거나 키가 없다). */
  missing: { slug: string; key: string }[];
}

/**
 * 정답 묶음의 브랜드 key를 운영 브랜드 id로(순수). 파일에 적힌 exhibitorId가 먼저, 없으면 exhibitor.metadata.brandKeys.
 * 그래프는 저장소의 loadExhibitorGraph()이고 운영 DB를 읽어야 한다(자격증명). 이 함수는 DB를 부르지 않는다.
 */
export function mapGoldToExhibitors(gold: GoldSet, graph: Pick<ExhibitorGraph, "exhibitors">): GoldMapping {
  const byKey = new Map<string, string>();
  const known = new Set<string>();
  for (const e of graph.exhibitors) {
    known.add(e.id);
    for (const k of e.brandKeys ?? []) if (!byKey.has(k)) byKey.set(k, e.id);
  }
  const exhibitorIdsBySlug: Record<string, string[]> = {};
  const missing: GoldMapping["missing"] = [];
  for (const f of gold.fairs) {
    const ids: string[] = [];
    for (const b of f.brands) {
      const id = (b.exhibitorId && known.has(b.exhibitorId) ? b.exhibitorId : null) ?? byKey.get(b.key) ?? null;
      if (id) {
        if (!ids.includes(id)) ids.push(id);
      } else missing.push({ slug: f.slug, key: b.key });
    }
    exhibitorIdsBySlug[f.slug] = ids;
  }
  return { exhibitorIdsBySlug, missing };
}
