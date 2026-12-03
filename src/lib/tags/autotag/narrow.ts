// 자동 태깅 좁히기(순수, 결정적). 태그 데이터베이스 약 1만 9천 개를 프롬프트 하나에 넣을 수 없어서,
// 서비스가 브랜드마다 고를 수 있는 짧은 목록(메뉴)을 먼저 만들고 모델은 그 안에서만 고른다.
// 설계와 버린 안: docs/decisions/2026-12-03_취향-태그-자동-태깅.md
//
// 메뉴 = ① 늘 넣는 B축 기본(Roam 손 목록 color, motif, mood 전부 + 한글 이름이 있는 AAT 항목)
//       ② 주최 측 분류 → A축 씨앗 하위 나무(씨앗에서 두 단 아래까지)
//          모델이 글과 사진에서 "무엇" 태그를 하나도 못 찾으면 씨앗 자체를 주최 측 분류 근거로 붙인다(organizerCategoryTags, 12-03 헤더 결정).
//       ③ 소개 글 낱말 맞추기(한글 이름, 동의어, 영어 이름)로 걸린 태그와 그 A축 조상
// 같은 입력이면 늘 같은 메뉴가 나온다(정렬 고정). 두 번째 단계(refineMenu)는 고른 A축 태그의 더 세부 자식을 낸다.
import {
  ancestorIds,
  descendantIds,
  pathNames,
  resolveSelectable,
  type IndexedTag,
  type TaxonomyIndex,
} from "./taxonomy-index";
import type { TaxonomyAxis, TaxonomyFacet } from "@/lib/types";

/** 메뉴에 든 이유. 프롬프트엔 안 나가고 드라이런 기록과 테스트가 본다. */
export type MenuReason = "base" | "category" | "hit" | "ancestor" | "refine" | "lookup";

export interface MenuItem {
  id: string;
  axis: TaxonomyAxis;
  facet: TaxonomyFacet | null;
  /** 맨 위부터 자기까지 이름. */
  path: string[];
  nameKo: string | null;
  nameEn: string | null;
  synonymsKo: string[];
  reason: MenuReason;
  /** reason=hit일 때 소개 글에서 걸린 말. */
  matched?: string;
}

/**
 * 주최 측 분류 → A축 씨앗(Google 분류 id). 새해 준비상점 시범(2026-12)용.
 * 키는 부스 분류 slug(booth.tags)와 브랜드 파일의 한글 분류 이름 둘 다 받는다.
 * 씨앗이 없으면 낱말 맞추기만으로 메뉴를 만든다(주최 프로그램 같은 분류).
 */
export const CATEGORY_SEEDS: Record<string, string[]> = {
  "ny-stationery": ["g:922", "g:2559", "g:16"],
  "새해 문구전": ["g:922", "g:2559", "g:16"],
  "ny-calendar": ["g:927", "g:922"],
  캘린더전: ["g:927", "g:922"],
  "ny-book": ["g:783"],
  "새해 도서전": ["g:783"],
  "ny-hobby-wellness": ["g:5710", "g:990", "g:491"],
  "취미/웰니스": ["g:5710", "g:990", "g:491"],
  "ny-life-health": ["g:469", "g:696"],
  "생활/건강": ["g:469", "g:696"],
  "ny-language": ["g:783"],
  "외국어/학습": ["g:783"],
  "ny-finance": ["g:783"],
  "재테크/금융": ["g:783"],
  "ny-worry": ["g:783"],
  "불안/걱정": ["g:783"],
};

/**
 * 모델이 "무엇" 태그를 못 찾았을 때 분류만 보고 붙이는 씨앗. 없으면 CATEGORY_SEEDS를 그대로 쓴다.
 * 메뉴 씨앗보다 좁다. 취미/웰니스는 취미와 창작만 붙이고, 운동과 피트니스(g:990), 건강 관리(g:491)는
 * 메뉴에만 남겨 소개 글에 운동이나 건강 얘기가 있을 때 모델이 고르게 한다
 * (12-03 시험: 팬 서비스 피켓, 불교 소품 번뇌상사에 운동, 건강 태그가 붙음. Ted "분류 더 쪼개자").
 */
