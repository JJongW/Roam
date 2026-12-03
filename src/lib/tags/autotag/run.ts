// 브랜드 하나 자동 태깅: 좁히기(서비스) → 고르기(claude -p) → 검사(서비스) → (필요하면) 둘째 단계 → 검사 → 저장 모양.
// 둘째 단계는 고른 "무엇" 태그의 더 세부 자식과, 모델이 낸 후보와 이름이 비슷한 데이터베이스 태그(lookupCandidateTags)만 보인다.
// 저장은 부르는 쪽(워커)이 한다. 여기서는 DB를 읽지도 쓰지도 않는다.
import type { AutoTagBatch } from "@/lib/types";
import type { FairAdapter } from "./adapters/types";
import {
  baseFormMenu,
  buildTerms,
  lookupCandidateTags,
  narrow,
  organizerCategoryTags,
  ORGANIZER_CATEGORY_CONFIDENCE,
  refineMenu,
  type LexicalHit,
  type MenuItem,
} from "./narrow";
import { firstPassPrompt, secondPassPrompt, TAG_SYSTEM, type BrandPromptInput, type SecondPassGroup } from "./prompt";
import { TaggerUnavailableError, type Tagger, type TaggerImage } from "./claude";
import { ancestorIds, pathNames, type IndexedTag, type TaxonomyIndex } from "./taxonomy-index";
import { checkPicks, MAX_FORM_TAGS, MAX_WHAT_TAGS, parseModelJson, toAutoTagBatch, type Dropped, type PickedCandidate, type PickedTag } from "./validate";

export interface BrandMaterialInput {
  exhibitorId: string;
  name: string;
  /** 주최 측 분류(부스 분류 slug나 한글 이름). */
  categories: string[];
  /** 브랜드나 주최 측이 쓴 소개 원문. Roam이 고친 글은 넣지 않는다. */
  intro: string | null;
  /** 허락받은 사진만. 보낼 그림이 있는 것만 번호가 붙는다. */
  photos: { assetId: string; image: TaggerImage }[];
  /** 박람회 어댑터(분류 → 씨앗). 부르는 쪽이 adapters/adapterFor로 고른다. 모르는 박람회는 EMPTY_ADAPTER. */
  adapter: FairAdapter;
}

export interface Prepared {
  index: TaxonomyIndex;
  terms: ReturnType<typeof buildTerms>;
  base: IndexedTag[];
}

/** 색인에서 브랜드마다 다시 만들 필요 없는 것을 한 번 만든다. */
export function prepare(index: TaxonomyIndex): Prepared {
  return { index, terms: buildTerms(index), base: baseFormMenu(index) };
}

export interface CallStat {
  pass: 1 | 2;
  durationMs: number | null;
  costUsd: number | null;
  model: string | null;
}

export type TagBrandResult =
  | { status: "skipped"; reason: string }
  | {
      status: "tagged";
      batch: AutoTagBatch;
      tags: (PickedTag & { path: string[] })[];
      candidates: PickedCandidate[];
      dropped: Dropped[];
      menuSize: number;
      hits: LexicalHit[];
      unknownCategories: string[];
      refineMenuSize: number;
      /** 모델이 "무엇" 태그를 못 찾아 주최 측 분류로 붙인 태그 id. */
      organizerFallback: string[];
      calls: CallStat[];
    };

export interface TagBrandOptions {
  /** 고른 "무엇" 태그의 더 세부 태그를 한 번 더 묻는다. */
  refine?: boolean;
}

function parsedOrThrow(text: string) {
  const raw = parseModelJson(text);
  if (!raw) throw new TaggerUnavailableError("답에서 JSON을 읽지 못했어요");
  return raw;
}

