// 관리자 > 개발 진행 > 개발 흐름과 로드맵(2026-12-09 PRD 인터뷰 18, Ted "개발 워크플로우부터 개발 로드맵을 아예 올려"). 순수.
//
// 원천: Roam-design master의 docs/product/roadmap.md(ROADMAP_PATH). 헤더가 고치고 여기서는 읽기만 한다.
// 형식은 헤더가 정했다: "## 개발 흐름" 표(순서, 단계, 누가, 하는 일, 끝 기준, 사람 문)와 "## 로드맵" 표(시기, 영역, 항목, 상태, PR, 근거).
// 칸은 제목 이름으로 찾아서 칸 순서가 바뀌거나 칸이 더 붙어도 읽는다. 모르는 값은 줄을 버리지 않고 글 그대로 두고 경고에 적는다.
import type { GhPr } from "@/lib/admin/dev-progress";
import { parsePrRefs, type PrRef } from "@/lib/admin/pr-refs";

export const ROADMAP_PATH = "docs/product/roadmap.md";
export const FLOW_HEADING = "개발 흐름";
export const ROADMAP_HEADING = "로드맵";

export const PERIODS = ["지금", "다음", "나중", "끝남"] as const;
export const AREAS = ["admin", "iOS", "웹", "서버", "콘텐츠", "운영"] as const;
export const STATUSES = ["끝남", "개발 중", "검증 중", "Ted 적용 대기", "결정 대기", "안 함"] as const;
/** Ted가 할 일인 상태. 화면 위에서 거르기 버튼이 된다. */
export const TED_STATUSES = ["Ted 적용 대기", "결정 대기"] as const;

export type Period = (typeof PERIODS)[number];
export type Area = (typeof AREAS)[number];
export type Status = (typeof STATUSES)[number];

export interface FlowStep {
  order: string;
  step: string;
  who: string;
  does: string;
  doneWhen: string;
  /** 사람이 열어야 넘어가는 문. "없음"이나 빈 칸이면 null. */
  humanGate: string | null;
}

export interface RoadmapRow {
  /** 파일 안 줄 순서(0부터). 화면 열쇠. */
  index: number;
  /** 글 그대로. 모르는 값이어도 둔다. */
  period: string;
  area: string;
  item: string;
  status: string;
  prText: string;
  prs: PrRef[];
  basis: string;
  /** 정한 값 목록에 있으면 그 값, 아니면 null. */
  periodKnown: Period | null;
  areaKnown: Area | null;
  statusKnown: Status | null;
}

export interface Roadmap {
  /** `_갱신: YYYY-MM-DD_`의 날짜. */
  updated: string | null;
  /** 표를 못 찾으면 null(빈 표와 구분). */
  flow: FlowStep[] | null;
  rows: RoadmapRow[] | null;
  warnings: string[];
}

/** 표 한 줄 → 칸. `\|`는 칸 나눔이 아니라 글 안의 `|`다. */
export function splitRow(line: string): string[] {
  const t = line.trim().replace(/^\|/, "");
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  // 끝 `|` 뒤 빈 칸은 칸이 아니다.
  if (cur.trim() !== "" || !t.trimEnd().endsWith("|")) out.push(cur.trim());
  return out;
}

const isDivider = (c: string[]) => c.length > 0 && c.every((x) => /^:?-+:?$/.test(x) || x === "");

