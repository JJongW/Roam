// 점검비버(#어드민) 감시 항목 — 순수 계산. I/O 없음. 실행은 worker/beaver.ts.
// 2026-12-22 Ted 결정(비버 1차, 기획서 05). 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md
//
// 감시 항목 하나 = #어드민 상태 메시지 하나(lib/slack/publish.ts upsert). 숫자나 내용이 바뀌면 그 메시지를 고치고, 바뀐 내용은 스레드에 한 줄.
// 0건이 되면 "해소됨"으로 고치고 닫는다(close). 다시 생기면 새 메시지다. [확인했어요] 버튼은 없다.
// 문장은 틀에 사실만 채운다(LLM 없음). 짧은 해요체, 라벨은 명사, 이모지와 꾸밈말 없음(2026-12-22 Ted 결정).
import { articleDecisionActions, articleUndoActions, slackEscape } from "@/lib/articles/slack";
import { shortFairName } from "@/lib/card-news/calendar";
import { kstStamp } from "@/lib/slack/ack";
import type { MentionEvent } from "@/lib/slack/mentions";
import { componentOf } from "@/lib/admin/issue-grouping";
import type { DraftArticle, FairRow, IssueRow, PendingEpisode } from "./reads";

export const BEAVER_KIND = "beaver-item";

/** 감시 항목. 순서가 곧 채널에 처음 올라오는 순서다(사람이 결정할 것 먼저). */
export const ITEM_KEYS = ["articles", "card-news", "brand-links", "drafts", "data-issues", "errors", "contacts", "aside-disk", "aside-stall"] as const;
export type ItemKey = (typeof ITEM_KEYS)[number];

export interface ItemPlan {
  key: ItemKey;
  /**
   * open: 상태 메시지를 만들거나 고친다. closed: 0건이라 닫는다.
   * skip: 이번에 읽지 못했거나 판단하지 않는 시간이다. 메시지를 건드리지 않는다(0으로 보지 않는다).
   */
  state: "open" | "closed" | "skip";
  count: number;
  /** open이면 상태 메시지 본문, closed면 해소 문구. */
  text: string;
  blocks?: unknown[];
  /** 지난번과 달라졌을 때 스레드에 남길 한 줄(이력). 첫 메시지면 null. */
  note: string | null;
  /** 스레드에 따로 보낼 글(되돌리기 버튼, 게시 임박 재알림). */
  extras: { text: string; blocks?: unknown[]; mention?: MentionEvent }[];
  /** 열려 있는 동안 하루 한 번 부를 사람(Aside 감시). 메시지 본문은 부르지 않고 스레드 한 줄로 부른다. */
  daily?: { event: MentionEvent; line: string };
}

// ─── 상태 파일 ──────────────────────────────────────────────────────────

export interface ItemMemo {
  count: number;
  /** 마지막으로 보낸 본문의 지문. 같으면 슬랙을 부르지 않는다. */
  hash: string;
  /** 하루 한 번 부르기를 마지막으로 한 KST 날. */
  mentionDay?: string | null;
}

export interface IssueGroupMemo {
  path: string | null;
  message: string;
  count: number;
  last: string;
}

/**
 * 지난번에 본 것. 맥 파일 하나(BEAVER_STATE_FILE). 메시지 ts는 여기 아니라 slack_message(0112)에 있다.
 * - items: 항목마다 지난 숫자와 본문 지문
 * - articles: 지난번 승인 대기 아티클(빠진 것의 결과를 스레드에 알린다)
 * - soon, late: 게시 임박, 시각 지남 재알림을 한 편(id@시각)에 한 번만
 * - issues: 오류 로그를 처음 한 번만 30일 치 읽고, 그 뒤로는 seenAt 뒤 새 줄만 읽어 묶음을 이어 간다
 * - data, notes, contacts: 무거운 계산을 다시 할지 가르는 지문과 그때 숫자
 */
export interface BeaverState {
  version: 2;
  lastCheckedAt: string | null;
  items: Partial<Record<ItemKey, ItemMemo>>;
  articles: { id: string; title: string }[];
  soon: string[];
  late: string[];
  issues: { seenAt: string | null; groups: Record<string, IssueGroupMemo> };
  data: Record<string, { fp: string; count: number; at: string }>;
  notes: number | null;
  contacts: { fp: string; day: string; count: number; at: string } | null;
}

