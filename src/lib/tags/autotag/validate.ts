// 모델 답 검사(순수). 모델이 고른 것을 서비스가 다시 본다: 메뉴에 있던 id인지, 근거 구절이 소개 원문에 그대로 있는지,
// 사진 번호가 보낸 사진 안인지, 고를 수 있는 태그인지(deprecated_by는 대체 태그로). 통과한 것만 autoTagBatchSchema 모양으로 묶는다.
// 떨어진 것은 이유와 함께 dropped로 남긴다(드라이런 기록에서 사람이 본다).
import { z } from "zod";
import { autoTagBatchSchema } from "@/lib/schemas";
import { TAXONOMY_AXES, TAXONOMY_FACETS, type AutoTagBatch, type TagEvidence, type TaxonomyAxis, type TaxonomyFacet } from "@/lib/types";
import { normalizeText } from "./narrow";
import { resolveSelectable, type TaxonomyIndex } from "./taxonomy-index";

export const MAX_WHAT_TAGS = 5;
export const MAX_FORM_TAGS = 8;
export const MAX_CANDIDATES = 8;
/** 근거 구절 길이. 짧으면 아무 데나 걸리고, 길면 소개 전체를 근거로 붙인다. */
export const QUOTE_MIN = 2;
export const QUOTE_MAX = 200;

