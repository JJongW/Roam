// 관리자 > 콘텐츠 게시 달력(2026-12-07 PRD 인터뷰 10, 시안 A). 순수 계산, I/O 없음.
//
// 한 달력에 행사 일정(D-14, D-7, 개막), 카드뉴스 편, 아티클을 놓는다. 편은 올림, 승인 대기, 제안으로 나눈다.
// 같은 날 두 편은 막지 않고 시각 순으로 나란히 둔다. 숫자는 기록만 쓴다. 기록이 없으면 "기록 없음"이다.
import type { Article, CardNewsEpisode, CardNewsStatus } from "@/lib/types";
import { CARD_NEWS_STATUS_LABEL } from "./model";
import { buildFairCards, buildWarnings, STAGE_OFFSET, type ScheduleWarning } from "@/lib/admin/fair-schedule";
import { APPROVABLE_STATUSES, isPostedEpisode } from "./approval";
import { CHECK_STEP_LABEL, latestByStep, type CardNewsCheck, type CheckStep } from "./check-log";

export type EpisodeState = "posted" | "waiting" | "approved" | "proposed";

export const EPISODE_STATE_LABEL: Record<EpisodeState, string> = {
  posted: "올림",
  waiting: "승인 대기",
  approved: "승인함",
  proposed: "제안",
};

export type CalendarShow = "all" | "card" | "article" | "schedule";
export const CALENDAR_SHOWS: CalendarShow[] = ["all", "card", "article", "schedule"];

export interface FairLite {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
}

const HOUR = 3_600_000;
/** ISO 시각의 KST 날짜(YYYY-MM-DD). */
export const kstDay = (iso: string) => new Date(Date.parse(iso) + 9 * HOUR).toISOString().slice(0, 10);
/** ISO 시각의 KST 시각(HH:mm). */
export const kstTime = (iso: string) => new Date(Date.parse(iso) + 9 * HOUR).toISOString().slice(11, 16);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / (24 * HOUR));
const d10 = (s: string) => s.slice(0, 10);
export const mmdd = (day: string) => day.slice(5, 10);

/** 달력 칩에 쓰는 짧은 행사 이름. 연도만 뺀다(그 밖의 줄임은 지어내지 않는다). */
export function shortFairName(name: string): string {
  const s = name.replace(/\s*(19|20)\d{2}\s*/g, " ").replace(/\s+/g, " ").trim();
  return s || name;
}

/** 편 상태. 보류는 달력에 놓지 않는다(null). */
export function episodeState(ep: Pick<CardNewsEpisode, "status" | "postedAt">, approved: boolean): EpisodeState | null {
  if (isPostedEpisode(ep)) return "posted";
  if (ep.status === "held") return null;
  if (APPROVABLE_STATUSES.includes(ep.status)) return approved ? "approved" : "waiting";
  return "proposed";
}

/** 달력에 놓는 시각: 올린 편은 올린 시각, 아니면 올릴 시각. 둘 다 없으면 달력에 놓지 못한다. */
export function episodeWhen(ep: Pick<CardNewsEpisode, "status" | "postedAt" | "plannedAt">): string | null {
  if (isPostedEpisode(ep)) return ep.postedAt;
  return ep.plannedAt;
}

export type CalendarItem =
  | {
      kind: "episode";
      id: string;
      fairName: string;
      no: number;
      title: string;
      time: string;
      slides: number | null;
      state: EpisodeState;
      /** 날짜가 지났는데 아직 안 올림. */
      late: boolean;
    }
  | { kind: "article"; id: string; title: string; note: string }
  | { kind: "milestone"; type: "d14" | "d7" | "open"; names: string[] };

export interface CalendarDay {
  date: string;
  inMonth: boolean;
  today: boolean;
  items: CalendarItem[];
}

/** "2026-12" 같은 달. 틀리면 오늘의 달. */
export function parseMonth(raw: string | undefined, today: string): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : today.slice(0, 7);
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** 월요일부터 일요일까지 줄. 그 달을 다 덮는다. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const dow = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // 월=0
  let d = addDays(first, -dow);
  const next = `${shiftMonth(month, 1)}-01`;
  const weeks: string[][] = [];
  while (d < next) {
    const w: string[] = [];
    for (let i = 0; i < 7; i++) w.push(addDays(d, i));
    weeks.push(w);
    d = addDays(d, 7);
  }
  return weeks;
}