/** 연락 대기를 다시 세는 최소 간격(분). 숫자만 보이는 항목이라 늦어도 된다. */
export const CONTACT_RECOUNT_MIN = 60;
/** 한 행사의 데이터 이슈를 다시 세는 최소 간격(분). 급한 처리 대기가 아니다. */
export const DATA_RECOUNT_MIN = 60;

export const EMPTY_BEAVER_STATE: BeaverState = {
  version: 2,
  lastCheckedAt: null,
  items: {},
  articles: [],
  soon: [],
  late: [],
  issues: { seenAt: null, groups: {} },
  data: {},
  notes: null,
  contacts: null,
};

const fresh = (): BeaverState => JSON.parse(JSON.stringify(EMPTY_BEAVER_STATE)) as BeaverState;

/** 파일에서 읽은 값. 1차 전(version 1) 파일이나 모양이 다르면 빈 상태(처음 도는 것과 같다). */
export function parseBeaverState(raw: unknown): BeaverState {
  const r = raw as Partial<BeaverState> | null;
  if (!r || r.version !== 2 || typeof r.items !== "object" || !r.issues || typeof r.issues.groups !== "object") return fresh();
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    version: 2,
    lastCheckedAt: typeof r.lastCheckedAt === "string" ? r.lastCheckedAt : null,
    items: { ...r.items },
    articles: Array.isArray(r.articles) ? r.articles.filter((a) => a && typeof a.id === "string") : [],
    soon: strings(r.soon),
    late: strings(r.late),
    issues: { seenAt: typeof r.issues.seenAt === "string" ? r.issues.seenAt : null, groups: { ...r.issues.groups } },
    data: typeof r.data === "object" && r.data ? { ...r.data } : {},
    notes: typeof r.notes === "number" ? r.notes : null,
    contacts: r.contacts && typeof r.contacts.fp === "string" && typeof r.contacts.at === "string" ? r.contacts : null,
  };
}