/** "## 제목" 아래 첫 표(제목 줄, 몸통 줄들). 다음 제목이 먼저 나오거나 제목이 없으면 null. */
function tableUnder(lines: string[], heading: string): { head: string[]; body: string[][] } | null {
  const h = lines.findIndex((l) => {
    const m = /^#{2,3}\s+(.+?)\s*$/.exec(l);
    return !!m && m[1].replace(/\(.*\)$/, "").trim() === heading;
  });
  if (h < 0) return null;
  let i = h + 1;
  while (i < lines.length && !lines[i].trim().startsWith("|")) {
    if (/^#{1,3}\s/.test(lines[i])) return null;
    i++;
  }
  if (i >= lines.length) return null;
  const head = splitRow(lines[i]);
  const body: string[][] = [];
  for (i = i + 1; i < lines.length && lines[i].trim().startsWith("|"); i++) {
    const c = splitRow(lines[i]);
    if (!isDivider(c)) body.push(c);
  }
  return { head, body };
}

const colOf = (head: string[], name: string) => head.findIndex((c) => c === name);
const known = <T extends string>(list: readonly T[], v: string): T | null => (list as readonly string[]).includes(v) ? (v as T) : null;

export function parseRoadmap(md: string): Roadmap {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const warnings: string[] = [];
  const updated = /_갱신:\s*(\d{4}-\d{2}-\d{2})/.exec(md)?.[1] ?? null;

  // --- 개발 흐름 ---
  let flow: FlowStep[] | null = null;
  const ft = tableUnder(lines, FLOW_HEADING);
  if (!ft) warnings.push(`"${FLOW_HEADING}" 표를 찾지 못했어요`);
  else {
    const ci = {
      order: colOf(ft.head, "순서"),
      step: colOf(ft.head, "단계"),
      who: colOf(ft.head, "누가"),
      does: colOf(ft.head, "하는 일"),
      doneWhen: colOf(ft.head, "끝 기준"),
      gate: colOf(ft.head, "사람 문"),
    };
    for (const [k, name] of [["step", "단계"], ["who", "누가"], ["does", "하는 일"], ["doneWhen", "끝 기준"], ["gate", "사람 문"]] as const)
      if (ci[k] < 0) warnings.push(`"${FLOW_HEADING}" 표에 "${name}" 칸이 없어요`);
    flow = [];
    for (const c of ft.body) {
      const get = (k: number) => (k >= 0 ? (c[k] ?? "") : "");
      const step = get(ci.step);
      if (!step) continue;
      const gate = get(ci.gate);
      flow.push({
        order: get(ci.order) || String(flow.length + 1),
        step,
        who: get(ci.who),
        does: get(ci.does),
        doneWhen: get(ci.doneWhen),
        humanGate: gate && gate !== "없음" && gate !== "-" ? gate : null,
      });
    }
  }

  // --- 로드맵 ---
  let rows: RoadmapRow[] | null = null;
  const rt = tableUnder(lines, ROADMAP_HEADING);
  if (!rt) warnings.push(`"${ROADMAP_HEADING}" 표를 찾지 못했어요`);
  else {
    const ci = {
      period: colOf(rt.head, "시기"),
      area: colOf(rt.head, "영역"),
      item: colOf(rt.head, "항목"),
      status: colOf(rt.head, "상태"),
      pr: colOf(rt.head, "PR"),
      basis: colOf(rt.head, "근거"),
    };
    for (const [k, name] of [["period", "시기"], ["area", "영역"], ["item", "항목"], ["status", "상태"], ["pr", "PR"], ["basis", "근거"]] as const)
      if (ci[k] < 0) warnings.push(`"${ROADMAP_HEADING}" 표에 "${name}" 칸이 없어요`);
    rows = [];
    if (ci.item >= 0) {
      for (const c of rt.body) {
        const get = (k: number) => (k >= 0 ? (c[k] ?? "") : "");
        const item = get(ci.item);
        if (!item) continue;
        const period = get(ci.period);
        const area = get(ci.area);
        const status = get(ci.status);
        const prText = get(ci.pr);
        const row: RoadmapRow = {
          index: rows.length,
          period,
          area,
          item,
          status,
          prText,
          prs: parsePrRefs(prText),
          basis: get(ci.basis),
          periodKnown: known(PERIODS, period),
          areaKnown: known(AREAS, area),
          statusKnown: known(STATUSES, status),
        };
        const at = `"${item}"`;
        if (!row.periodKnown) warnings.push(`${at}의 시기 "${period}"는 정한 값(${PERIODS.join(", ")})이 아니에요`);
        if (!row.areaKnown) warnings.push(`${at}의 영역 "${area}"는 정한 값(${AREAS.join(", ")})이 아니에요`);
        if (!row.statusKnown) warnings.push(`${at}의 상태 "${status}"는 정한 값(${STATUSES.join(", ")})이 아니에요`);
        const bad = prText
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter((s) => s && s !== "-" && parsePrRefs(s).length === 0);
        if (bad.length) warnings.push(`${at}의 PR 칸에서 읽지 못한 것: ${bad.join(", ")}`);
        rows.push(row);
      }
    }
  }

  return { updated, flow, rows, warnings };
}

/** 줄이 들어가는 묶음. 시기를 모르면 "지금"과 섞지 않고 따로(null) 둔다. */
export const groupOf = (r: RoadmapRow): Period | null => r.periodKnown;

export type PrLinkState = GhPr["state"] | "unread";

export interface RoadmapPrLink {
  ref: PrRef;
  url: string;
  title: string | null;
  state: PrLinkState;
}

/** 표에 "개발 중"인데 적힌 PR이 하나 이상이고 모두 머지됐으면 표를 고칠 때라는 힌트. 상태를 덮어쓰지는 않는다. */
export function staleStatusHint(status: string, links: Pick<RoadmapPrLink, "state">[]): string | null {
  if (status !== "개발 중" || links.length === 0) return null;
  return links.every((l) => l.state === "merged") ? "PR은 머지됨, 표 갱신 필요" : null;
}

/** 상태별 수. 정한 상태만 센다. */
export function statusCounts(rows: RoadmapRow[]): Record<Status, number> {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const r of rows) if (r.statusKnown) out[r.statusKnown]++;
  return out;
}