const MILESTONE_ORDER = { open: 0, d14: 1, d7: 2 } as const;

export function buildCalendar(input: {
  month: string;
  today: string;
  show: CalendarShow;
  fairs: FairLite[];
  episodes: CardNewsEpisode[];
  articles: Pick<Article, "id" | "title" | "status" | "generatedFor" | "decidedAt">[];
  /** 지금 미리보기에 맞는 승인이 있는 편. */
  approvedIds: ReadonlySet<string>;
}): CalendarDay[][] {
  const { month, today, show } = input;
  const weeks = monthWeeks(month);
  const from = weeks[0][0];
  const to = weeks.at(-1)![6];
  const byDay = new Map<string, CalendarItem[]>();
  const push = (day: string, it: CalendarItem) => {
    if (day < from || day > to) return;
    byDay.set(day, [...(byDay.get(day) ?? []), it]);
  };

  // 행사 일정. 같은 날 같은 종류는 이름을 묶는다.
  const ms = new Map<string, string[]>();
  for (const f of input.fairs) {
    const start = d10(f.startDate);
    for (const [type, day] of [
      ["d14", addDays(start, -STAGE_OFFSET.cardNews)],
      ["d7", addDays(start, -STAGE_OFFSET.service)],
      ["open", start],
    ] as const) {
      const key = `${day}|${type}`;
      ms.set(key, [...(ms.get(key) ?? []), shortFairName(f.name)]);
    }
  }
  for (const [key, names] of ms) {
    const [day, type] = key.split("|") as [string, "d14" | "d7" | "open"];
    push(day, { kind: "milestone", type, names: names.sort((a, b) => a.localeCompare(b)) });
  }

  if (show !== "article" && show !== "schedule") {
    const fairName = new Map(input.fairs.map((f) => [f.id, shortFairName(f.name)]));
    for (const ep of input.episodes) {
      const state = episodeState(ep, input.approvedIds.has(ep.id));
      const when = episodeWhen(ep);
      if (!state || !when) continue;
      const day = kstDay(when);
      push(day, {
        kind: "episode",
        id: ep.id,
        fairName: fairName.get(ep.exhibitionId) ?? "행사 기록 없음",
        no: ep.no,
        title: ep.title,
        // 달력 자리용 임시 시각(0100)은 시각 대신 "시각 미정"으로.
        time: state !== "posted" && ep.plannedTentative ? "시각 미정" : kstTime(when),
        slides: ep.slideCount,
        state,
        late: state !== "posted" && day < today,
      });
    }
  }

  if (show !== "card" && show !== "schedule") {
    for (const a of input.articles) {
      if (a.status === "approved" && a.decidedAt) push(kstDay(a.decidedAt), { kind: "article", id: a.id, title: a.title, note: "게시" });
      else if (a.status === "draft") push(d10(a.generatedFor), { kind: "article", id: a.id, title: a.title, note: "초안" });
    }
  }

  const rank = (it: CalendarItem) =>
    it.kind === "milestone" ? `0${MILESTONE_ORDER[it.type]}` : it.kind === "episode" ? `1${it.time}${String(it.no).padStart(3, "0")}` : "2";
  return weeks.map((w) =>
    w.map((date) => ({
      date,
      inMonth: date.startsWith(month),
      today: date === today,
      items: (byDay.get(date) ?? []).sort((a, b) => rank(a).localeCompare(rank(b))),
    })),
  );
}

/** 화면 머리의 "이번 주 게시": 오늘부터 7일 안에 날짜가 있는 편과 그 가운데 올린 편. */
export function weekPosts(episodes: CardNewsEpisode[], today: string): { from: string; to: string; total: number; posted: number } {
  const to = addDays(today, 6);
  let total = 0;
  let posted = 0;
  for (const ep of episodes) {
    if (ep.status === "held" && !isPostedEpisode(ep)) continue;
    const when = episodeWhen(ep);
    if (!when) continue;
    const day = kstDay(when);
    if (day < today || day > to) continue;
    total++;
    if (isPostedEpisode(ep)) posted++;
  }
  return { from: today, to, total, posted };
}

