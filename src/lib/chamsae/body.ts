// 소식참새가 PR 제목과 본문에서 한두 줄을 가져오는 정리기. 순수 — LLM 없이 본문에 있는 말만 쓴다.
//
// 걷어내는 것: 코드 블록, 경로 나열, 체크리스트, "Generated with"와 Co-Authored-By 줄, @멘션, 이미지, 주소, HTML 주석.
// 남기는 것: 요약 첫 문단(제목이 "요약", "무엇", "Summary"인 칸이 있으면 그 칸, 없으면 본문 첫 문단)에서 문장 한두 개.
// 설계: docs/decisions/2026-12-02_소식참새-하루-소식.md

/** 한 줄 요약의 최대 길이(글자). 넘으면 자르고 "…"를 붙인다. */
export const SUMMARY_MAX = 140;

/** "feat(slack): 달력토끼 1차" → "달력토끼 1차". 관례 접두어만 뗀다. */
export function cleanTitle(title: string): string {
  return tidy(title.replace(/^\s*[a-z]+(\([^)]*\))?!?:\s*/i, ""));
}

/** 경로처럼 생긴 말(`src/lib/a.ts`, `docs/x/`, `package.json`). */
const PATH_LIKE = /^[\w.@~-]*(\/[\w.@~\-[\]가-힣]*)+$|^[\w.-]+\.(ts|tsx|js|mjs|json|md|swift|sql|plist|sh|css|yml|yaml)$/;

/** 줄 안의 꾸밈을 걷는다: 인라인 코드(경로면 통째로), 링크, 굵게, 멘션, 주소. */
function inline(line: string): string {
  return tidy(
    line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, (_, code: string) => (PATH_LIKE.test(code.trim()) ? "" : code))
      .replace(/https?:\/\/\S+/g, "")
      .replace(/(^|[^\w.])@[A-Za-z0-9][\w-]*/g, "$1")
      .replace(/\*\*|__/g, "")
      // 브랜드 규칙 §5: 가운뎃점을 쓰지 않는다. 소식은 Roam이 쓰는 문장이라 쉼표로 바꾼다.
      .replace(/\s*·\s*/g, ", "),
  );
}

/** 빈 괄호, 겹친 쉼표와 빈칸을 정리한다. 경로를 걷고 남은 "(, )" 같은 자국도 지운다. */
function tidy(s: string): string {
  let out = s;
  for (let i = 0; i < 3; i++) {
    out = out
      .replace(/\(\s*[,\s]*\)/g, "")
      .replace(/\(\s*,\s*/g, "(")
      .replace(/,\s*\)/g, ")")
      .replace(/(,\s*){2,}/g, ", ")
      .replace(/\s+([,.)])/g, "$1")
      .replace(/\s{2,}/g, " ");
  }
  return out.replace(/^[\s,:-]+|[\s,:]+$/g, "").trim();
}

