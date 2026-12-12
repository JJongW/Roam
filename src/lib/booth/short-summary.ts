// 부스 짧은 요약(한두 줄)과 태그 한 줄 — 규칙과 고르기. 순수, LLM 없음, Node 모듈 없음(관리자 화면도 쓴다).
//
// 2026-12-11 Ted 결정 16번: 부스를 누르면 어떤 브랜드, 어떤 부스인지 짧은 설명이 나와야 한다.
// 소개글이 있으면 한두 줄로 줄인 요약을 미리 만들어 보여 주고, 없으면 분류 태그 한 줄을 보여 준다.
// 요약은 자동으로 만들되 어드민에서 보고, 고치고, 숨긴다. 규칙 검사에 걸리면 요약 대신 태그 한 줄.
// 결정 기록: docs/decisions/2026-12-12_부스-짧은-요약.md
//
// "서비스가 판단, LLM은 말만": 모델은 문장만 쓰고, 보일지 말지는 여기 규칙이 정한다.
// 규칙은 두 겹이다.
//  - shortSummaryIssues: 브랜드 규칙(00_brand-rules.md §1 "전시" 금지, §5 해요체, 가운뎃점 금지, 단정과 압박 금지)과 길이.
//    원문 없이 글만 본다. API가 읽을 때마다 다시 보고(규칙이 더 엄해져도 낡은 요약이 나가지 않게), 사람이 고칠 때도 본다.
//  - generatedSummaryIssues: 위 + 원문에 없는 숫자, 영문, 과장이 생겼는지(lib/brands/tone-gate.ts 소개 게이트를 빌린다).
//    모델이 쓴 글에만 건다. 사람이 고친 글은 사람이 사실을 책임진다.
import { checkToneConversion } from "@/lib/brands/tone-gate";
import type { BoothShortLine, BoothShortSummary } from "@/lib/types";

/** 한두 줄. iOS 부스 카드 너비(약 343pt)에서 작은 글씨 한 줄이 한글 24자 안팎이라 두 줄 ≈ 50자. Figma 카드가 정해지면 다시 본다. */
export const SHORT_SUMMARY_MAX_CHARS = 50;
/** 문장 수 상한. 한 문장이 기본, 두 문장까지. */
export const SHORT_SUMMARY_MAX_SENTENCES = 2;
/** 태그 한 줄에 넣을 태그 수. */
export const TAG_LINE_MAX = 3;

/** 단정, 과장, 압박. 원문과 상관없이 짧은 요약엔 쓰지 않는다(§5 "확실히 취향이에요", "무조건 가보세요" 금지). */
const ASSERTIVE = [
  "무조건",
  "반드시",
  "확실히",
  "꼭 가",
  "꼭 들러",
  "놓치면 후회",
  "놓치지 마",
  "강추",
  "필수",
  "최고",
  "완벽",
  "대박",
  "역대급",
  "압도적",
  "취향저격",
  "취향 저격",
];

/** 해요체가 아닌 종결(합니다체, 평서 반말, 명사형). 문장 끝만 본다. */
const NON_HAEYO_END = /(습니다|입니다|합니다|됩니다|니다|한다|있다|없다|이다|된다|었다|았다|했다|함|음|임)$/u;