/**
 * 경고 줄: 홈과 같은 D-14 판정(fair-schedule buildFairCards, buildWarnings)에서 카드뉴스 줄만.
 * 올린 편은 isPostedEpisode로 센다(올린 시각이 있으면 올림).
 */
export function cardNewsWarnings(fairs: FairLite[], episodes: CardNewsEpisode[], today: string): ScheduleWarning[] {
  const cards = buildFairCards(
    fairs.map((f) => {
      const eps = episodes.filter((e) => e.exhibitionId === f.id);
      return {
        id: f.id,
        slug: f.slug,
        name: f.name,
        startDate: f.startDate,
        endDate: f.endDate,
        contact: null,
        cardNews: { episodes: eps.length, posted: eps.filter(isPostedEpisode).length },
        service: { floorplan: false, booths: null, brands: null },
        mapOpen: null,
      };
    }),
    today,
  );
  return buildWarnings(cards, today).filter((w) => w.stage === "cardNews");
}

/** 이 달 달력에 일정이 걸린 행사 가운데 편 기록이 하나도 없는 행사(끝난 행사는 뺀다). */
export function fairsWithoutEpisodes(fairs: FairLite[], episodes: CardNewsEpisode[], month: string, today: string): string[] {
  const weeks = monthWeeks(month);
  const from = weeks[0][0];
  const to = weeks.at(-1)![6];
  const has = new Set(episodes.map((e) => e.exhibitionId));
  return fairs
    .filter((f) => {
      const start = d10(f.startDate);
      const end = d10(f.endDate || f.startDate);
      if (end < today || has.has(f.id)) return false;
      return [addDays(start, -STAGE_OFFSET.cardNews), addDays(start, -STAGE_OFFSET.service), start].some((d) => d >= from && d <= to);
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((f) => f.name);
}

/** 올린 날이 행사 일정의 어디인지. D-3, 개막 첫날, 2일째, 끝난 뒤. */
export function fairPhaseLabel(day: string, f: Pick<FairLite, "startDate" | "endDate">): string {
  const start = d10(f.startDate);
  const end = d10(f.endDate || f.startDate);
  if (day < start) return `D-${between(day, start)}`;
  if (day === start) return "개막 첫날";
  if (day <= end) return `${between(start, day) + 1}일째`;
  return "끝난 뒤";
}

export interface PerfRow {
  id: string;
  label: string;
  title: string;
  slides: number | null;
  postedAt: string | null;
  /** 행사 연결(media_id가 있을 때만). */
  fairLink: string | null;
  note: string | null;
  permalink: string | null;
  /** 인스타 게시물 id(0084). 숫자는 화면이 0088 표에서 이 id로 찾는다. */
  mediaId: string | null;
}

/** 게시된 회차 성과 줄. 도달, 저장, 팔로우는 화면이 0088 표에서 mediaId로 찾는다. 최근 올린 것 먼저, 시각 모름은 뒤. */
export function perfRows(episodes: CardNewsEpisode[], fairs: FairLite[], limit = 12): PerfRow[] {
  const fairOf = new Map(fairs.map((f) => [f.id, f]));
  return episodes
    .filter(isPostedEpisode)
    .sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "") || b.no - a.no)
    .slice(0, limit)
    .map((ep) => {
      const f = fairOf.get(ep.exhibitionId);
      const name = f ? shortFairName(f.name) : "행사 기록 없음";
      const notes: string[] = [];
      if (!ep.postedAt) notes.push("올린 시각 기록 없음");
      if (ep.status !== "posted") notes.push(`편 상태는 아직 "${CARD_NEWS_STATUS_LABEL[ep.status as CardNewsStatus]}"`);
      if (!ep.mediaId) notes.push("인스타 게시물과 잇지 않았어요");
      return {
        id: ep.id,
        label: `${name} ${ep.no}편`,
        title: ep.title,
        slides: ep.slideCount,
        postedAt: ep.postedAt,
        fairLink: ep.mediaId && f ? `${f.name}, ${ep.postedAt ? fairPhaseLabel(kstDay(ep.postedAt), f) : "날짜 기록 없음"}` : null,
        note: notes.length ? notes.join(", ") : null,
        permalink: ep.permalink,
        mediaId: ep.mediaId,
      };
    });
}