/** 본문 지문(같은지만 본다). */
export function textHash(text: string, blocks?: unknown[]): string {
  const s = `${text}\u0000${blocks ? JSON.stringify(blocks) : ""}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

// ─── 공통 ───────────────────────────────────────────────────────────────

const HOUR = 3_600_000;

/** "14:02". KST. */
export function hhmm(nowMs: number): string {
  return kstStamp(nowMs).split(" ").pop()!;
}

function ageText(fromIso: string, nowMs: number): string {
  const h = Math.floor((nowMs - Date.parse(fromIso)) / HOUR);
  if (h < 1) return "1시간 안";
  if (h < 48) return `${h}시간`;
  return `${Math.floor(h / 24)}일`;
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** 숫자가 바뀐 이력 한 줄. 같으면 null. */
export function countNote(nowMs: number, prev: number | undefined, count: number, detail?: string): string | null {
  if (prev === undefined || prev === count) return null;
  const d = count - prev;
  return `${hhmm(nowMs)} ${count}건이 됐어요(${d > 0 ? "+" : ""}${d})${detail ? `. ${detail}` : ""}`;
}

export function closedText(label: string, nowMs: number): string {
  return `${label}: 해소됨(${kstStamp(nowMs)})`;
}

const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } });

/** 숫자 하나짜리 항목(브랜드 확인, 초안 검수). */
export function countItem(input: {
  key: ItemKey;
  label: string;
  count: number | null;
  prev: number | undefined;
  href: string;
  hint?: string;
  appUrl: string;
  nowMs: number;
}): ItemPlan {
  const { key, label, count, prev, nowMs } = input;
  if (count === null) return { key, state: "skip", count: prev ?? 0, text: "", note: null, extras: [] };
  if (count === 0) return { key, state: "closed", count, text: closedText(label, nowMs), note: prev ? `${hhmm(nowMs)} 0건이 됐어요` : null, extras: [] };
  const app = input.appUrl.replace(/\/+$/, "");
  const text = `*${label} ${count}건*${input.hint ? ` ${input.hint}` : ""}\n<${app}${input.href}|어드민에서 보기>`;
  return { key, state: "open", count, text, note: countNote(nowMs, prev, count), extras: [] };
}

// ─── 아티클 승인 대기(단순 건: 슬랙에서 [승인] [반려], 결정 뒤 [되돌리기]) ─────

/** 메시지 하나에 버튼을 다는 아티클 수. 넘으면 "외 N건"(슬랙 블록 50개 상한 안). */
export const ARTICLE_BUTTONS_MAX = 10;

export function articlesItem(input: {
  drafts: { rows: DraftArticle[]; total: number } | null;
  /** 지난번에 있었는데 이번에 빠진 아티클의 지금 상태. */
  left: { id: string; title: string; status: string | null }[];
  prev: number | undefined;
  appUrl: string;
  nowMs: number;
}): ItemPlan {
  const label = "아티클 승인 대기";
  const { drafts, nowMs } = input;
  const app = input.appUrl.replace(/\/+$/, "");
  if (!drafts) return { key: "articles", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };

  const extras: ItemPlan["extras"] = input.left
    .filter((a) => a.status === "approved" || a.status === "rejected")
    .map((a) => {
      const line = `"${slackEscape(oneLine(a.title, 60))}" ${a.status === "approved" ? "승인됐어요" : "반려됐어요"}`;
      return { text: line, blocks: [section(line), articleUndoActions(a.id)] };
    });
  const leftNote = input.left.length ? `빠진 글 ${input.left.length}건` : undefined;

  if (drafts.total === 0) {
    return { key: "articles", state: "closed", count: 0, text: closedText(label, nowMs), note: input.prev ? `${hhmm(nowMs)} 0건이 됐어요` : null, extras };
  }
  const oldest = drafts.rows[0];
  const head = `*${label} ${drafts.total}건*${oldest ? ` 가장 오래된 것 ${ageText(oldest.createdAt, nowMs)}` : ""}`;
  const shown = drafts.rows.slice(0, ARTICLE_BUTTONS_MAX);
  const blocks: unknown[] = [section(head)];
  const lines = [head];
  shown.forEach((a, i) => {
    const line = `${i + 1}. <${app}/admin/articles/${encodeURIComponent(a.id)}|${slackEscape(oneLine(a.title, 60))}>`;
    lines.push(line);
    blocks.push(section(line), articleDecisionActions(a.id));
  });
  if (drafts.total > shown.length) {
    const more = `외 ${drafts.total - shown.length}건 <${app}/admin/articles|어드민에서 보기>`;
    lines.push(more);
    blocks.push(section(more));
  }
  return {
    key: "articles",
    state: "open",
    count: drafts.total,
    text: lines.join("\n"),
    blocks,
    note: countNote(nowMs, input.prev, drafts.total, leftNote),
    extras,
  };
}

// ─── 카드뉴스 게시 승인 대기(새 콘텐츠: 미리보기 링크만, 결정은 어드민) ──────

/** 게시 몇 시간 전까지 승인이 없으면 다시 알리나(기획서 05 §6 기본값). */
export const PUBLISH_SOON_HOURS = 6;
/** 시각이 지난 편을 얼마나 오래 목록에 두나. 그보다 오래된 편은 다른 길로 올렸거나 버린 것으로 보고 뺀다. */
export const PUBLISH_LATE_KEEP_HOURS = 48;

const episodeKey = (e: Pick<PendingEpisode, "id" | "plannedAt">) => `${e.id}@${e.plannedAt}`;

/** 승인한 게시 시각이 지금 올릴 시각과 같은 승인이 있으면 승인된 편이다(0086: 시각이 바뀌면 다시 승인). */
export function unapproved(episodes: PendingEpisode[], approvals: { episodeId: string; plannedAt: string }[]): PendingEpisode[] {
  const ok = new Set(approvals.map((a) => `${a.episodeId}@${Date.parse(a.plannedAt)}`));
  return episodes.filter((e) => !ok.has(`${e.id}@${Date.parse(e.plannedAt)}`));
}

function whenText(iso: string): string {
  return kstStamp(Date.parse(iso));
}

export function cardNewsItem(input: {
  episodes: PendingEpisode[] | null;
  fairs: FairRow[];
  prev: number | undefined;
  soon: string[];
  late: string[];
  appUrl: string;
  nowMs: number;
}): { plan: ItemPlan; soon: string[]; late: string[] } {
  const label = "카드뉴스 게시 승인 대기";
  const { nowMs } = input;
  const app = input.appUrl.replace(/\/+$/, "");
  if (!input.episodes) {
    return { plan: { key: "card-news", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] }, soon: input.soon, late: input.late };
  }
  const nameOf = new Map(input.fairs.map((f) => [f.id, shortFairName(f.name)]));
  const eps = input.episodes.filter((e) => Date.parse(e.plannedAt) >= nowMs - PUBLISH_LATE_KEEP_HOURS * HOUR);
  const title = (e: PendingEpisode) => `${slackEscape(nameOf.get(e.exhibitionId) ?? "행사")} ${e.no}편`;
  const link = `<${app}/admin/content|미리보기>`;

  const extras: ItemPlan["extras"] = [];
  const soonSet = new Set(input.soon);
  const lateSet = new Set(input.late);
  for (const e of eps) {
    const at = Date.parse(e.plannedAt);
    const k = episodeKey(e);
    if (at <= nowMs && !lateSet.has(k)) {
      lateSet.add(k);
      soonSet.add(k);
      extras.push({ text: `${title(e)} 게시 시각(${whenText(e.plannedAt)})이 지났는데 아직 승인 전이에요. ${link}`, mention: "beaver.publish-soon" });
    } else if (at > nowMs && at - nowMs <= PUBLISH_SOON_HOURS * HOUR && !soonSet.has(k)) {
      soonSet.add(k);
      extras.push({ text: `${title(e)} 게시 ${PUBLISH_SOON_HOURS}시간 전인데 아직 승인 전이에요(${whenText(e.plannedAt)}). ${link}`, mention: "beaver.publish-soon" });
    }
  }
  // 목록에서 빠진 편의 기억은 버린다(다시 시각을 잡으면 다시 알린다).
  const live = new Set(eps.map(episodeKey));
  const soon = [...soonSet].filter((k) => live.has(k));
  const late = [...lateSet].filter((k) => live.has(k));

  if (!eps.length) {
    return {
      plan: { key: "card-news", state: "closed", count: 0, text: closedText(label, nowMs), note: input.prev ? `${hhmm(nowMs)} 0건이 됐어요` : null, extras: [] },
      soon,
      late,
    };
  }
  const lines = [`*${label} ${eps.length}건* 결정은 어드민 미리보기에서 해요`];
  eps.slice(0, 15).forEach((e, i) => {
    const over = Date.parse(e.plannedAt) <= nowMs ? ", 게시 시각 지남" : "";
    lines.push(`${i + 1}. ${title(e)}, 게시 ${whenText(e.plannedAt)}${over}`);
  });
  if (eps.length > 15) lines.push(`외 ${eps.length - 15}건`);
  lines.push(link);
  return { plan: { key: "card-news", state: "open", count: eps.length, text: lines.join("\n"), note: countNote(nowMs, input.prev, eps.length), extras }, soon, late };
}

// ─── 오류 로그(이슈 목록의 증감만 읽는다) ─────────────────────────────────

export const ISSUE_DAYS = 30;
/** 상태 파일에 남기는 묶음 상한. 넘으면 오래된 것부터 버린다. */
export const ISSUE_GROUPS_KEEP = 300;

/** 새 줄을 지난 묶음에 더한다. 30일 지난 묶음은 버린다. 새로 생긴 묶음과 다시 난 묶음을 돌려준다. */
export function mergeIssues(
  prev: Record<string, IssueGroupMemo>,
  rows: IssueRow[],
  nowMs: number,
): { groups: Record<string, IssueGroupMemo>; fresh: (IssueGroupMemo & { again: boolean })[] } {
  const groups: Record<string, IssueGroupMemo> = {};
  for (const [k, g] of Object.entries(prev)) groups[k] = { ...g };
  const touched = new Map<string, boolean>();
  for (const r of rows) {
    const key = `${r.path ?? ""}::${r.message}`.slice(0, 300);
    const g = groups[key];
    if (!g) {
      groups[key] = { path: r.path, message: oneLine(r.message, 160), count: 1, last: r.createdAt };
      if (!touched.has(key)) touched.set(key, false);
    } else {
      g.count += 1;
      if (r.createdAt > g.last) g.last = r.createdAt;
      if (!touched.has(key)) touched.set(key, key in prev);
    }
  }
  const floor = new Date(nowMs - ISSUE_DAYS * 24 * HOUR).toISOString();
  const kept = Object.entries(groups)
    .filter(([, g]) => g.last >= floor)
    .sort((a, b) => b[1].last.localeCompare(a[1].last))
    .slice(0, ISSUE_GROUPS_KEEP);
  const out = Object.fromEntries(kept);
  const freshList = [...touched.entries()].filter(([k]) => k in out).map(([k, again]) => ({ ...out[k], again }));
  return { groups: out, fresh: freshList };
}

function issueLine(g: IssueGroupMemo): string {
  const where = g.path ? slackEscape(oneLine(g.path, 60)) : "경로 없음";
  return `[${componentOf(g.path ?? undefined)}] ${where}: ${slackEscape(oneLine(g.message, 80))}`;
}

export function errorsItem(input: {
  groups: Record<string, IssueGroupMemo> | null;
  fresh: (IssueGroupMemo & { again: boolean })[];
  prev: number | undefined;
  appUrl: string;
  nowMs: number;
}): ItemPlan {
  const label = "오류 로그";
  const { nowMs } = input;
  if (!input.groups) return { key: "errors", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };
  const list = Object.values(input.groups).sort((a, b) => b.last.localeCompare(a.last));
  if (!list.length) return { key: "errors", state: "closed", count: 0, text: closedText(label, nowMs), note: input.prev ? `${hhmm(nowMs)} 0건이 됐어요` : null, extras: [] };
  const app = input.appUrl.replace(/\/+$/, "");
  const lines = [`*${label} ${list.length}묶음* 최근 ${ISSUE_DAYS}일`];
  list.slice(0, 5).forEach((g, i) => lines.push(`${i + 1}. ${issueLine(g)} (${g.count}건)`));
  if (list.length > 5) lines.push(`외 ${list.length - 5}묶음`);
  lines.push(`<${app}/admin/errors|오류 로그 보기>`);
  // 처음 도는 날(prev 없음)은 30일 치가 한꺼번에 "새 것"이라 이력 줄을 달지 않는다.
  let note: string | null = null;
  if (input.prev !== undefined && input.fresh.length) {
    const shown = input.fresh.slice(0, 5).map((g) => `${issueLine(g)}${g.again ? "(다시 났어요)" : ""}`);
    note = `${hhmm(nowMs)} 새로 난 오류 ${input.fresh.length}묶음\n${shown.join("\n")}${input.fresh.length > 5 ? `\n외 ${input.fresh.length - 5}묶음` : ""}`;
  }
  return { key: "errors", state: "open", count: list.length, text: lines.join("\n"), note, extras: [] };
}

// ─── 데이터 이슈(행사별 빈 필수 칸과 기록 어긋남) ─────────────────────────

export function dataIssuesItem(input: {
  byFair: { fair: FairRow; count: number }[] | null;
  prev: number | undefined;
  appUrl: string;
  nowMs: number;
}): ItemPlan {
  const label = "데이터 이슈";
  const { nowMs } = input;
  if (!input.byFair) return { key: "data-issues", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };
  const rows = input.byFair.filter((r) => r.count > 0);
  const total = rows.reduce((s, r) => s + r.count, 0);
  if (!total) return { key: "data-issues", state: "closed", count: 0, text: closedText(label, nowMs), note: input.prev ? `${hhmm(nowMs)} 0건이 됐어요` : null, extras: [] };
  const app = input.appUrl.replace(/\/+$/, "");
  const lines = [`*${label} ${total}건* 진행 중이거나 다가오는 행사, 빈 필수 칸과 기록 어긋남`];
  for (const r of rows) lines.push(`- <${app}/admin/errors?tab=data&fair=${encodeURIComponent(r.fair.slug)}|${slackEscape(r.fair.name)}> ${r.count}건`);
  return { key: "data-issues", state: "open", count: total, text: lines.join("\n"), note: countNote(nowMs, input.prev, total), extras: [] };
}

// ─── 연락 대기(숫자만. 알림과 처리는 우편펭귄, 기획서 00 §4) ────────────────

export function contactsItem(input: { count: number | null; prev: number | undefined; appUrl: string; nowMs: number }): ItemPlan {
  const label = "브랜드 연락 대기";
  if (input.count === null) return { key: "contacts", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };
  if (input.count === 0) return { key: "contacts", state: "closed", count: 0, text: closedText(label, input.nowMs), note: null, extras: [] };
  const app = input.appUrl.replace(/\/+$/, "");
  // 숫자만 고치고 스레드 이력과 부르기는 없다(알림은 펭귄 몫).
  return {
    key: "contacts",
    state: "open",
    count: input.count,
    text: `${label} ${input.count}건. 알림과 처리는 우편펭귄이 해요\n<${app}/admin/brands/contacts|연락 보드>`,
    note: null,
    extras: [],
  };
}

// ─── Aside 감시(디스크, 멈춤. 2026-12-22 Ted 결정으로 비버가 낸다) ─────────

/** Aside가 도는 시간(KST). 2026-12-10 Ted 결정: 08:00~23:59만 감시한다. */
export const ASIDE_START_HOUR = 8;

export function diskItem(input: { freeBytes: number | null; minGb: number; prev: number | undefined; nowMs: number }): ItemPlan {
  const label = "맥 저장 공간";
  if (input.freeBytes === null) return { key: "aside-disk", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };
  const gb = Math.round((input.freeBytes / 1024 ** 3) * 10) / 10;
  if (gb >= input.minGb) {
    return { key: "aside-disk", state: "closed", count: 0, text: `${label}: 해소됨(${kstStamp(input.nowMs)}, 남은 공간 ${gb}GB)`, note: input.prev ? `${hhmm(input.nowMs)} 남은 공간 ${gb}GB` : null, extras: [] };
  }
  const line = `맥 남은 공간이 ${gb}GB예요(기준 ${input.minGb}GB). 차면 Aside가 기록을 못 쓰고 멈춰요.`;
  return {
    key: "aside-disk",
    state: "open",
    count: 1,
    text: `*${label} 부족* 남은 공간 ${gb}GB(기준 ${input.minGb}GB)`,
    note: null,
    extras: [],
    daily: { event: "beaver.aside-watch", line },
  };
}

/**
 * Aside 멈춤 판단. Aside가 맥에 남기는 파일(연락판 aside-today.md, 기록 slack-aside-log.md, Aside가 돌 때마다 touch하는 .aside-heartbeat) 가운데
 * 가장 최근에 고친 시각이 오래되면 멈춘 것으로 본다. Aside 전용 신호가 레포에 없어 고른 최소안이다(결정 문서 "확인 필요").
 * 08시 전은 판단하지 않는다(skip). 아침에는 08시부터 센다(밤새 쉰 시간을 멈춤으로 세지 않게).
 */
export function asideStallItem(input: {
  /** 보는 파일 가운데 가장 최근에 고친 시각. 하나도 없으면 null. */
  mtimeMs: number | null;
  fileLabel: string;
  staleMin: number;
  prev: number | undefined;
  nowMs: number;
  kstHour: number;
  /** 오늘 08:00 KST. */
  dayStartMs: number;
}): ItemPlan {
  const label = "Aside";
  const { nowMs } = input;
  if (input.kstHour < ASIDE_START_HOUR) return { key: "aside-stall", state: "skip", count: input.prev ?? 0, text: "", note: null, extras: [] };
  if (input.mtimeMs === null) {
    const line = `Aside 파일(${input.fileLabel})을 하나도 찾지 못했어요. 경로가 바뀌었으면 BEAVER_ASIDE_FILES를 고쳐 주세요.`;
    return { key: "aside-stall", state: "open", count: 1, text: `*${label} 확인 불가* 파일 없음(${input.fileLabel})`, note: null, extras: [], daily: { event: "beaver.aside-watch", line } };
  }
  const since = Math.max(input.mtimeMs, input.dayStartMs);
  const ageMin = Math.floor((nowMs - since) / 60_000);
  if (ageMin <= input.staleMin) {
    return { key: "aside-stall", state: "closed", count: 0, text: `${label} 멈춤: 해소됨(${kstStamp(nowMs)}, 마지막 기록 ${hhmm(input.mtimeMs)})`, note: input.prev ? `${hhmm(nowMs)} 다시 기록해요` : null, extras: [] };
  }
  const last = input.mtimeMs >= input.dayStartMs ? `마지막 기록 ${hhmm(input.mtimeMs)}` : "오늘 기록 없음";
  const line = `Aside 파일이 ${ageMin}분째 그대로예요(${last}). Aside 창을 확인해 주세요.`;
  return {
    key: "aside-stall",
    state: "open",
    count: 1,
    // 본문에 지난 분을 넣지 않는다(10분마다 본문이 바뀌어 고쳐 쓰기만 늘어난다). 분은 부를 때 한 줄에.
    text: `*${label} 멈춤 의심* ${last}(기준 ${input.staleMin}분)`,
    note: null,
    extras: [],
    daily: { event: "beaver.aside-watch", line },
  };
}
