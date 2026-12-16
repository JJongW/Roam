/**
 * 부스 aliases 중 "함께 나온 브랜드"로 보여 줄 이름만 고른다.
 *
 * booth.aliases는 "이 부스를 찾을 수 있는 다른 이름"이다(검색 lib/booth/normalize.ts,
 * map-v2/map-search.ts, iOS FairMapModel이 그대로 쓴다). 인입 파일 대부분은 여기에
 * 같은 브랜드의 영문 이름, 띄어쓰기나 표기만 다른 이름을 넣는다
 * (공예트렌드페어 "오수빈 (폴스킨터)" → "Subeen Oh (Polskinter)").
 * 그래서 상세의 "함께 나온 브랜드"에는 부스 이름, 상호, 대표 브랜드 이름의 변형이 아닌 것만 남긴다.
 * 검색용 aliases는 건드리지 않는다.
 */

const HANGUL = /[ㄱ-ㆎ가-힣]/;
const LATIN = /[A-Za-z]/;

function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** 띄어쓰기, 쉼표, &, /, |, +, ×, 괄호, 단독 x로 나눈 조각. "정채빈, 박지민" → ["정채빈", "박지민"]. */
function pieces(s: string): string[] {
  return s
    .normalize("NFKC")
    .split(/\s[xX]\s|[\s,&/|+×·()[\]ㅣ]+/)
    .map(norm)
    .filter(Boolean);
}

/** 짧은 쪽 글자가 긴 쪽에 순서대로 다 있다("홍익대시각디자인과" ⊂ "홍익대학교시각디자인과"). */
function isAbbreviation(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 4 || short.length / long.length < 0.6) return false;
  let i = 0;
  for (const ch of long) if (ch === short[i]) i++;
  return i === short.length;
}

/** 한글 이름에 로마자만 있는 이름, 로마자 이름에 한글만 있는 이름 — 같은 이름의 다른 표기로 본다. */
function isOtherScript(alias: string, name: string): boolean {
  const nameHangul = HANGUL.test(name);
  const aliasHangul = HANGUL.test(alias);
  if (nameHangul && !aliasHangul && LATIN.test(alias)) return true;
  if (!nameHangul && LATIN.test(name) && aliasHangul && !LATIN.test(alias)) return true;
  return false;
}

/**
 * alias가 refs의 다른 표기인지. refs[0]은 부스 이름, 나머지는 상호와 대표 브랜드의 이름들.
 * 같은 글자, 한쪽이 다른 쪽을 품음, 조각이 다 이름 안에 있음, 줄임말, 부스 이름의 다른 문자 표기(영문, 한글).
 */
export function isNameVariant(alias: string, refs: readonly (string | null | undefined)[]): boolean {
  const a = norm(alias);
  if (!a) return true;
  const names = refs.filter((r): r is string => !!r && !!norm(r));
  if (!names.length) return false;
  const normed = names.map(norm);
  if (
    normed.some(
      (n) => n === a || (n.length >= 2 && a.includes(n)) || n.includes(a) || isAbbreviation(a, n),
    )
  )
    return true;
  const ps = pieces(alias);
  if (ps.length > 1 && ps.every((p) => normed.some((n) => n.includes(p)))) return true;
  return isOtherScript(alias, names[0]);
}

/**
 * 상세 "함께 나온 브랜드"에 보여 줄 이름. aliases에서 부스 이름, 상호, 대표 브랜드 이름의 변형을 빼고
 * 같은 이름이 두 번 나오면 하나만 남긴다.
 */
export function coExhibitorNames(
  aliases: readonly string[] | null | undefined,
  refs: { name: string; company?: string | null; brandNames?: readonly (string | null | undefined)[] },
): string[] {
  if (!aliases?.length) return [];
  const all = [refs.name, refs.company, ...(refs.brandNames ?? [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const alias of aliases) {
    const key = norm(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (isNameVariant(alias, all)) continue;
    out.push(alias.trim());
  }
  return out;
}
