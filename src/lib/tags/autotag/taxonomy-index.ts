// 자동 태깅이 쓰는 태그 데이터베이스 색인(순수). 원천은 Roam-design taxonomy/*.json(P0, PR #73)이다.
// 불러오기(scripts/taxonomy-load.ts)와 같은 항목 검사(taxonomyEntrySchema)를 쓰고, 자동 태깅에만 필요한
// selectable(고를 수 있는지)을 더 읽는다. AAT 계층 뿌리와 <...> 안내 용어는 selectable=false라 고를 수 없다.
// 설계: docs/decisions/2026-12-03_취향-태그-자동-태깅.md
import { z } from "zod";
import { taxonomyEntrySchema } from "@/lib/tags/taxonomy-file";
import type { TaxonomyAxis, TaxonomyFacet } from "@/lib/types";

const autotagEntrySchema = taxonomyEntrySchema.extend({
  // 칸이 없으면 고를 수 있다고 본다(옛 파일). false만 막는다.
  selectable: z.boolean().nullish().transform((v) => v !== false),
});

export interface IndexedTag {
  id: string;
  axis: TaxonomyAxis;
  facet: TaxonomyFacet | null;
  parentId: string | null;
  nameKo: string | null;
  nameEn: string | null;
  synonymsKo: string[];
  depth: number;
  selectable: boolean;
  deprecatedBy: string | null;
}

export interface TaxonomyIndex {
  version: string | null;
  byId: Map<string, IndexedTag>;
  children: Map<string, string[]>;
}

export interface RawTaxonomyFile {
  path: string;
  json: unknown;
}

function entriesOf(json: unknown): { version: string | null; entries: unknown[] } | null {
  if (Array.isArray(json)) return { version: null, entries: json };
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    const list = o.entries ?? o.tags ?? o.items;
    if (Array.isArray(list)) return { version: typeof o.version === "string" && o.version.trim() ? o.version.trim() : null, entries: list };
  }
  return null;
}

/** 파일 여러 개를 색인 하나로. 틀린 항목은 errors로 모으고 나머지로 색인을 만든다(자동 태깅은 넣기가 아니라 읽기라서). */
export function buildTaxonomyIndex(files: RawTaxonomyFile[]): { index: TaxonomyIndex; errors: string[] } {
  const errors: string[] = [];
  const versions = new Set<string>();
  const byId = new Map<string, IndexedTag>();
  for (const f of files) {
    const got = entriesOf(f.json);
    if (!got) {
      // manifest.json처럼 항목이 없는 파일은 조용히 건너뛴다.
      continue;
    }
    if (got.version) versions.add(got.version);
    for (const e of got.entries) {
      const r = autotagEntrySchema.safeParse(e);
      if (!r.success) {
        errors.push(`${f.path}: ${(e as { id?: unknown })?.id ?? "?"} 모양이 틀려요`);
        continue;
      }
      const d = r.data;
      if (byId.has(d.id)) {
        errors.push(`같은 id가 두 번 있어요: ${d.id}`);
        continue;
      }
      byId.set(d.id, {
        id: d.id,
        axis: d.axis,
        facet: d.facet,
        parentId: d.parent_id,
        nameKo: d.name_ko,
        nameEn: d.name_en,
        synonymsKo: d.synonyms_ko,
        depth: d.depth,
        selectable: d.selectable,
        deprecatedBy: d.deprecated_by,
      });
    }
  }
  if (versions.size > 1) errors.push(`파일마다 버전이 달라요: ${[...versions].join(", ")}`);
  const children = new Map<string, string[]>();
  for (const t of byId.values()) {
    if (!t.parentId) continue;
    const list = children.get(t.parentId) ?? [];
    list.push(t.id);
    children.set(t.parentId, list);
  }
  return { index: { version: versions.size === 1 ? [...versions][0] : null, byId, children }, errors };
}

/**
 * 실제로 붙일 태그. deprecated_by를 따라가고(고리면 멈춤), 고를 수 없는 태그면 null.
 * 태그를 지우지 않고 대체 태그로 옮기는 규칙(PRD 3-4)을 자동 태깅도 따른다.
 */
export function resolveSelectable(index: TaxonomyIndex, id: string): IndexedTag | null {
  const seen = new Set<string>();
  let cur = index.byId.get(id);
  while (cur?.deprecatedBy) {
    if (seen.has(cur.id)) return null;
    seen.add(cur.id);
    cur = index.byId.get(cur.deprecatedBy);
  }
  return cur && cur.selectable ? cur : null;
}

/** 사람이 읽을 이름 하나. 한글 이름이 없으면 영어 이름. */
export function displayName(t: IndexedTag): string {
  return t.nameKo || t.nameEn || t.id;
}

/** 맨 위부터 자기까지 이름. */
export function pathNames(index: TaxonomyIndex, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = index.byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(displayName(cur));
    cur = cur.parentId ? index.byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** 조상 id(가까운 것부터, 자기 제외). */
export function ancestorIds(index: TaxonomyIndex, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let cur = index.byId.get(id);
  while (cur?.parentId && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    out.push(cur.parentId);
    cur = index.byId.get(cur.parentId);
  }
  return out;
}

/** 자손 id를 얕은 것부터(BFS). maxExtraDepth = 시작점보다 몇 단 더 내려갈지. 시작점은 빠진다. */
export function descendantIds(index: TaxonomyIndex, id: string, maxExtraDepth: number): string[] {
  const out: string[] = [];
  let frontier = [id];
  for (let d = 0; d < maxExtraDepth && frontier.length; d += 1) {
    const next: string[] = [];
    for (const p of frontier) for (const c of index.children.get(p) ?? []) next.push(c);
    out.push(...next);
    frontier = next;
  }
  return out;
}
