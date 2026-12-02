// 점검비버(#어드민) 보고 — 순수 계산. I/O 없음. 실행은 worker/beaver.ts.
//
// 어드민 홈 "오늘 처리할 것"(today-load.ts)과 오류 로그(issueGroups)를 그대로 받아,
// 지난번 확인 뒤 **늘어난 것만** 고른다. 숫자를 새로 세지 않는다 — 홈과 슬랙 숫자가 같아야 한다.
//
// 문장은 정해 둔 틀에 사실만 채운다(LLM 없음, 2026-12-02 Ted). 첫 줄 "무엇이 몇 건",
// 아래 한 줄씩 항목, 끝에 Ted가 할 일 하나. 인사말과 감탄 없음.
import { slackEscape } from "@/lib/articles/slack";
import type { IssueGroup } from "@/lib/admin/issue-grouping";
import type { QueueKey, TodayItem } from "@/lib/admin/today";

/**
 * 지난번에 본 것. 맥의 파일 하나에 둔다(docs/decisions/2026-12-02_슬랙-봇-다섯과-점검비버.md).
 * - counts: 큐 칸(박람회가 있으면 박람회마다)의 지난 건수. 늘었을 때만 알린다.
 * - issues: 오류 묶음(path::message)마다 마지막으로 본 발생 시각. 더 늦은 발생이 있으면 알린다.
 * - articleIds: 이미 슬랙에 올린 승인 대기 아티클 id.
 */
export interface BeaverState {
  version: 1;
  lastCheckedAt: string | null;
  counts: Record<string, number>;
  issues: Record<string, string>;
  articleIds: string[];
}

export const EMPTY_BEAVER_STATE: BeaverState = { version: 1, lastCheckedAt: null, counts: {}, issues: {}, articleIds: [] };

/** 파일에서 읽은 값을 믿기 전에 모양을 본다. 모양이 다르면 빈 상태(처음 도는 것과 같다). */
export function parseBeaverState(raw: unknown): BeaverState {
  const r = raw as Partial<BeaverState> | null;
  if (!r || r.version !== 1 || typeof r.counts !== "object" || typeof r.issues !== "object" || !Array.isArray(r.articleIds)) {
    return { ...EMPTY_BEAVER_STATE };
  }
  return {
    version: 1,
    lastCheckedAt: typeof r.lastCheckedAt === "string" ? r.lastCheckedAt : null,
    counts: { ...r.counts },
    issues: { ...r.issues },
    articleIds: r.articleIds.filter((x): x is string => typeof x === "string"),
  };
}

export interface Rise {
  unit: string;
  label: string;
  fairName?: string;
  count: number;
  /** 지난번보다 늘어난 수. */
  delta: number;
  href: string;
}

export interface NewIssue {
  component: string;
  path?: string;
  message: string;
  count: number;
  /** 지난번에도 있던 묶음에서 다시 났으면 true. */
  again: boolean;
}

export interface BeaverDiff {
  rises: Rise[];
  issues: NewIssue[];
  next: BeaverState;
}

/**
 * 늘어난 큐와 새 오류를 고른다.
 * - skip: 따로 알리는 칸. 오류(errors)는 아래 묶음 목록으로 자세히 보내니 늘 빼고,
 *   아티클은 BEAVER_ARTICLES=1이면 승인 버튼 메시지로 따로 보낸다.
 * - 읽지 못한 칸(unavailable)은 0으로 보지 않는다. 지난 숫자를 그대로 두고 아무것도 알리지 않는다.
 * - 줄어든 칸은 알리지 않고 숫자만 새로 적는다. 다시 늘면 그때 알린다.
 */
