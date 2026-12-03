// Roam-design taxonomy/*.json 읽기와 검사(순수). scripts/taxonomy-load.ts가 쓴다.
// 원천은 Roam-design이다 — 여기서 고치지 않고, 틀리면 Roam-design 파일을 고친다.
// 항목 모양(Roam-design feat/taxonomy-p0, 2026-12-02 헤더 전달):
//   id, axis(what|form), facet(style|material|color|motif|technique|mood|null), parent_id, name_ko, name_en,
//   synonyms_ko[], source(google|aat|roam), source_id, depth, selectable, deprecated_by
// 뿌리(부모 없음)의 깊이는 1이고 자식은 부모보다 하나 깊다(#73 그대로, 12-03 헤더 결정).
// selectable=false는 AAT 계층 뿌리와 <...> 안내 용어처럼 나무에는 있지만 붙일 수 없는 태그다.
// 파일은 항목 배열이거나 { version?, entries | tags | items: [...] } 모양을 받는다. 어느 파일을 읽을지는 taxonomy-dir.ts가 정한다.
import { z } from "zod";
import { TAXONOMY_AXES, TAXONOMY_FACETS, TAXONOMY_SOURCES, type TaxonomyTag } from "@/lib/types";

const optText = z
  .string()
  .nullish()
  .transform((v) => (v == null || v.trim() === "" ? null : v.trim()));

export const taxonomyEntrySchema = z.object({
  id: z.string().trim().min(1).max(200),
  axis: z.enum(TAXONOMY_AXES),
  facet: z.enum(TAXONOMY_FACETS).nullish().transform((v) => v ?? null),
  parent_id: optText,
  name_ko: optText,
  name_en: optText,
  synonyms_ko: z
    .array(z.string())
    .nullish()
    .transform((v) => [...new Set((v ?? []).map((x) => x.trim()).filter(Boolean))]),
  source: z.enum(TAXONOMY_SOURCES),
  source_id: z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) => (v == null || String(v).trim() === "" ? null : String(v).trim())),
  depth: z.number().int().min(1).max(20),
  // 칸이 없으면 고를 수 있다고 본다. false만 막는다(자동 태깅 색인과 같은 규칙).
  selectable: z
    .boolean()
    .nullish()
    .transform((v) => v !== false),
  deprecated_by: optText,
});

export interface TaxonomyFileInput {
  path: string;
  json: unknown;
}

export interface TaxonomyParseResult {
  version: string | null;
  tags: TaxonomyTag[];
  /** 하나라도 있으면 넣지 않는다. */
  errors: string[];
  /** 넣을 수는 있지만 사람이 볼 것(한글 이름 없음, "전시"나 가운뎃점이 든 이름). */
  warnings: string[];
  counts: {
    total: number;
    byAxis: Record<string, number>;
    byFacet: Record<string, number>;
    bySource: Record<string, number>;
    byDepth: Record<string, number>;
    deprecated: number;
    /** 나무에는 있지만 붙일 수 없는 태그(selectable=false). */
    unselectable: number;
    withoutNameKo: number;
    withSynonyms: number;
  };
}

function entriesOf(json: unknown): { version: string | null; entries: unknown[] } | null {
  if (Array.isArray(json)) return { version: null, entries: json };
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    const list = o.tags ?? o.entries ?? o.items;
    if (Array.isArray(list)) return { version: typeof o.version === "string" && o.version.trim() ? o.version.trim() : null, entries: list };
  }
  return null;
}

const bump = (m: Record<string, number>, k: string) => {
  m[k] = (m[k] ?? 0) + 1;
};

/** 경고를 너무 많이 찍지 않는다(수천 개). 종류마다 앞 몇 개와 남은 수. */
function capped(list: string[], max = 20): string[] {
  return list.length <= max ? list : [...list.slice(0, max), `그 밖에 ${list.length - max}건 더`];
}

/** 뿌리 깊이. 자식은 부모 깊이 + 1. */
export const ROOT_DEPTH = 1;

