// 관리자 > 개발 진행(2026-12-08 PRD 인터뷰 15, 시안 B). 순수 — GitHub 읽기는 dev-progress-github.ts, 모으기는 dev-progress-load.ts.
//
// 원천:
// - PRD 항목 목록: Roam-design master의 Plan 파일 "PRD 항목별 진행" 표(PLAN_PATH). 줄 하나 = 항목 하나.
// - 항목과 PR 잇기: PR 본문 첫 줄 `PRD: 인터뷰 N 항목`(개발 에이전트가 적음) + Plan 표 PR 칸(#290, iOS #258).
// - 미룸: Ted가 누른 것만(dev_item_deferral, 0093). PR 본문 "만들지 않은 것"으로 자동 미룸하지 않는다(인터뷰 15 버린 안).
// - 검증 반복: PR 리뷰 수(검증 에이전트가 리뷰로 남김, 12-08 허락).
// 화면은 읽기만 한다. 숫자는 실제 기록만, 못 읽은 칸은 이유를 적고 비운다.
import { createHash } from "node:crypto";
import type { DocRepo } from "@/lib/admin/decisions";

export const PLAN_PATH = "docs/product/2026-12-07_admin-개편-Plan.md";
export const PLAN_HEADING = "PRD 항목별 진행";
/** 오래 열린 PR 기준(인터뷰 15 상식, 헤더). */
export const LONG_OPEN_DAYS = 7;
/** 개발 그래프의 날 수. */
export const GRAPH_DAYS = 30;
/** 안 이어진 PR과 Ted 할 일을 훑는 최근 머지 구간. */
export const RECENT_MERGED_DAYS = 7;

export interface PrRef {
  repo: DocRepo;
  number: number;
}

export interface PlanItem {
  /** 미룸 열쇠. 항목 글에서 만든다(글이 바뀌면 미룸이 풀린다). */
  key: string;
  basis: string;
  interviews: number[];
  label: string;
  planStatus: string;
  planPrs: PrRef[];
  remaining: string;
}

export interface GhPr {
  repo: DocRepo;
  number: number;
  title: string;
  url: string;
  state: "open" | "merged" | "closed";
  createdAt: string;
  mergedAt: string | null;
  body: string;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function itemKey(label: string): string {
  return createHash("sha1").update(norm(label)).digest("hex").slice(0, 16);
}

/** "인터뷰 4, 8, 14" → [4, 8, 14]. "인터뷰 12, #285"의 #285는 PR이라 뺀다. */
export function interviewsOf(text: string): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(/인터뷰\s*((?:\d+\s*,?\s*)+)/g)) for (const n of m[1].match(/\d+/g) ?? []) out.add(Number(n));
  return [...out];
}

