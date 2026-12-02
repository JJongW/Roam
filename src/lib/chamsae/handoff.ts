// 인계 현황판(Roam-design docs/product/handoff.md)에서 바뀐 표 줄만 고른다. 순수.
//
// 표마다 머리 줄(칸 이름)과 줄의 첫 칸(섹션 이름)으로 짝을 맞춘다. 같은 섹션 줄이 바뀌었으면 바뀐 칸만,
// 처음 보는 섹션이면 "새 줄"로 낸다. 칸 글은 길어서(PR 번호와 설명) 앞부분만 싣는다.

export const HANDOFF_CELL_MAX = 70;

interface Table {
  header: string[];
  rows: Map<string, string[]>;
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

const isSeparator = (line: string) => /^\|?\s*:?-{2,}/.test(line.trim()) && /^[\s|:-]+$/.test(line.trim());

export function parseTables(markdown: string): Table[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const tables: Table[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!isSeparator(lines[i]) || !lines[i - 1].trim().startsWith("|")) continue;
    const t: Table = { header: cells(lines[i - 1]), rows: new Map() };
    let j = i + 1;
    for (; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const c = cells(lines[j]);
      if (c[0]) t.rows.set(c[0], c);
    }
    tables.push(t);
    i = j;
  }
  return tables;
}

function short(s: string): string {
  const t = s
    .replace(/`/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s*·\s*/g, ", ")
    .trim();
  return t.length > HANDOFF_CELL_MAX ? `${t.slice(0, HANDOFF_CELL_MAX - 1).trimEnd()}…` : t;
}

/** 칸 이름. "웹 (상태, PR)"처럼 괄호 설명은 뗀다. */
const colName = (h: string | undefined, i: number) => (h ? h.replace(/\s*\([^)]*\)\s*/g, " ").trim() : `${i + 1}번째 칸`);

/**
 * 바뀐 줄을 한 줄씩. 예:
 *   "UI 26 다녀온 표시: 웹 완료, #255"
 *   "UI 27 지도 줌: 새 줄"
 * 지워진 줄은 내지 않는다(현황판에서 줄이 빠지는 건 정리일 때가 많다).
 */
export function changedHandoffRows(before: string | null, after: string): string[] {
  const old = parseTables(before ?? "");
  const out: string[] = [];
  for (const t of parseTables(after)) {
    const sig = t.header.join("|");
    const prev = old.find((o) => o.header.join("|") === sig);
    for (const [key, row] of t.rows) {
      const was = prev?.rows.get(key);
      if (!was) {
        if (before !== null) out.push(`${short(key)}: 새 줄`);
        continue;
      }
      const changed = row
        .map((c, i) => ({ c, i }))
        .filter(({ c, i }) => i > 0 && c !== (was[i] ?? ""))
        .map(({ c, i }) => `${colName(t.header[i], i)} ${short(c) || "(비움)"}`);
      if (changed.length) out.push(`${short(key)}: ${changed.join("; ")}`);
    }
  }
  return out;
}