export const CATEGORY_FALLBACK_SEEDS: Record<string, string[]> = {
  "ny-hobby-wellness": ["g:5710"],
  "취미/웰니스": ["g:5710"],
};

/** 부스 분류 slug → 주최 측이 붙인 분류 이름(근거로 보여 줄 말). 한글 키는 그 자체가 이름이다. */
export const CATEGORY_NAMES: Record<string, string> = {
  "ny-stationery": "새해 문구전",
  "ny-calendar": "캘린더전",
  "ny-book": "새해 도서전",
  "ny-hobby-wellness": "취미/웰니스",
  "ny-life-health": "생활/건강",
  "ny-language": "외국어/학습",
  "ny-finance": "재테크/금융",
  "ny-worry": "불안/걱정",
};

/**
 * 주최 측 분류로만 붙인 태그의 확신. 0.5 이하라 늘 사람 검토 큐(LOW_CONFIDENCE 0.7 미만)로 간다.
 * 분류는 브랜드가 아니라 주최 측이 정한 구역이라 브랜드가 실제로 무엇을 파는지와 어긋날 수 있다.
 */
export const ORGANIZER_CATEGORY_CONFIDENCE = 0.4;

export interface OrganizerCategoryTag {
  id: string;
  axis: TaxonomyAxis;
  facet: TaxonomyFacet | null;
  /** 이 태그를 낸 주최 측 분류 이름들(근거 value). */
  categories: string[];
}

/** 분류 키(slug나 한글 이름)를 보여 줄 이름으로. 모르는 slug는 그대로. */
export function categoryDisplayName(c: string): string {
  const k = c.trim();
  return CATEGORY_NAMES[k] ?? k;
}

/**
 * 주최 측 분류 → A축 씨앗 태그(결정적). 씨앗 자체만 낸다(하위 나무는 메뉴에만). 같은 씨앗이 여러 분류에서 오면 분류 이름을 모은다.
 * 고를 수 없거나 옛 태그면 대체 태그로, 그것도 없으면 뺀다.
 */
export function organizerCategoryTags(index: TaxonomyIndex, categories: string[]): OrganizerCategoryTag[] {
  const byId = new Map<string, OrganizerCategoryTag>();
  for (const c of categories) {
    const seeds = CATEGORY_FALLBACK_SEEDS[c.trim()] ?? CATEGORY_SEEDS[c.trim()];
    if (!seeds) continue;
    const name = categoryDisplayName(c);
    for (const s of seeds) {
      const t = resolveSelectable(index, s);
      if (!t || t.axis !== "what") continue;
      const prev = byId.get(t.id);
      if (!prev) byId.set(t.id, { id: t.id, axis: t.axis, facet: t.facet, categories: [name] });
      else if (!prev.categories.includes(name)) prev.categories.push(name);
    }
  }
  return [...byId.values()];
}

/** 씨앗 하나에서 몇 단 아래까지, 몇 개까지 넣나. */
export const SEED_EXTRA_DEPTH = 2;
export const SEED_CAP = 60;
/** 낱말로 걸린 태그 상한(긴 말부터). */
export const HIT_CAP = 80;
/** 메뉴 전체 상한. 넘으면 이유 순서(hit > ancestor > category > base)로 남긴다. */
export const MENU_CAP = 400;
/** 두 번째 단계: 고른 태그 하나에서 몇 단, 몇 개, 전체 몇 개. */
export const REFINE_EXTRA_DEPTH = 2;
export const REFINE_CAP_PER_TAG = 40;
export const REFINE_CAP = 120;

const HANGUL = /[가-힣]/;
const LATIN = /[a-z]/i;
/** 한 글자 한글 태그(책, 차, 실, 금) 뒤에 와도 되는 조사. "책임", "금융"에 걸리지 않게 한다. */
const ONE_CHAR_PARTICLES = "은는이가을를과와의도로에만";

