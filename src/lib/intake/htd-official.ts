// 홈테이블데코페어 공식 참가업체 디렉터리 → brands.v1. 순수 함수, I/O 없음.
//
// 공식 사이트(hometabledeco.com)의 참가업체 디렉터리는 RX(Reed Exhibitions) exhibitor-directory 위젯이다.
// 명단은 페이지에 실린 공개 Algolia 검색 키로 `<eventId>-index`를 읽고(recordType:exhibitor, locale, eventEditionId 거르기),
// 소셜 링크는 상세 위젯이 부르는 공개 GraphQL(api.reedexpo.com/graphql/, X-ClientId만, 로그인 없음)에서 읽는다.
// 부스 번호(standReference)는 디렉터리에 있지만 배치도 전이라 형식이 섞여 있다. brands.v1에는 칸이 없어 원본 기록에만 남긴다.
//
// 이 모듈은 파일을 만들기만 한다. 적용은 사람이 /admin/intake 미리보기를 보고 한다.
import { BRANDS_FILE_VERSION, brandsFileSchema, type BrandsFile, type BrandsFileBrand } from "@/lib/intake/brands-schema";

/** Algolia 한 줄에서 쓰는 칸. */
export interface HtdAlgoliaExhibitor {
  id: string;
  organisationGuid: string;
  exhibitorName: string;
  companyName: string;
  exhibitorDescription?: string | null;
  website?: string | null;
  standReference?: string | null;
  representedBrands?: string[] | null;
  parentId?: string | null;
  mainStandHolderName?: string | null;
  exhibitorFilters?: { 카테고리?: { lvl0?: string[]; lvl1?: string[] } } | null;
}

/** GraphQL exhibitingOrganisation에서 쓰는 칸. */
export interface HtdDetail {
  website?: string | null;
  socialMedia?: { url: string | null; name: string | null }[] | null;
  multilingual?: { locale: string; displayName: string | null }[] | null;
}

/** 브랜드가 아닌 줄(주최 시험 계정, 주최 기획 공간). 회사명이나 이름에 이 말이 있으면 뺀다. */
export const HTD_NOT_BRAND: { test: RegExp; why: string }[] = [
  { test: /테스트 계정/, why: "주최 측 시험 계정" },
  { test: /^홈·?테이블데코페어( x |$)/, why: "주최 측 기획 공간" },
];

/** 대표 브랜드가 이보다 많으면(국가관, 기관관) 다른 이름으로 넣지 않는다. 이름만 같음 후보가 쏟아진다. */
const MAX_REPRESENTED_ALIASES = 3;

/**
 * 한 줄에 여러 참가 브랜드가 묶인 공동관. 대표 브랜드(representedBrands)를 각자 브랜드로 푼다.
 * 대표 브랜드가 많은 줄이 다 공동관은 아니다(수입사가 파는 브랜드, 갤러리 작가도 같은 칸에 온다). 그래서 이름으로 고른 줄만 푼다.
 * - 홍콩무역발전국: 디렉터리 이름과 소개에 참가 브랜드 11개가 적혀 있다. 이 브랜드들은 따로 줄이 없다.
 * 인도네시아 무역부 줄은 풀지 않는다. 회사마다 따로 줄이 있고 대표 브랜드 표기가 그 줄 이름과 달라(Faber Manufakturing, Faber Instruments) 겹쳐 생긴다.
 */
export const HTD_PAVILIONS: { test: RegExp; why: string }[] = [{ test: /^홍콩무역발전국/, why: "홍콩관(홍콩무역발전국 공동관)" }];