export interface StepRow {
  label: string;
  /** done: 기록 있음(통과), fail: 마지막 기록이 걸림, now: 지금 여기서 할 일, gap: 기록이 없거나 여기서 못 읽음, todo: 아직 때가 아님. */
  state: "done" | "fail" | "now" | "gap" | "todo";
  status: string;
  /** 걸린 이유 한 줄, 돌린 횟수 등. 없으면 비운다. */
  note?: string;
}

const NOT_HERE = "Roam-design 파일, 여기선 못 읽어요";

/** 검사 기록(0092) 한 단계의 칸. 기록이 없으면 null(부르는 쪽이 정한다). */
function checkRow(label: string, step: CheckStep, latest: ReturnType<typeof latestByStep>): StepRow | null {
  const hit = latest.get(step);
  if (!hit) return null;
  const c = hit.latest;
  const at = `${mmdd(kstDay(c.checkedAt))} ${kstTime(c.checkedAt)}`;
  const runs = hit.runs > 1 ? `${hit.runs}번 돌림` : null;
  const note = [c.result === "fail" ? c.summary : null, runs].filter(Boolean).join(", ") || undefined;
  return { label, state: c.result === "pass" ? "done" : "fail", status: `${c.result === "pass" ? "통과" : "걸림"} ${at}`, ...(note ? { note } : {}) };
}

/**
 * 회차 단계와 어디에 기록이 남나(시안 A 오른쪽 "단계"). 기획, 카피, 캡션 원본은 Roam-design 파일이라 서버가 못 읽는다.
 * 윤문, 문구 검사, 브랜드 검토, 드라이런, 허락 문, 미리보기는 검사 기록(0092)의 단계별 마지막 줄을 보여 준다.
 * 기록이 없으면 "기록 없음"이다(통과로 메우지 않는다).
 */
export function episodeSteps(
  ep: Pick<CardNewsEpisode, "status" | "postedAt" | "exportDir">,
  hasPreview: boolean,
  approval: { approvedAt: string } | null,
  checks: CardNewsCheck[] = [],
): StepRow[] {
  const posted = isPostedEpisode(ep);
  const latest = latestByStep(checks);
  const noRecord = (label: string): StepRow => ({ label, state: "gap", status: "기록 없음" });
  const check = (step: CheckStep, label = CHECK_STEP_LABEL[step]) => checkRow(label, step, latest) ?? noRecord(label);
  return [
    { label: "기획 brief.json", state: "gap", status: NOT_HERE },
    { label: "카피 copy.json, 자체 평가", state: "gap", status: NOT_HERE },
    check("humanize"),
    check("copy_lint"),
    check("brand_review"),
    { label: "Figma와 내보낸 JPG", state: ep.exportDir ? "done" : "gap", status: ep.exportDir ? "경로만 기록" : "기록 없음" },
    checkRow("카드 장 미리보기와 캡션", "preview", latest) ??
      { label: "카드 장 미리보기와 캡션", state: hasPreview ? "done" : "gap", status: hasPreview ? "있음" : "기록 없음" },
    check("dry_run", "드라이런(--check)"),
    check("permission_gate"),
    approval
      ? { label: "게시 승인", state: "done", status: `승인함 ${mmdd(kstDay(approval.approvedAt))} ${kstTime(approval.approvedAt)}` }
      : posted
        ? { label: "게시 승인", state: "gap", status: "기록 없음" }
        : { label: "게시 승인", state: "now", status: "여기서 기록" },
    posted
      ? { label: "게시와 24시간, 7일 성과", state: "done", status: ep.postedAt ? `올림 ${mmdd(kstDay(ep.postedAt))} ${kstTime(ep.postedAt)}` : "올림, 시각 기록 없음" }
      : // 게시를 해 봤는데 걸렸으면(--publish 기록) 그 결과를 보여 준다. 통과 기록만 있고 아직 올림이 아니면 상태 표시를 기다린다.
        (latest.get("publish")?.latest.result === "fail" ? checkRow("게시와 24시간, 7일 성과", "publish", latest) : null) ??
        { label: "게시와 24시간, 7일 성과", state: "todo", status: "게시 뒤" },
  ];
}