const rawEvidence = z.union([
  z.object({ quote: z.string() }).passthrough(),
  z.object({ photo: z.union([z.number(), z.string()]) }).passthrough(),
]);
const rawOutput = z
  .object({
    tags: z
      .array(z.object({ id: z.string(), confidence: z.union([z.number(), z.string()]).optional(), evidence: z.array(rawEvidence).optional() }).passthrough())
      .default([]),
    candidates: z
      .array(
        z
          .object({
            label: z.string(),
            nameEn: z.string().nullish(),
            axis: z.string().nullish(),
            facet: z.string().nullish(),
            parentId: z.string().nullish(),
            confidence: z.union([z.number(), z.string()]).nullish(),
            evidence: z.array(rawEvidence).optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

export type RawOutput = z.infer<typeof rawOutput>;

/** 모델 답 글에서 JSON 객체 하나를 읽는다(앞뒤 말이나 ``` 표시가 붙어 와도). 못 읽으면 null. */
export function parseModelJson(text: string): RawOutput | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const r = rawOutput.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export interface PickedTag {
  id: string;
  axis: TaxonomyAxis;
  facet: TaxonomyFacet | null;
  confidence: number;
  evidence: TagEvidence[];
  /** deprecated_by를 따라 바꿨으면 원래 id. */
  from?: string;
}

export interface PickedCandidate {
  label: string;
  /** 모델이 붙인 영어 이름. 데이터베이스를 다시 찾는 데만 쓰고 저장하지 않는다. */
  nameEn: string | null;
  axis: TaxonomyAxis | null;
  facet: TaxonomyFacet | null;
  parentId: string | null;
  confidence: number | null;
  evidence: TagEvidence[];
}

export interface Dropped {
  what: string;
  why: string;
}

export interface CheckContext {
  index: TaxonomyIndex;
  /** 이번에 모델에게 보인 메뉴 id. 메뉴 밖 id는 데이터베이스에 있어도 받지 않는다(좁히기를 건너뛴 고르기라서). */
  menuIds: Set<string>;
  intro: string | null;
  /** 보낸 사진 주소(1번부터 순서대로). */
  photos: string[];
}

const clamp01 = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
};

/** 근거 하나 검사. 구절은 소개 원문에 그대로(공백과 따옴표 모양만 맞춰) 있어야 한다. */
function checkEvidence(raw: z.infer<typeof rawEvidence>[] | undefined, ctx: CheckContext): { ok: TagEvidence[]; bad: string[] } {
  const ok: TagEvidence[] = [];
  const bad: string[] = [];
  const intro = ctx.intro ? normalizeText(ctx.intro) : "";
  for (const e of raw ?? []) {
    if ("quote" in e && typeof e.quote === "string") {
      const q = e.quote.replace(/\s+/g, " ").trim();
      if (q.length < QUOTE_MIN || q.length > QUOTE_MAX) bad.push(`구절 길이 ${q.length}자`);
      else if (!intro || !intro.includes(normalizeText(q))) bad.push(`소개에 없는 구절 "${q.slice(0, 40)}"`);
      else if (!ok.some((x) => x.kind === "quote" && x.text === q)) ok.push({ kind: "quote", text: q });
    } else if ("photo" in e) {
      const n = Number(e.photo);
      const path = Number.isInteger(n) && n >= 1 ? ctx.photos[n - 1] : undefined;
      if (!path) bad.push(`없는 사진 번호 ${String(e.photo)}`);
      else if (!ok.some((x) => x.kind === "photo" && x.assetId === path)) ok.push({ kind: "photo", assetId: path });
    }
  }
  return { ok: ok.slice(0, 10), bad };
}

/** 이름이 정확히 같은 고를 수 있는 태그(대표 이름이나 동의어). 하나일 때만. */
function exactTagByName(index: TaxonomyIndex, label: string): string | null {
  const key = normalizeText(label);
  const found = new Set<string>();
  for (const t of index.byId.values()) {
    const names = [t.nameKo, ...t.synonymsKo].filter((x): x is string => !!x).map(normalizeText);
    if (!names.includes(key)) continue;
    const r = resolveSelectable(index, t.id);
    if (r) found.add(r.id);
  }
  return found.size === 1 ? [...found][0] : null;
}

export interface CheckResult {
  tags: PickedTag[];
  candidates: PickedCandidate[];
  dropped: Dropped[];
}

/** 모델 답을 검사한다. 같은 태그가 두 번 오면 확신이 높은 쪽, 근거는 합친다. */
export function checkPicks(raw: RawOutput, ctx: CheckContext): CheckResult {
  const dropped: Dropped[] = [];
  const byId = new Map<string, PickedTag>();
  const addTag = (p: PickedTag) => {
    const prev = byId.get(p.id);
    if (!prev) return void byId.set(p.id, p);
    prev.confidence = Math.max(prev.confidence, p.confidence);
    for (const e of p.evidence) if (!prev.evidence.some((x) => JSON.stringify(x) === JSON.stringify(e))) prev.evidence.push(e);
  };

  for (const t of raw.tags) {
    const id = t.id.trim();
    if (!ctx.menuIds.has(id)) {
      dropped.push({ what: id, why: ctx.index.byId.has(id) ? "목록 밖 id" : "데이터베이스에 없는 id" });
      continue;
    }
    const target = resolveSelectable(ctx.index, id);
    if (!target) {
      dropped.push({ what: id, why: "고를 수 없는 태그" });
      continue;
    }
    const confidence = clamp01(t.confidence);
    if (confidence == null) {
      dropped.push({ what: id, why: "확신 값이 없음" });
      continue;
    }
    const ev = checkEvidence(t.evidence, ctx);
    if (!ev.ok.length) {
      dropped.push({ what: id, why: `근거 없음${ev.bad.length ? `(${ev.bad.join(", ")})` : ""}` });
      continue;
    }
    addTag({ id: target.id, axis: target.axis, facet: target.facet, confidence, evidence: ev.ok, ...(target.id !== id ? { from: id } : {}) });
  }

  // 축마다 상한. 확신 높은 것부터 남긴다.
  const tags: PickedTag[] = [];
  for (const axis of TAXONOMY_AXES) {
    const list = [...byId.values()].filter((t) => t.axis === axis).sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));
    const cap = axis === "what" ? MAX_WHAT_TAGS : MAX_FORM_TAGS;
    tags.push(...list.slice(0, cap));
    for (const t of list.slice(cap)) dropped.push({ what: t.id, why: `${axis} 상한 ${cap}개 넘음` });
  }

  const candidates: PickedCandidate[] = [];
  for (const c of raw.candidates) {
    const label = c.label.replace(/\s*[·ㆍ]\s*/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!label) continue;
    const ev = checkEvidence(c.evidence, ctx);
    if (!ev.ok.length) {
      dropped.push({ what: `후보 ${label}`, why: `근거 없음${ev.bad.length ? `(${ev.bad.join(", ")})` : ""}` });
      continue;
    }
    // 데이터베이스에 이름이 정확히 같은 태그가 있으면 후보가 아니라 그 태그다(태그를 새로 만들지 않는다, PRD 2절).
    const same = exactTagByName(ctx.index, label);
    if (same) {
      const t = ctx.index.byId.get(same)!;
      const confidence = clamp01(c.confidence) ?? 0.5;
      if (!byId.has(same)) {
        tags.push({ id: same, axis: t.axis, facet: t.facet, confidence, evidence: ev.ok });
        byId.set(same, tags[tags.length - 1]);
      }
      dropped.push({ what: `후보 ${label}`, why: `데이터베이스의 ${same}로 붙임` });
      continue;
    }
    if (candidates.length >= MAX_CANDIDATES) {
      dropped.push({ what: `후보 ${label}`, why: `후보 상한 ${MAX_CANDIDATES}개 넘음` });
      continue;
    }
    const axis = (TAXONOMY_AXES as readonly string[]).includes(c.axis ?? "") ? (c.axis as TaxonomyAxis) : null;
    const facet = axis === "form" && (TAXONOMY_FACETS as readonly string[]).includes(c.facet ?? "") ? (c.facet as TaxonomyFacet) : null;
    const parent = c.parentId ? resolveSelectable(ctx.index, c.parentId.trim()) : null;
    candidates.push({
      label,
      nameEn: c.nameEn?.trim().slice(0, 80) || null,
      axis,
      facet,
      parentId: parent && (!axis || parent.axis === axis) ? parent.id : null,
      confidence: clamp01(c.confidence),
      evidence: ev.ok,
    });
  }
  return { tags, candidates, dropped };
}

/**
 * 저장할 묶음. 사진이 근거인 태그는 그 사진의 사진 태그(asset_tag)로도 붙인다(브랜드 태그와 작품 태그를 따로 둔다, PRD 4절 4).
 * autoTagBatchSchema로 한 번 더 검사한다 — 저장소(saveAutoTags)가 받는 모양과 같다.
 */
export function toAutoTagBatch(exhibitorId: string, taxonomyVersion: string | null, r: Pick<CheckResult, "tags" | "candidates">): AutoTagBatch {
  const batch: AutoTagBatch = {
    taxonomyVersion,
    brandTags: r.tags.map((t) => ({ exhibitorId, tagId: t.id, confidence: t.confidence, evidence: t.evidence })),
    assetTags: r.tags.flatMap((t) =>
      t.evidence
        .filter((e): e is Extract<TagEvidence, { kind: "photo" }> => e.kind === "photo")
        .map((e) => ({ exhibitorId, assetId: e.assetId, tagId: t.id, confidence: t.confidence, evidence: [e] })),
    ),
    candidates: r.candidates.map((c) => ({
      label: c.label,
      axis: c.axis,
      facet: c.facet,
      parentId: c.parentId,
      exhibitorId,
      // 사진 하나만 근거인 후보는 그 사진의 후보로 둔다.
      assetId: c.evidence.length === 1 && c.evidence[0].kind === "photo" ? c.evidence[0].assetId : null,
      confidence: c.confidence,
      evidence: c.evidence,
    })),
  };
  return autoTagBatchSchema.parse(batch) as AutoTagBatch;
}