export async function tagBrand(p: Prepared, b: BrandMaterialInput, tagger: Tagger, opts: TagBrandOptions = {}): Promise<TagBrandResult> {
  const intro = b.intro?.trim() || null;
  if (!intro && b.photos.length === 0) return { status: "skipped", reason: "소개 글과 허락받은 사진이 없어요" };

  const { menu, hits, unknownCategories } = narrow(p.index, p.terms, { intro, name: b.name, categories: b.categories, adapter: b.adapter }, p.base);
  const promptInput: BrandPromptInput = { name: b.name, categories: b.categories, intro, photoCount: b.photos.length };
  const images = b.photos.map((x) => x.image);
  const ctxBase = { index: p.index, intro, photos: b.photos.map((x) => x.assetId) };
  const calls: CallStat[] = [];

  const r1 = await tagger({ system: TAG_SYSTEM, prompt: firstPassPrompt(promptInput, menu), images });
  calls.push({ pass: 1, durationMs: r1.durationMs, costUsd: r1.costUsd, model: r1.model });
  const first = checkPicks(parsedOrThrow(r1.text), { ...ctxBase, menuIds: new Set(menu.map((m) => m.id)) });

  let tags = first.tags;
  let candidates = first.candidates;
  const dropped = [...first.dropped];
  let refineMenuSize = 0;
  if (opts.refine !== false) {
    const firstIds = new Set(menu.map((m) => m.id));
    const byId = new Map<string, MenuItem>(menu.map((m) => [m.id, m]));
    const groups: SecondPassGroup[] = [];
    const refineIds = new Set<string>();
    for (const g of refineMenu(p.index, tags.filter((t) => t.axis === "what").map((t) => t.id), firstIds)) {
      const parent = byId.get(g.parentId);
      groups.push({ title: `상위 태그 ${g.parentId}${parent ? ` ${parent.path.join(" > ")}` : ""}의 세부 태그`, items: g.items });
      for (const i of g.items) refineIds.add(i.id);
    }
    // 후보와 이름이 비슷한 데이터베이스 태그. 고르면 그 후보는 후보에서 빠진다(태그를 새로 만들지 않는다).
    const lookupOf = new Map<string, number>();
    candidates.forEach((c, i) => {
      const seen = new Set([...firstIds, ...refineIds, ...lookupOf.keys()]);
      const items = lookupCandidateTags(p.index, c, seen);
      if (!items.length) return;
      groups.push({ title: `후보 "${c.label}"${c.nameEn ? `(${c.nameEn})` : ""}와 비슷한 데이터베이스 태그`, items });
      for (const it of items) lookupOf.set(it.id, i);
    });
    refineMenuSize = groups.reduce((n, g) => n + g.items.length, 0);
    if (groups.length) {
      const r2 = await tagger({ system: TAG_SYSTEM, prompt: secondPassPrompt(promptInput, groups), images });
      calls.push({ pass: 2, durationMs: r2.durationMs, costUsd: r2.costUsd, model: r2.model });
      const second = checkPicks({ ...parsedOrThrow(r2.text), candidates: [] }, { ...ctxBase, menuIds: new Set([...refineIds, ...lookupOf.keys()]) });
      dropped.push(...second.dropped.map((d) => ({ ...d, why: `둘째 단계: ${d.why}` })));
      // 더 세부 태그를 골랐으면 그 조상인 첫 단계 태그는 뺀다(같은 말을 두 번 달지 않는다).
      const replaced = new Set(second.tags.filter((t) => t.axis === "what").flatMap((t) => ancestorIds(p.index, t.id)));
      const resolved = new Set<number>();
      for (const t of second.tags) {
        const ci = lookupOf.get(t.id);
        if (ci != null) resolved.add(ci);
      }
      for (const ci of [...resolved].sort()) dropped.push({ what: `후보 ${candidates[ci].label}`, why: "둘째 단계에서 데이터베이스 태그로 붙임" });
      candidates = candidates.filter((_, i) => !resolved.has(i));
      const merged = new Map<string, PickedTag>();
      for (const t of [...tags.filter((x) => !replaced.has(x.id)), ...second.tags]) {
        const prev = merged.get(t.id);
        if (!prev) merged.set(t.id, { ...t, evidence: [...t.evidence] });
        else {
          prev.confidence = Math.max(prev.confidence, t.confidence);
          for (const e of t.evidence) if (!prev.evidence.some((x) => JSON.stringify(x) === JSON.stringify(e))) prev.evidence.push(e);
        }
      }
      tags = [];
      for (const axis of ["what", "form"] as const) {
        const list = [...merged.values()].filter((t) => t.axis === axis).sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));
        const cap = axis === "what" ? MAX_WHAT_TAGS : MAX_FORM_TAGS;
        tags.push(...list.slice(0, cap));
        for (const t of list.slice(cap)) dropped.push({ what: t.id, why: `${axis} 상한 ${cap}개 넘음` });
      }
    }
  }

  // 글과 사진에서 "무엇" 태그를 하나도 못 찾았으면 주최 측 분류(PRD 4절 1 재료)를 근거로 씨앗 태그를 붙인다.
  // 확신은 0.5 이하로 묶어 사람 검토 큐에 가게 한다. 모델이 하나라도 찾았으면 붙이지 않는다(12-03 헤더 결정).
  const organizerFallback: string[] = [];
  if (!tags.some((t) => t.axis === "what")) {
    const fallback = organizerCategoryTags(p.index, b.adapter, b.categories).slice(0, MAX_WHAT_TAGS);
    tags = [
      ...fallback.map((t) => ({
        id: t.id,
        axis: t.axis,
        facet: t.facet,
        confidence: ORGANIZER_CATEGORY_CONFIDENCE,
        evidence: t.categories.map((value) => ({ kind: "organizer_category" as const, value })),
      })),
      ...tags,
    ];
    organizerFallback.push(...fallback.map((t) => t.id));
  }

  const batch = toAutoTagBatch(b.exhibitorId, p.index.version, { tags, candidates });
  return {
    status: "tagged",
    batch,
    tags: tags.map((t) => ({ ...t, path: pathNames(p.index, t.id) })),
    candidates,
    dropped,
    menuSize: menu.length,
    hits,
    unknownCategories,
    refineMenuSize,
    organizerFallback,
    calls,
  };
}