/** 비교용으로 맞춘 글: 소문자, 따옴표 통일, 공백 하나. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const compact = (s: string) => s.replace(/\s+/g, "");

interface Term {
  tagId: string;
  /** 원래 말(근거로 보여 줄 것). */
  raw: string;
  kind: "ko" | "ko1" | "latin";
  /** ko: 공백 없앤 말, ko1: 한 글자, latin: 소문자. */
  key: string;
  re?: RegExp;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 색인에서 맞출 말 목록. 브랜드마다 다시 만들지 않게 한 번 만든다(1만 9천 개). */
export function buildTerms(index: TaxonomyIndex): Term[] {
  const out: Term[] = [];
  for (const t of index.byId.values()) {
    const target = resolveSelectable(index, t.id);
    if (!target) continue;
    const words: { raw: string; fromEn: boolean }[] = [
      ...(t.nameKo ? [{ raw: t.nameKo, fromEn: false }] : []),
      ...t.synonymsKo.map((raw) => ({ raw, fromEn: false })),
      ...(t.nameEn ? [{ raw: t.nameEn, fromEn: true }] : []),
    ];
    const seen = new Set<string>();
    for (const w of words) {
      const n = normalizeText(w.raw);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      if (HANGUL.test(n)) {
        const key = compact(n);
        if (key.length === 1) {
          out.push({
            tagId: target.id,
            raw: w.raw,
            kind: "ko1",
            key,
            re: new RegExp(`(^|[^가-힣])${escapeRe(key)}(?=$|[^가-힣]|[${ONE_CHAR_PARTICLES}](?:$|[^가-힣]))`),
          });
        } else out.push({ tagId: target.id, raw: w.raw, kind: "ko", key });
      } else if (LATIN.test(n)) {
        // 영어 원래 이름은 4자 이상만(art, ink 같은 짧은 말이 영어 단어 곳곳에 걸린다). 사람이 넣은 동의어는 2자부터(DIY).
        if (n.length < (w.fromEn ? 4 : 2)) continue;
        out.push({ tagId: target.id, raw: w.raw, kind: "latin", key: n, re: new RegExp(`(^|[^a-z0-9])${escapeRe(n)}(?=$|[^a-z0-9])`) });
      }
    }
  }
  return out;
}

export interface LexicalHit {
  tagId: string;
  term: string;
}

/** 소개 글에서 태그 이름, 동의어, 영어 이름을 찾는다. 같은 태그는 가장 긴 말 하나만. */
export function lexicalHits(text: string, terms: Term[]): LexicalHit[] {
  const norm = normalizeText(text);
  const comp = compact(norm);
  const hasLatin = LATIN.test(norm);
  const best = new Map<string, string>();
  for (const term of terms) {
    let hit = false;
    if (term.kind === "ko") hit = comp.includes(term.key);
    else if (term.kind === "ko1") hit = term.re!.test(norm);
    else hit = hasLatin && term.re!.test(norm);
    if (!hit) continue;
    const prev = best.get(term.tagId);
    if (!prev || term.raw.length > prev.length) best.set(term.tagId, term.raw);
  }
  return [...best.entries()]
    .map(([tagId, term]) => ({ tagId, term }))
    .sort((a, b) => b.term.length - a.term.length || a.tagId.localeCompare(b.tagId));
}

function toItem(index: TaxonomyIndex, t: IndexedTag, reason: MenuReason, matched?: string): MenuItem {
  return {
    id: t.id,
    axis: t.axis,
    facet: t.facet,
    path: pathNames(index, t.id),
    nameKo: t.nameKo,
    nameEn: t.nameEn,
    synonymsKo: t.synonymsKo,
    reason,
    ...(matched ? { matched } : {}),
  };
}

const ROAM_LIST_FACETS: TaxonomyFacet[] = ["color", "motif", "mood"];

/** 늘 넣는 B축 기본: Roam 손 목록(색, 모티프, 분위기) 전부와 한글 이름이 있는 AAT(스타일, 재료, 기법). */
export function baseFormMenu(index: TaxonomyIndex): IndexedTag[] {
  const out: IndexedTag[] = [];
  for (const t of index.byId.values()) {
    if (t.axis !== "form" || !t.selectable || t.deprecatedBy) continue;
    if ((t.facet && ROAM_LIST_FACETS.includes(t.facet)) || t.nameKo) out.push(t);
  }
  return out;
}