export function diffAdminToday(input: {
  items: TodayItem[];
  issues: IssueGroup[];
  state: BeaverState;
  now: string;
  skip?: QueueKey[];
}): BeaverDiff {
  const { state } = input;
  const skip = new Set<QueueKey>(["errors", ...(input.skip ?? [])]);
  const counts: Record<string, number> = {};
  const rises: Rise[] = [];

  for (const item of input.items) {
    if (skip.has(item.key)) continue;
    const prefix = `${item.key}`;
    if (item.count.state !== "ok") {
      // 못 읽었으면 지난 값을 지키고 넘어간다.
      for (const [k, v] of Object.entries(state.counts)) if (k === prefix || k.startsWith(`${prefix}:`)) counts[k] = v;
      continue;
    }
    const units = item.count.byFair
      ? item.count.byFair.map((f) => ({
          unit: `${prefix}:${f.exhibitionId}`,
          count: f.count,
          fairName: f.name,
          href: `${item.href}${item.href.includes("?") ? "&" : "?"}fair=${encodeURIComponent(f.slug)}`,
        }))
      : [{ unit: prefix, count: item.count.count, fairName: undefined, href: item.href }];
    for (const u of units) {
      counts[u.unit] = u.count;
      const before = state.counts[u.unit] ?? 0;
      if (u.count > before) rises.push({ unit: u.unit, label: item.label, fairName: u.fairName, count: u.count, delta: u.count - before, href: u.href });
    }
  }

  const issues: Record<string, string> = {};
  const fresh: NewIssue[] = [];
  for (const g of input.issues) {
    issues[g.key] = g.lastSeenAt;
    const seen = state.issues[g.key];
    if (!seen || g.lastSeenAt > seen) {
      fresh.push({ component: g.component, path: g.path, message: g.message, count: g.count, again: !!seen });
    }
  }

  return {
    rises,
    issues: fresh,
    next: { version: 1, lastCheckedAt: input.now, counts, issues, articleIds: state.articleIds },
  };
}

/** 한 칸에 보이는 줄 수. 넘으면 "외 N건"으로 접는다(처음 도는 날 30일 치 오류가 한꺼번에 와도 읽히게). */
export const BEAVER_MAX_LINES = 15;

function capped(lines: string[]): string[] {
  if (lines.length <= BEAVER_MAX_LINES) return lines;
  return [...lines.slice(0, BEAVER_MAX_LINES), `- 외 ${lines.length - BEAVER_MAX_LINES}건`];
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** 슬랙 mrkdwn 한 통. 늘어난 것도 새 오류도 없으면 null(보내지 않는다). */
export function formatBeaverReport(diff: Pick<BeaverDiff, "rises" | "issues">, appUrl: string): string | null {
  const { rises, issues } = diff;
  if (!rises.length && !issues.length) return null;
  const app = appUrl.replace(/\/+$/, "");
  const head: string[] = [];
  if (rises.length) head.push(`할 일 ${rises.length}건 늘었어요`);
  if (issues.length) head.push(`새 오류 ${issues.length}건`);
  const lines = [`*어드민 ${head.join(", ")}*`];

  lines.push(
    ...capped(
      rises.map((r) => {
        const where = r.fairName ? `, ${slackEscape(r.fairName)}` : "";
        return `- <${app}${r.href}|${slackEscape(r.label)}>${where}: ${r.count}건(${r.delta}건 늘어남)`;
      }),
    ),
  );
  lines.push(
    ...capped(
      issues.map((i) => {
        const where = i.path ? slackEscape(oneLine(i.path, 60)) : "경로 없음";
        return `- 오류 [${i.component}] ${where}: ${slackEscape(oneLine(i.message, 80))} (30일 ${i.count}건${i.again ? ", 다시 났어요" : ""})`;
      }),
    ),
  );

  lines.push(
    rises.length
      ? `할 일: <${app}/admin|어드민 홈>에서 늘어난 줄부터 처리해 주세요.`
      : `할 일: <${app}/admin/errors|오류 로그>에서 새 오류부터 봐 주세요.`,
  );
  return lines.join("\n");
}

/** 아티클: 아직 올리지 않은 승인 대기 초안이 있나. 지금 draft인 id만 남긴다(결정된 것은 목록에서 빠진다). */
export function articlesToSend(draftIds: string[], state: BeaverState): { send: boolean; articleIds: string[] } {
  const sent = new Set(state.articleIds);
  return { send: draftIds.some((id) => !sent.has(id)), articleIds: draftIds };
}