function sentences(s: string): string[] {
  return s
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?。])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function stripEnd(s: string): string {
  return s.replace(/[\s.!?。~)"'”’]+$/u, "");
}

/**
 * 짧은 요약의 브랜드 규칙과 길이. 문제가 없으면 빈 배열. 문장은 관리자 화면에 그대로 보인다(해요체).
 * 행사장 고유명사("킨텍스 제2전시장")의 "전시"는 허용한다(§1 2026-11-20 예외).
 */
export function shortSummaryIssues(text: string): string[] {
  const issues: string[] = [];
  const t = text.trim();
  if (!t) return ["요약이 비어 있어요"];
  if (/\n/.test(t)) issues.push("줄바꿈 없이 한 덩어리로 써 주세요");
  if (t.length > SHORT_SUMMARY_MAX_CHARS) issues.push(`너무 길어요(${t.length}자, ${SHORT_SUMMARY_MAX_CHARS}자 안)`);
  const ss = sentences(t);
  if (ss.length > SHORT_SUMMARY_MAX_SENTENCES) issues.push(`문장이 ${ss.length}개예요. ${SHORT_SUMMARY_MAX_SENTENCES}개 안으로 줄여 주세요`);

  // §1 "전시" 금지. 장소 고유명사와 낱말 안에 우연히 든 "전시"(에이전시, 발전시켜요)는 뺀다.
  const jeonsi = t.replace(/제\s*\d+\s*전시장|에이전시|발전시|충전시|전시간/gu, " ");
  if (jeonsi.includes("전시")) issues.push(`"전시"라는 말이 있어요. 박람회, 페어, 행사로 바꿔 주세요`);
  // §5 가운뎃점 금지. 비슷한 점들도 같이 본다.
  if (/[·・‧∙]/u.test(t)) issues.push("가운뎃점이 있어요. 쉼표나 와, 과로 바꿔 주세요");

  // §5 해요체. 문장마다 끝을 본다.
  for (const s of ss) {
    const end = stripEnd(s);
    if (!end) continue;
    if (NON_HAEYO_END.test(end)) issues.push(`해요체가 아닌 문장이 있어요: ${s.slice(-15)}`);
    else if (!/요$/u.test(end) && /[가-힣A-Za-z0-9]$/u.test(end)) issues.push(`문장 끝을 해요체로 맺어 주세요: ${s.slice(-15)}`);
    // 권유와 명령은 결정을 방문객에게서 가져간다(§5 행동을 강요하지 않는다).
    if (/(?:세요|십시오)$/u.test(end)) issues.push(`방문객에게 권하는 문장이 있어요: ${s.slice(-15)}`);
    // 전하는 말("~대요")은 Roam이 직접 확인한 말이 아니라 남의 말을 옮기는 꼴이다(2026-11-30 Ted).
    if (/[가-힣]대요$/u.test(end) && !/기대요$/u.test(end)) issues.push(`전하는 말투가 있어요: ${s.slice(-15)}`);
  }

  // §5 단정과 압박.
  for (const w of ASSERTIVE) if (t.includes(w)) issues.push(`단정하거나 재촉하는 말이 있어요: ${w}`);
  if (/!/.test(t)) issues.push("느낌표 없이 써 주세요");
  // 화자는 Roam이다. 방문객을 부르는 말, 브랜드 1인칭을 쓰지 않는다.
  const address = t.match(/여러분|당신|너는|너의|네가/u);
  if (address) issues.push(`방문객을 부르는 말이 있어요: ${address[0]}`);
  const fp = t.match(/(?:^|[\s(“"'‘])(저희|저는|저도|제가|저의)/u);
  if (fp) issues.push(`브랜드가 자기를 가리키는 말이 있어요: ${fp[1]}`);
  // 연락처와 꾸밈.
  if (/https?:\/\/|www\.|@[\w.]{2,}|#[^\s#]+/u.test(t)) issues.push("링크, 인스타 아이디, 해시태그 없이 써 주세요");
  if (/\p{Extended_Pictographic}/u.test(t)) issues.push("이모지 없이 써 주세요");
  // 회차에만 맞는 말과 부스 번호는 다른 회차 화면에서 틀린 말이 된다.
  const ep = t.match(/이번\s*(?:행사|박람회|페어|마켓|회차)/u);
  if (ep) issues.push(`한 회차에만 맞는 말이 있어요: ${ep[0]}`);

  return [...new Set(issues)];
}

/**
 * 모델이 쓴 요약의 검사: shortSummaryIssues + 원문에 없는 숫자, 영문, 과장(tone-gate 소개 게이트).
 * 소개 게이트의 길이 비율과 문단 검사는 긴 소개용이라 뺀다 — 짧은 요약은 원문보다 짧은 게 정상이다.
 */
export function generatedSummaryIssues(input: {
  text: string;
  original: string;
  protectedTerms?: string[];
  fairNames?: string[];
}): string[] {
  const own = shortSummaryIssues(input.text);
  if (!input.text.trim()) return own;
  const gate = checkToneConversion({
    mode: "intro",
    original: input.original,
    display: input.text,
    protectedTerms: input.protectedTerms,
    fairNames: input.fairNames,
  });
  const faithful = gate.issues.filter((i) => /^원문에 없는|^행사 이름이|^"[^"]+"는 "|^드려요|^누가 바라는지/u.test(i));
  return [...new Set([...own, ...faithful])];
}

/** 요약 재료가 어디서 왔나. lib/brands/intro.ts BoothIntroSource와 같은 값. */
export type ShortSummaryInputSource = NonNullable<BoothShortSummary["inputSource"]>;

/**
 * 요약 재료 고르기. 부스 화면 소개 순서(lib/brands/intro.ts pickBoothIntro)와 같다:
 * 브랜드가 보낸 소개 > Roam이 다시 쓴 브랜드 소개 > 부스 저작 요약 > 주최 측 원문(시드가 합성한 소개는 빼고).
 * 재료가 없으면 null — 요약을 만들지 않고 태그 한 줄로 간다(이름만 주면 모델이 그럴듯한 말을 지어낸다).
 */
export function pickShortSummaryMaterial(input: {
  brandIntro?: { text: string; source: "brand_sent" | "roam" } | null;
  enrichmentSummary?: string | null;
  /** 주최 측 원문(longDescription, 없으면 description). */
  blurb?: string | null;
  /** blurb가 시드 합성 소개가 아닌가(lib/booth/blurb.ts hasRealBlurb). */
  blurbIsReal: boolean;
}): { text: string; source: ShortSummaryInputSource } | null {
  const intro = input.brandIntro?.text?.trim();
  if (intro) return { text: intro, source: input.brandIntro!.source === "brand_sent" ? "brand_sent" : "brand" };
  const summary = input.enrichmentSummary?.trim();
  if (summary) return { text: summary, source: "summary" };
  const blurb = input.blurb?.trim();
  if (blurb && input.blurbIsReal) return { text: blurb, source: "original" };
  return null;
}

/**
 * 태그 한 줄. 태그 이름을 쉼표로 잇는다(가운뎃점 금지 §5). 같은 이름은 한 번, 최대 TAG_LINE_MAX개.
 * 태그 이름 안의 가운뎃점("일상·감성")은 쉼표로 바꾼다.
 */
export function boothTagLine(names: (string | null | undefined)[]): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw?.replace(/\s*[·・‧∙]\s*/gu, ", ").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= TAG_LINE_MAX) break;
  }
  return out.length ? out.join(", ") : null;
}

/** 요약이 지금 보일 수 있나(숨기지 않았고, 글이 있고, 만들 때와 지금 검사 둘 다 통과). */
export function summaryIsShowable(row: Pick<BoothShortSummary, "text" | "hidden" | "issues"> | null | undefined): boolean {
  if (!row || row.hidden) return false;
  if (!row.text.trim()) return false;
  if (row.issues.length > 0) return false;
  return shortSummaryIssues(row.text).length === 0;
}

/**
 * API가 내보낼 한 줄. 요약이 보일 수 있으면 요약, 아니면 태그 한 줄(저장된 tag_line > 분류 이름), 둘 다 없으면 undefined.
 * 시설 부스는 부르지 않는다(호출부가 거른다).
 */
export function resolveShortLine(
  row: Pick<BoothShortSummary, "text" | "hidden" | "issues" | "tagLine"> | null | undefined,
  fallback: { categoryName?: string | null },
): BoothShortLine | undefined {
  if (row && summaryIsShowable(row)) return { text: row.text.trim(), kind: "summary" };
  const tags = row?.tagLine?.trim() || boothTagLine([fallback.categoryName]);
  return tags ? { text: tags, kind: "tags" } : undefined;
}

/**
 * 스크립트가 부스 하나에 할 일(scripts/booth-short-summary.ts). 순수.
 *  - keep     사람이 고쳤거나 숨긴 줄. 요약 글은 건드리지 않는다(태그 한 줄만 바뀌면 tagline)
 *  - tagline  요약은 그대로, 태그 한 줄만 새로 쓴다
 *  - write    모델로 요약을 새로 쓴다(줄이 없거나, 소개가 바뀌었거나, --force)
 *  - clear    재료(소개)가 없어졌다. 자동 요약을 비우고 태그 한 줄로 간다
 *  - same     할 일 없음
 */
export type ShortSummaryAction = "keep" | "tagline" | "write" | "clear" | "same";

export function planShortSummaryAction(input: {
  row: Pick<BoothShortSummary, "text" | "origin" | "hidden" | "tagLine" | "inputHash"> | null;
  /** 재료 지문. 재료가 없으면 null. */
  materialHash: string | null;
  tagLine: string | null;
  force?: boolean;
}): ShortSummaryAction {
  const { row, materialHash, tagLine } = input;
  const tagChanged = (row?.tagLine ?? null) !== tagLine;
  if (row && (row.origin === "edited" || row.hidden)) return tagChanged ? "tagline" : "keep";
  if (!materialHash) {
    if (row?.text.trim()) return "clear";
    return tagChanged ? "tagline" : "same";
  }
  if (!row || input.force || row.inputHash !== materialHash) return "write";
  return tagChanged ? "tagline" : "same";
}