export interface NarrowInput {
  /** 브랜드나 주최 측이 쓴 소개 원문. */
  intro: string | null;
  /** 브랜드 이름(낱말 맞추기에 같이 넣는다. "○○ 다이어리" 같은 이름이 있다). */
  name?: string | null;
  /** 주최 측 분류(slug나 한글 이름). 여러 개면 모두. */
  categories: string[];
}

export interface NarrowResult {
  menu: MenuItem[];
  hits: LexicalHit[];
  /** 씨앗을 못 찾은 분류. */
  unknownCategories: string[];
}

const REASON_RANK: Record<MenuReason, number> = { hit: 0, ancestor: 1, refine: 1, lookup: 1, category: 2, base: 3 };
const FACET_ORDER = ["", "style", "material", "technique", "color", "motif", "mood"];

function sortMenu(items: MenuItem[]): MenuItem[] {
  return items.sort(
    (a, b) =>
      (a.axis === b.axis ? 0 : a.axis === "what" ? -1 : 1) ||
      FACET_ORDER.indexOf(a.facet ?? "") - FACET_ORDER.indexOf(b.facet ?? "") ||
      a.path.join(">").localeCompare(b.path.join(">")) ||
      a.id.localeCompare(b.id),
  );
}

/** 첫 단계 메뉴. 같은 입력이면 같은 결과. */
export function narrow(index: TaxonomyIndex, terms: Term[], input: NarrowInput, base: IndexedTag[] = baseFormMenu(index)): NarrowResult {
  const picked = new Map<string, MenuItem>();
  const add = (t: IndexedTag | null | undefined, reason: MenuReason, matched?: string) => {
    if (!t) return;
    const prev = picked.get(t.id);
    if (prev && REASON_RANK[prev.reason] <= REASON_RANK[reason]) return;
    picked.set(t.id, toItem(index, t, reason, matched ?? prev?.matched));
  };

  const text = [input.name ?? "", input.intro ?? ""].filter(Boolean).join("\n");
  const hits = text ? lexicalHits(text, terms).slice(0, HIT_CAP) : [];
  for (const h of hits) {
    const t = index.byId.get(h.tagId);
    add(t, "hit", h.term);
    // A축은 조상도 같이 낸다(세부가 틀리면 한 단 위를 고를 수 있게). AAT 조상은 "materials by composition" 같은 분류용 말이라 뺀다.
    if (t?.axis === "what") for (const a of ancestorIds(index, t.id)) add(resolveSelectable(index, a), "ancestor");
  }

  const unknownCategories: string[] = [];
  for (const c of input.categories) {
    const seeds = CATEGORY_SEEDS[c.trim()];
    if (!seeds) {
      unknownCategories.push(c);
      continue;
    }
    for (const s of seeds) {
      const seed = resolveSelectable(index, s);
      if (!seed) continue;
      add(seed, "category");
      let n = 0;
      for (const d of descendantIds(index, seed.id, SEED_EXTRA_DEPTH)) {
        if (n >= SEED_CAP) break;
        const t = resolveSelectable(index, d);
        if (!t || t.id !== d) continue;
        add(t, "category");
        n += 1;
      }
    }
  }

  for (const t of base) add(t, "base");

  let menu = [...picked.values()];
  if (menu.length > MENU_CAP) {
    menu = menu
      .sort((a, b) => REASON_RANK[a.reason] - REASON_RANK[b.reason] || a.id.localeCompare(b.id))
      .slice(0, MENU_CAP);
  }
  return { menu: sortMenu(menu), hits, unknownCategories };
}

/**
 * 두 번째 단계 메뉴: 첫 단계에서 고른 A축 태그의 더 세부 자식(첫 메뉴에 없던 것)만.
 * 비면 두 번째 단계를 부르지 않는다.
 */