/** "#290, iOS #258(dev)" → Roam #290, Roam-ios #258. 레포 이름이 없으면 Roam. */
export function parsePrRefs(text: string): PrRef[] {
  const out: PrRef[] = [];
  for (const m of text.matchAll(/(?:\b(Roam-ios|iOS|ios|Roam-design|design|Roam)\s*)?#(\d+)/g)) {
    const name = (m[1] ?? "roam").toLowerCase();
    const repo: DocRepo = name.includes("ios") ? "ios" : name.includes("design") ? "design" : "roam";
    const number = Number(m[2]);
    if (!out.some((r) => r.repo === repo && r.number === number)) out.push({ repo, number });
  }
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

/** Plan 파일의 "PRD 항목별 진행" 표 → 항목. 표나 제목이 없으면 null(빈 목록과 구분한다). */
export function parsePlanItems(md: string): PlanItem[] | null {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const h = lines.findIndex((l) => /^#{2,3}\s/.test(l) && l.includes(PLAN_HEADING));
  if (h < 0) return null;
  let i = h + 1;
  while (i < lines.length && !lines[i].trim().startsWith("|")) {
    if (/^#{1,3}\s/.test(lines[i])) return null;
    i++;
  }
  if (i >= lines.length) return null;
  const head = cells(lines[i]);
  // "PRD 근거"에도 "PR"이 들어 있어서 같은 이름을 먼저 찾는다.
  const col = (name: string) => {
    const exact = head.findIndex((c) => c === name);
    return exact >= 0 ? exact : head.findIndex((c) => c.includes(name));
  };
  const ci = { basis: col("PRD 근거"), label: col("항목"), status: col("상태"), pr: col("PR"), remaining: col("남은") };
  if (ci.label < 0) return null;
  const items: PlanItem[] = [];
  for (i = i + 1; i < lines.length && lines[i].trim().startsWith("|"); i++) {
    const c = cells(lines[i]);
    if (c.every((x) => /^:?-+:?$/.test(x) || x === "")) continue;
    const get = (k: number) => (k >= 0 ? (c[k] ?? "") : "");
    const label = get(ci.label);
    if (!label) continue;
    const basis = get(ci.basis);
    items.push({
      key: itemKey(label),
      basis,
      interviews: interviewsOf(basis),
      label,
      planStatus: get(ci.status),
      planPrs: parsePrRefs(get(ci.pr)),
      remaining: get(ci.remaining),
    });
  }
  return items;
}

/** PR 첫 줄의 조각 하나: 인터뷰 번호 하나와 항목 이름들(쉼표로 나눔). */
export interface PrdChunk {
  interview: number;
  parts: string[];
}

/**
 * PR 본문 첫 줄 `PRD: 인터뷰 10 회차 기록에 검사 결과 남기기 / 인터뷰 15 인스타 선 그래프` → 조각마다 인터뷰 하나와 항목.
 * 형식은 헤더가 정했다(12-08): "/"로 나눈 조각마다 "인터뷰 N 항목". 한 조각에 인터뷰 번호 여럿(`인터뷰 14 …, 15 …`)은 받지 않는다.
 * 첫 줄이 PRD가 아니면 null. 인터뷰 번호가 없는 조각은 버린다.
 */
export function parsePrdLine(body: string | null | undefined): PrdChunk[] | null {
  const first = (body ?? "").replace(/\r\n/g, "\n").split("\n").find((l) => l.trim()) ?? "";
  const m = /^\s*PRD\s*:\s*(.+)$/.exec(first);
  if (!m) return null;
  return m[1].split("/").flatMap((chunk) => {
    const c = /^\s*인터뷰\s*(\d+)\s+(.+)$/.exec(chunk);
    if (!c) return [];
    const parts = c[2]
      .replace(/항목/g, " ")
      .split(/[,，]/)
      .map((p) => p.trim())
      .filter(Boolean);
    return parts.length ? [{ interview: Number(c[1]), parts }] : [];
  });
}

/** 조각이 항목에 이어지려면 맞아야 하는 낱말 수(두 글자 이상). 낱말 하나("화면")로는 잇지 않는다. */
export const MIN_WORD_MATCH = 2;

/**
 * PR 첫 줄이 이 항목을 가리키나. 조각의 인터뷰 번호가 항목 근거에 있고, 항목 이름 하나의 낱말 가운데
 * 두 글자 이상인 것이 MIN_WORD_MATCH개 넘게, 그리고 절반 넘게 항목 글에 들어 있으면 맞다.
 * 예: "인스타 선 그래프" → "날짜별 지표는 선 그래프(지표, 인스타 성과, 개발 진행)"에 "인스타", "그래프"가 있다.
 */
export function prdLineMatches(chunks: PrdChunk[], item: Pick<PlanItem, "interviews" | "label">): boolean {
  const target = norm(item.label);
  return chunks.some(
    (c) =>
      item.interviews.includes(c.interview) &&
      c.parts.some((part) => {
        const words = part.split(/\s+/).map(norm).filter(Boolean);
        const hits = words.filter((w) => target.includes(w));
        return hits.filter((w) => w.length >= 2).length >= MIN_WORD_MATCH && hits.length * 2 > words.length;
      }),
  );
}

/** PR 본문의 "Ted 할 일" 칸(## Ted가 할 일, ## Ted 할 일). 체크한 줄([x])은 뺀다. */
export function parseTedTodos(body: string | null | undefined): string[] {
  const lines = (body ?? "").replace(/\r\n/g, "\n").split("\n");
  const h = lines.findIndex((l) => /^#{2,4}\s*Ted\s*(가|의)?\s*할\s*일/.test(l.trim()));
  if (h < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(h + 1)) {
    if (/^#{1,4}\s/.test(l.trim())) break;
    const m = /^\s*(?:[-*]|\d+\.)\s+(\[[ xX]\]\s*)?(.+)$/.exec(l);
    if (!m) continue;
    if (m[1] && /x/i.test(m[1])) continue;
    out.push(m[2].trim().slice(0, 200));
  }
  return out;
}

export interface ReviewInfo {
  count: number;
  /** 가장 최근 리뷰 본문 첫 줄. */
  lastReason: string | null;
}

/** unread: Plan 표에 PR이 적혀 있는데 GitHub에서 그 PR을 못 읽음. */
export type ItemState = "none" | "deferred" | "unread" | "open" | "merged";

export interface ItemRow {
  item: PlanItem;
  state: ItemState;
  prs: GhPr[];
  /** Plan 표에 적혔는데 GitHub에서 못 찾은 PR. */
  missingRefs: PrRef[];
  /** 이어진 PR마다 검증 리뷰(못 읽었으면 없음). */
  reviews: { pr: PrRef; info: ReviewInfo }[];
  tedTodos: string[];
  /** 모든 PR이 머지됐을 때 마지막 머지 시각. */
  doneAt: string | null;
  deferral: { by: string | null; at: string } | null;
}

export const prKeyOf = (p: PrRef) => `${p.repo}#${p.number}`;

/** 항목마다 PR을 잇고 상태를 매긴다. 순서: PR 없음(빨강) → 미룸(회색) → 열림 → 머지. */
export function buildItemRows(input: {
  items: PlanItem[];
  prs: GhPr[];
  deferrals: Map<string, { by: string | null; at: string }>;
  reviews: Map<string, ReviewInfo>;
}): ItemRow[] {
  const byKey = new Map(input.prs.map((p) => [prKeyOf(p), p]));
  const lines = input.prs.map((p) => ({ pr: p, line: parsePrdLine(p.body) }));
  const rows = input.items.map((item): ItemRow => {
    const linked = new Map<string, GhPr>();
    const missingRefs: PrRef[] = [];
    for (const ref of item.planPrs) {
      const pr = byKey.get(prKeyOf(ref));
      if (pr) linked.set(prKeyOf(pr), pr);
      else missingRefs.push(ref);
    }
    for (const { pr, line } of lines) if (line && prdLineMatches(line, item)) linked.set(prKeyOf(pr), pr);
    const prs = [...linked.values()].filter((p) => p.state !== "closed");
    const open = prs.some((p) => p.state === "open");
    const merged = prs.filter((p) => p.state === "merged");
    const deferral = input.deferrals.get(item.key) ?? null;
    const state: ItemState =
      prs.length === 0 ? (missingRefs.length ? "unread" : deferral ? "deferred" : "none") : open ? "open" : "merged";
    const doneAt = !open && merged.length ? merged.map((p) => p.mergedAt!).sort().at(-1)! : null;
    return {
      item,
      state,
      prs,
      missingRefs,
      reviews: prs.flatMap((p) => {
        const info = input.reviews.get(prKeyOf(p));
        return info ? [{ pr: { repo: p.repo, number: p.number }, info }] : [];
      }),
      tedTodos: prs.flatMap((p) => parseTedTodos(p.body)),
      doneAt,
      deferral,
    };
  });
  const rank: Record<ItemState, number> = { none: 0, deferred: 1, unread: 2, open: 3, merged: 4 };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank[a.r.state] - rank[b.r.state] || a.i - b.i).map((x) => x.r);
}

/** 이어진 PR이 없는 최근 머지(PRD 밖 PR). Plan 표나 첫 줄로 어느 항목에도 안 걸린 것. */
export function unlinkedMerged(prs: GhPr[], rows: ItemRow[], sinceIso: string): GhPr[] {
  const linked = new Set(rows.flatMap((r) => r.prs.map(prKeyOf)));
  return prs
    .filter((p) => p.state === "merged" && p.mergedAt && p.mergedAt >= sinceIso && !linked.has(prKeyOf(p)))
    .sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!));
}

export function longOpen(prs: GhPr[], nowMs: number, days = LONG_OPEN_DAYS): (GhPr & { days: number })[] {
  return prs
    .filter((p) => p.state === "open")
    .map((p) => ({ ...p, days: Math.floor((nowMs - Date.parse(p.createdAt)) / 86_400_000) }))
    .filter((p) => p.days >= days)
    .sort((a, b) => b.days - a.days);
}

/** KST 날짜(YYYY-MM-DD). */
export const kstDate = (iso: string | number) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

/** 오늘(KST)까지 days일의 날짜 목록. */
export function lastDays(nowMs: number, days = GRAPH_DAYS): string[] {
  const today = Date.parse(`${kstDate(nowMs)}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

export interface SeriesPoint {
  date: string;
  value: number;
}

/** 날짜별 머지 수(세 레포 합). */
export function mergesByDay(prs: GhPr[], dates: string[]): SeriesPoint[] {
  const count = new Map(dates.map((d) => [d, 0]));
  for (const p of prs) {
    if (p.state !== "merged" || !p.mergedAt) continue;
    const d = kstDate(p.mergedAt);
    if (count.has(d)) count.set(d, count.get(d)! + 1);
  }
  return dates.map((d) => ({ date: d, value: count.get(d)! }));
}

/** PRD 항목 끝남 누적. 첫 날 값은 그 전에 끝난 항목까지 센다. */
export function doneCumulative(rows: ItemRow[], dates: string[]): SeriesPoint[] {
  const done = rows.filter((r) => r.doneAt).map((r) => kstDate(r.doneAt!));
  return dates.map((d) => ({ date: d, value: done.filter((x) => x <= d).length }));
}

// --- 실행본 뒤처짐 -----------------------------------------------------------

export interface CompareResult {
  status: string;
  /** 실행본 커밋 뒤로 main에 들어온 커밋 수. */
  aheadBy: number;
  commits: { sha: string; message: string }[];
  files: { filename: string }[];
}

/** compare 결과의 파일 목록 상한(GitHub 문서: 300). 꽉 차면 worker/를 놓쳤을 수 있다. */
export const COMPARE_FILE_LIMIT = 300;

export type WorkerLag =
  | { state: "current"; commit: string }
  | { state: "behind-docs"; commit: string; aheadBy: number }
  | { state: "behind-worker"; commit: string; aheadBy: number; prs: number[] }
  | { state: "unknown"; commit: string | null; reason: string };

/** "Merge pull request #292 from ..." → 292. */
export const mergePrNumber = (message: string) => {
  const m = /^Merge pull request #(\d+)/.exec(message);
  return m ? Number(m[1]) : null;
};

/**
 * 실행본 커밋과 Roam main 비교 → 뒤처짐. worker/가 바뀐 머지가 있을 때만 behind-worker(노란 줄).
 * workerPrs: 그 구간 머지 PR 가운데 worker/를 고친 번호(파일 목록을 읽은 것만). 못 읽으면 빈 배열.
 */
export function workerLagOf(commit: string, cmp: CompareResult, workerPrs: number[]): WorkerLag {
  if (cmp.aheadBy === 0 || cmp.status === "identical" || cmp.status === "behind") return { state: "current", commit };
  const touched = cmp.files.some((f) => f.filename.startsWith("worker/"));
  if (touched || workerPrs.length > 0) return { state: "behind-worker", commit, aheadBy: cmp.aheadBy, prs: workerPrs };
  if (cmp.files.length >= COMPARE_FILE_LIMIT)
    return { state: "unknown", commit, reason: `바뀐 파일이 ${COMPARE_FILE_LIMIT}개를 넘어 worker/가 바뀌었는지 다 못 봤어요` };
  return { state: "behind-docs", commit, aheadBy: cmp.aheadBy };
}