export function parseTaxonomyFiles(files: TaxonomyFileInput[], opts: { version?: string } = {}): TaxonomyParseResult {
  const errors: string[] = [];
  const nameWarnings: string[] = [];
  const versions = new Set<string>();
  const rows: z.infer<typeof taxonomyEntrySchema>[] = [];
  for (const f of files) {
    const got = entriesOf(f.json);
    if (!got) {
      errors.push(`${f.path}: 항목 배열이나 { tags: [...] } 모양이 아니에요`);
      continue;
    }
    if (got.version) versions.add(got.version);
    got.entries.forEach((e, i) => {
      const r = taxonomyEntrySchema.safeParse(e);
      if (!r.success) {
        const id = (e as { id?: unknown })?.id;
        errors.push(`${f.path} ${i + 1}번째${typeof id === "string" ? `(${id})` : ""}: ${r.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join(", ")}`);
        return;
      }
      rows.push(r.data);
    });
  }

  let version: string | null = opts.version?.trim() || null;
  if (!version) {
    if (versions.size > 1) errors.push(`파일마다 버전이 달라요: ${[...versions].join(", ")}`);
    else version = [...versions][0] ?? null;
  }
  if (!version) errors.push("버전이 없어요. 파일의 version을 채우거나 --version으로 주세요");

  const byId = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (byId.has(r.id)) errors.push(`같은 id가 두 번 있어요: ${r.id}`);
    else byId.set(r.id, r);
  }
  for (const r of byId.values()) {
    if (r.axis === "what" && r.facet) errors.push(`${r.id}: 무엇 축(what)엔 갈래가 없어야 해요(${r.facet})`);
    if (r.parent_id) {
      const parent = byId.get(r.parent_id);
      if (!parent) errors.push(`${r.id}: 부모 ${r.parent_id}가 파일에 없어요`);
      else {
        if (parent.axis !== r.axis) errors.push(`${r.id}: 부모(${parent.id})와 축이 달라요`);
        if (parent.depth + 1 !== r.depth) errors.push(`${r.id}: 깊이 ${r.depth}가 부모 깊이 ${parent.depth}보다 하나 깊지 않아요`);
      }
    } else if (r.depth !== ROOT_DEPTH) errors.push(`${r.id}: 부모가 없는데 깊이가 ${r.depth}예요(뿌리는 ${ROOT_DEPTH})`);
    if (r.deprecated_by) {
      if (r.deprecated_by === r.id) errors.push(`${r.id}: 대체 태그가 자기 자신이에요`);
      else if (!byId.has(r.deprecated_by)) errors.push(`${r.id}: 대체 태그 ${r.deprecated_by}가 파일에 없어요`);
    }
    // 브랜드 규칙 §1, §5: 태그 이름에 "전시"와 가운뎃점을 쓰지 않는다(PRD 10절). 고칠 곳은 Roam-design.
    for (const n of [r.name_ko, ...r.synonyms_ko]) {
      if (n && (n.includes("전시") || n.includes("·"))) nameWarnings.push(`${r.id}: "${n}"에 "전시"나 가운뎃점이 있어요`);
    }
  }
  // 부모 고리 검사(깊이 검사가 대부분 막지만 파일이 틀렸을 때 불러오기가 멈추지 않게).
  for (const r of byId.values()) {
    const seen = new Set<string>();
    let cur: (typeof rows)[number] | undefined = r;
    while (cur?.parent_id) {
      if (seen.has(cur.id)) {
        errors.push(`${r.id}: 부모를 따라가면 고리가 생겨요`);
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parent_id);
    }
  }

  const tags: TaxonomyTag[] = [...byId.values()]
    .sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      axis: r.axis,
      facet: r.facet,
      parentId: r.parent_id,
      nameKo: r.name_ko,
      nameEn: r.name_en,
      synonymsKo: r.synonyms_ko,
      source: r.source,
      sourceId: r.source_id,
      depth: r.depth,
      selectable: r.selectable,
      deprecatedBy: r.deprecated_by,
      version: version ?? "",
    }));

  const counts: TaxonomyParseResult["counts"] = {
    total: tags.length,
    byAxis: {},
    byFacet: {},
    bySource: {},
    byDepth: {},
    deprecated: 0,
    unselectable: 0,
    withoutNameKo: 0,
    withSynonyms: 0,
  };
  for (const t of tags) {
    bump(counts.byAxis, t.axis);
    bump(counts.byFacet, t.facet ?? "(없음)");
    bump(counts.bySource, t.source);
    bump(counts.byDepth, String(t.depth));
    if (t.deprecatedBy) counts.deprecated += 1;
    if (!t.selectable) counts.unselectable += 1;
    if (!t.nameKo) counts.withoutNameKo += 1;
    if (t.synonymsKo.length) counts.withSynonyms += 1;
  }
  const warnings = capped(nameWarnings);
  if (counts.withoutNameKo) warnings.push(`한글 이름이 없는 태그 ${counts.withoutNameKo}개(영어 이름과 원본 id로 둬요, PRD 10절)`);
  return { version, tags, errors: capped(errors, 50), warnings, counts };
}