export function refineMenu(index: TaxonomyIndex, pickedWhatIds: string[], firstMenuIds: Set<string>): { parentId: string; items: MenuItem[] }[] {
  const out: { parentId: string; items: MenuItem[] }[] = [];
  let total = 0;
  for (const pid of [...new Set(pickedWhatIds)].sort()) {
    const parent = index.byId.get(pid);
    if (!parent || parent.axis !== "what") continue;
    const items: MenuItem[] = [];
    for (const d of descendantIds(index, pid, REFINE_EXTRA_DEPTH)) {
      if (items.length >= REFINE_CAP_PER_TAG || total + items.length >= REFINE_CAP) break;
      if (firstMenuIds.has(d)) continue;
      const t = resolveSelectable(index, d);
      if (!t || t.id !== d) continue;
      items.push(toItem(index, t, "refine"));
    }
    if (items.length) {
      out.push({ parentId: pid, items: sortMenu(items) });
      total += items.length;
    }
  }
  return out;
}

/** 후보 하나로 데이터베이스를 다시 찾을 때 한 후보에서 낼 태그 수. */
export const LOOKUP_CAP = 6;

const singular = (w: string) => w.replace(/(ies)$/, "y").replace(/(ches|shes|sses|xes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");

/**
 * 모델이 낸 후보(목록에 없던 말)로 태그 데이터베이스를 한 번 더 찾는다(결정적).
 * 한글 이름이 빈 태그가 많아(A축 5,595개 중 625개만 한글) 첫 메뉴의 낱말 맞추기로 못 잡은 것을 영어 이름으로 잡는다.
 * 찾은 태그는 두 번째 단계에서 모델이 다시 고른다(서비스가 바로 붙이지 않는다).
 */
export function lookupCandidateTags(index: TaxonomyIndex, c: { label: string; nameEn?: string | null; axis?: TaxonomyAxis | null }, exclude: Set<string>): MenuItem[] {
  const ko = compact(normalizeText(c.label));
  const en = c.nameEn ? normalizeText(c.nameEn) : "";
  const enWords = en ? en.split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map(singular) : [];
  const scored: { t: IndexedTag; score: number }[] = [];
  for (const t of index.byId.values()) {
    if (exclude.has(t.id) || (c.axis && t.axis !== c.axis)) continue;
    const r = resolveSelectable(index, t.id);
    if (!r || r.id !== t.id) continue;
    let score = 0;
    const kos = [t.nameKo, ...t.synonymsKo].filter((x): x is string => !!x).map((x) => compact(normalizeText(x)));
    if (ko.length >= 2 && kos.some((k) => k === ko)) score = 3;
    else if (ko.length >= 2 && kos.some((k) => k.length >= 2 && (k.includes(ko) || ko.includes(k)))) score = 2;
    if (enWords.length && t.nameEn) {
      const tn = normalizeText(t.nameEn);
      const tWords = new Set(tn.split(/[^a-z0-9]+/).filter(Boolean).map(singular));
      if (tn === en) score = Math.max(score, 3);
      else if (enWords.every((w) => tWords.has(w))) score = Math.max(score, 2);
    }
    if (score) scored.push({ t, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.t.depth - b.t.depth || a.t.id.localeCompare(b.t.id))
    .slice(0, LOOKUP_CAP)
    .map(({ t }) => toItem(index, t, "lookup"));
}

/** 프롬프트에 넣는 메뉴 한 줄. 예: `g:956 | 무엇 | 사무용품 > 일반 사무용품 > 종이 제품 (Paper Products)` */
export function menuLine(item: MenuItem): string {
  const where = item.axis === "what" ? "무엇" : `생김새/${item.facet ?? "?"}`;
  const en = item.nameEn && item.nameEn !== item.path[item.path.length - 1] ? ` (${item.nameEn})` : "";
  const syn = item.synonymsKo.length ? ` [같은 말: ${item.synonymsKo.slice(0, 6).join(", ")}]` : "";
  // AAT는 계층이 깊고(14단) 위쪽은 분류용 영어 말이라 뒤 네 단만 보인다.
  const path = item.path.length > 4 ? ["…", ...item.path.slice(-4)] : item.path;
  return `${item.id} | ${where} | ${path.join(" > ")}${en}${syn}`;
}