/** 문단으로 쓰지 않을 줄: 체크리스트, 자동 서명, 이슈 닫기, 표, 인용, 경로만 있는 줄. */
function isNoise(line: string): boolean {
  const t = line.trim();
  if (/^[-*+]\s*\[[ xX]\]/.test(t)) return true;
  if (/generated with|co-authored-by/i.test(t)) return true;
  if (/^(closes|fixes|resolves|refs?)\s+#\d+/i.test(t)) return true;
  if (t.startsWith("|") || t.startsWith(">")) return true;
  const bare = t.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/`/g, "").replace(/[,:]$/, "").trim();
  if (bare && bare.split(/[\s,]+/).every((w) => PATH_LIKE.test(w))) return true;
  return false;
}

/** 본문을 문단(빈 줄로 나뉜 덩어리) 목록으로. 제목 줄은 { heading } 으로 남긴다. */
function blocks(body: string): ({ heading: string } | { lines: string[] })[] {
  const text = body
    .replace(/\r\n/g, "\n")
    // 마크다운 이스케이프(\` \* \_)를 푼다. 그대로 두면 슬랙에 역슬래시가 보인다.
    .replace(/\\([`*_[\]#|])/g, "$1")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "")
    // 닫히지 않은 코드 블록은 끝까지 버린다.
    .replace(/^(```|~~~)[\s\S]*$/m, "");
  const out: ({ heading: string } | { lines: string[] })[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) out.push({ lines: cur });
    cur = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const h = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (h) {
      flush();
      out.push({ heading: h[1].trim() });
    } else if (!line.trim()) {
      flush();
    } else if (!isNoise(line)) {
      cur.push(line.trim());
    }
  }
  flush();
  return out;
}

const SUMMARY_HEADING = /요약|무엇|summary|what/i;

/** 문단에서 쓸 줄들. 목록이면 첫 항목 둘, 글이면 줄을 이어 붙인다. */
function paragraphText(lines: string[]): string {
  const isList = lines.every((l) => /^([-*+]|\d+[.)])\s+/.test(l));
  const picked = isList ? lines.slice(0, 2).map((l) => l.replace(/^([-*+]|\d+[.)])\s+/, "")) : lines;
  return picked.map(inline).filter(Boolean).join(isList ? ", " : " ");
}

/** 문장 한두 개, SUMMARY_MAX 안에서. 첫 문장부터 넘치면 글자로 자른다. */
export function clip(text: string, max = SUMMARY_MAX): string {
  // 문장 끝은 마침표 뒤에 빈칸이나 끝이 올 때만 본다("1.0.1"을 가르지 않게).
  const sentences = text.match(/.+?[.!?](?=\s|$)|.+$/g)?.map((s) => s.trim()) ?? [text];
  let out = "";
  for (const s of sentences.slice(0, 2)) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > max) break;
    out = next;
  }
  if (!out) out = text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  return out;
}

/**
 * PR 본문 → 한두 줄. 쓸 말이 없으면 null(제목만 보낸다).
 * "요약/무엇/Summary" 제목 칸이 있으면 그 칸의 첫 문단, 없으면 본문 첫 문단.
 */
export function prSummary(body: string | null | undefined, title = ""): string | null {
  if (!body?.trim()) return null;
  const bs = blocks(body);
  let start = 0;
  const hi = bs.findIndex((b) => "heading" in b && SUMMARY_HEADING.test(b.heading));
  if (hi >= 0) start = hi + 1;
  for (const b of bs.slice(start)) {
    if (!("lines" in b)) continue;
    const text = paragraphText(b.lines);
    if (!text) continue;
    const out = clip(text);
    // 제목을 그대로 되풀이하는 문단이면 붙이지 않는다.
    if (title && out.replace(/\W/g, "") === cleanTitle(title).replace(/\W/g, "")) return null;
    return out;
  }
  return null;
}

/** 결정 문서 → 제목(첫 `#` 줄)과 첫 문단 한 줄. */
export function decisionHead(markdown: string): { title: string | null; lead: string | null } {
  const bs = blocks(markdown);
  const h = bs.find((b) => "heading" in b) as { heading: string } | undefined;
  // 제목 끝의 "(2026-11-27)"은 뗀다. 날짜는 소식 줄이 따로 붙인다.
  const title = h ? inline(h.heading).replace(/\s*\(\d{4}-\d{2}-\d{2}\)$/, "") || null : null;
  const para = bs.find((b) => "lines" in b) as { lines: string[] } | undefined;
  const leadRaw = para ? para.lines.map(inline).join(" ") : "";
  // 이 레포 결정 문서는 첫 문단이 "_2026-12-02. …_"처럼 기울임이다. 표시를 걷는다.
  const lead = leadRaw
    .replace(/^_+|_+$/g, "")
    .replace(/^\d{4}-\d{2}-\d{2}/, "")
    .replace(/^[\s,.:]+/, "")
    .trim();
  return { title, lead: lead ? clip(lead, 90) : null };
}