/** 공동관에서 푼 브랜드의 key 꼬리. 이름에서 영문 소문자와 숫자만 남긴다(Römer & Bechtel → romer-bechtel). */
export function htdPavilionKeyTail(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** 공동관 소개의 "• 이름: 설명" 줄에서 그 브랜드 줄을 찾는다. 대소문자는 가리지 않고, 줄 이름이 더 길면(Zentury Group) 그 이름을 돌려준다. */
export function pickHtdPavilionLine(description: string | null | undefined, brand: string): { label: string; text: string } | null {
  const want = brand.trim().toLowerCase();
  for (const raw of (description ?? "").split(/\n/)) {
    const m = /^\s*[•·\-*]\s*([^:]+?)\s*:\s*(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const label = m[1].trim();
    const l = label.toLowerCase();
    if (l === want || l.startsWith(`${want} `)) return { label, text: m[2] };
  }
  return null;
}

/** "924535:1: TOTAL LIVING & INTERIOR > 제조사" → "TOTAL LIVING & INTERIOR > 제조사". */
const facetLabel = (s: string) => s.replace(/^\d+:\d+:\s*/, "").replace(/ /g, " ").trim();

/** 디렉터리 분류 첫째 단(TOTAL LIVING & INTERIOR 등). 여럿이면 디렉터리 순서의 첫 값. */
export function pickHtdCategory(row: HtdAlgoliaExhibitor): string | undefined {
  return row.exhibitorFilters?.카테고리?.lvl0?.map(facetLabel)[0]?.slice(0, 60);
}

/** 둘째 단에 "개인(디자이너/작가)"가 있으면 참가 구분으로 남긴다. 나머지(제조사, 수입 등)는 업태라 넣지 않는다. */
export function pickHtdParticipationType(row: HtdAlgoliaExhibitor): string | undefined {
  const lvl1 = row.exhibitorFilters?.카테고리?.lvl1?.map(facetLabel) ?? [];
  return lvl1.some((x) => x.endsWith("개인(디자이너/작가)")) ? "개인(디자이너/작가)" : undefined;
}

/**
 * 인스타 링크에서 계정을 읽어 `https://www.instagram.com/<계정>/`로 맞춘다. 계정이 없으면 null.
 * 디렉터리에 적힌 모양이 고르지 않다(`https://www.https://www.instagram.com/x/`, 뒤에 붙은 ` *405`, `instargram` 오타).
 * 계정 글자는 디렉터리 값 그대로 쓰고 새로 찾지 않는다.
 */
export function normalizeHtdInstagram(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /instar?gram\.com\/([A-Za-z0-9._]+)/i.exec(raw);
  if (!m) return null;
  const handle = m[1].replace(/\.+$/, "");
  if (!handle || ["p", "reel", "explore", "accounts"].includes(handle.toLowerCase())) return null;
  return `https://www.instagram.com/${handle}/`;
}

const isInstagram = (u: string) => /instar?gram\.com/i.test(u);

/** 웹사이트 칸에서 인스타가 아닌 첫 http 주소. 여러 주소가 공백으로 붙어 오기도 한다. */
export function pickHtdWebsite(raw: string | null | undefined): string | null {
  if (!raw) return null;
  for (const tok of raw.split(/\s+/)) {
    if (!tok || isInstagram(tok)) continue;
    const withScheme = /^https?:\/\//i.test(tok) ? tok : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(tok) ? `https://${tok}` : null;
    if (!withScheme) continue;
    try {
      return new URL(withScheme).toString();
    } catch {
      continue;
    }
  }
  return null;
}

/** 인스타: 소셜 칸의 INSTAGRAM 먼저, 없으면 웹사이트 칸에 적힌 인스타 주소. */
export function pickHtdInstagram(row: HtdAlgoliaExhibitor, detail?: HtdDetail): string | null {
  for (const s of detail?.socialMedia ?? []) {
    if ((s.name ?? "").toUpperCase() === "INSTAGRAM" || isInstagram(s.url ?? "")) {
      const ig = normalizeHtdInstagram(s.url);
      if (ig) return ig;
    }
  }
  for (const tok of (detail?.website ?? row.website ?? "").split(/\s+/)) if (isInstagram(tok)) return normalizeHtdInstagram(tok);
  return null;
}

export interface HtdBuildInput {
  rows: HtdAlgoliaExhibitor[];
  /** 참가업체 id(exh-…) → 상세. 없으면 Algolia 칸만 쓴다. */
  details: Map<string, HtdDetail>;
  exhibitionSlug: string | null;
  sourceUrl: string;
  /** 소개 출처 칸. 참가업체 상세 주소 모양(`{0}`에 organisationGuid). */
  detailUrlFormat: string;
  collectedAt: string;
  note?: string;
}

/** 명단 → brands.v1. 브랜드가 아닌 줄은 빼고 뺀 목록을 같이 돌려준다. 결과는 스키마로 검사한다. */
export function buildHtdBrandsFile(input: HtdBuildInput): {
  file: BrandsFile;
  excluded: { id: string; name: string; why: string }[];
} {
  const excluded: { id: string; name: string; why: string }[] = [];
  const brands: BrandsFileBrand[] = [];
  const rows = [...input.rows].sort((a, b) => a.id.localeCompare(b.id));
  for (const r of rows) {
    const name = r.exhibitorName.trim();
    const company = r.companyName.trim();
    const skip = HTD_NOT_BRAND.find((x) => x.test.test(name) || x.test.test(company));
    if (skip) {
      excluded.push({ id: r.id, name, why: skip.why });
      continue;
    }
    const d = input.details.get(r.id);
    const aliasSet = new Set<string>();
    for (const m of d?.multilingual ?? []) if (m.locale.toLowerCase() !== "ko-kr" && m.displayName) aliasSet.add(m.displayName.trim());
    const rep = (r.representedBrands ?? []).map((x) => x.trim()).filter(Boolean);
    if (rep.length <= MAX_REPRESENTED_ALIASES) rep.forEach((x) => aliasSet.add(x));
    aliasSet.delete(name);
    aliasSet.delete(company);
    const aliases = [...aliasSet].filter((x) => x.length <= 120);
    const ig = pickHtdInstagram(r, d);
    const web = pickHtdWebsite(d?.website ?? r.website);
    const intro = (r.exhibitorDescription ?? "").trim();
    const category = pickHtdCategory(r);
    const participationType = pickHtdParticipationType(r);
    const key = `htd-${r.id.replace(/^exh-/, "").slice(0, 8)}`;
    brands.push({
      key,
      name,
      ...(company && company !== name ? { company: company.slice(0, 120) } : {}),
      ...(aliases.length ? { aliases } : {}),
      ...(ig ? { instagramUrl: ig } : {}),
      ...(web ? { websiteUrl: web } : {}),
      ...(intro
        ? {
            intro: {
              text: intro.slice(0, 4000),
              status: "collected" as const,
              source: input.detailUrlFormat.replace("{0}", r.organisationGuid),
            },
          }
        : {}),
      ...(category ? { category } : {}),
      ...(participationType ? { participationType } : {}),
    });
    if (HTD_PAVILIONS.some((p) => p.test.test(name)))
      for (const member of rep) {
        const line = pickHtdPavilionLine(r.exhibitorDescription, member);
        const memberAliases = line && line.label !== member ? [line.label] : [];
        brands.push({
          key: `${key}-${htdPavilionKeyTail(member)}`,
          name: member,
          ...(memberAliases.length ? { aliases: memberAliases } : {}),
          ...(line
            ? {
                intro: {
                  text: `${line.label}: ${line.text}`.slice(0, 4000),
                  status: "collected" as const,
                  source: input.detailUrlFormat.replace("{0}", r.organisationGuid),
                },
              }
            : {}),
          ...(category ? { category } : {}),
        });
      }
  }
  const file: BrandsFile = {
    version: BRANDS_FILE_VERSION,
    exhibitionSlug: input.exhibitionSlug,
    source: { url: input.sourceUrl, collectedAt: input.collectedAt, ...(input.note ? { note: input.note } : {}) },
    brands,
  };
  brandsFileSchema.parse(file);
  return { file, excluded };
}

/**
 * 지난 파일과 잇는다.
 * - 같은 참가업체(key)가 디렉터리에서 이름을 바꿨으면 지난 이름을 aliases에 남긴다.
 *   key가 같으니 새 브랜드로 생기지 않고, 지난 이름으로 적힌 부스(배치도 영문 이름 등)나 연락 기록도 이름으로 이어진다.
 * - 지난 파일에 있었는데 이번 명단에 없는 줄은 지우지 않고 뒤에 그대로 둔다(kept). 빠진 이유는 사람이 확인한다.
 */
export function carryHtdPreviousNames(
  file: BrandsFile,
  prev: Pick<BrandsFile, "brands">,
): { file: BrandsFile; renamed: { key: string; from: string; to: string }[]; kept: BrandsFileBrand[] } {
  const prevByKey = new Map(prev.brands.map((b) => [b.key, b]));
  const renamed: { key: string; from: string; to: string }[] = [];
  const brands = file.brands.map((b) => {
    const p = prevByKey.get(b.key);
    if (!p || p.name === b.name) return b;
    renamed.push({ key: b.key, from: p.name, to: b.name });
    const aliases = [...new Set([...(b.aliases ?? []), p.name])].filter((x) => x !== b.name && x !== b.company).slice(0, 30);
    return { ...b, aliases };
  });
  const now = new Set(brands.map((b) => b.key));
  const kept = prev.brands.filter((b) => !now.has(b.key));
  const next = { ...file, brands: [...brands, ...kept] };
  brandsFileSchema.parse(next);
  return { file: next, renamed, kept };
}
