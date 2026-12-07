// 관리자 홈(2026-12-07 Ted 결정, 홈 v2 세로 타임라인)의 행사 준비 일정 판정. 순수 계산, I/O 없음.
//
// 일정 규칙: Roam-design docs/decisions/2026-12-05_행사-준비-일정-3주-2주-1주.md
//   D-21까지 브랜드 연락 시작, D-14부터 행사 카드뉴스, D-7까지 배치도와 서비스 준비. 그 뒤 개막, 끝난 뒤.
// 원칙(Plan "지키는 것"): 데이터로 판정할 수 있는 단계만 늦음으로 말한다. 판정할 기록이 없으면
// "기록 없음"으로 두고 경고하지 않는다. 숫자를 지어내지 않는다.
// "미룸"(Ted가 미룬 단계)은 DB에 담을 칸이 없어 결정 문서를 상수로 옮겨 둔다(CONTACT_DEFERRED, FLOORPLAN_NOT_RELEASED).
// 미룸은 늦음으로 세지 않고, 이번 주 마감에서도 뺀다.
import { READINESS_NOTE, readinessNext, type ReadinessStep } from "@/lib/admin/today";

/**
 * 연락(DM)을 하지 않기로 한 행사(slug). DB에 이 결정을 담는 칸이 없어서 결정 문서를 옮겨 둔다.
 * - moongu-2026-winter: 12-04 Ted
 * - k-handmade-2026: 12-06 Ted
 * 근거: 2026-12-05_행사-준비-일정-3주-2주-1주.md "적용". 새 결정이 나오면 여기에 더한다.
 */
export const CONTACT_SKIPPED_SLUGS: ReadonlySet<string> = new Set(["moongu-2026-winter", "k-handmade-2026"]);

/** 미룬 단계 하나. 이유와 다시 시작하는 조건. */
export interface Deferral {
  /** 왜 미뤘나. 다시 시작할 때는 resumeWhen에만 적는다(경고 줄이 둘을 이어 쓴다). */
  reason: string;
  resumeWhen: string;
}

/**
 * 연락을 미룬 행사(slug → 이유). 보드에 보냄이 하나라도 생기면 미룸이 아니라 진행 중으로 본다.
 * - seoul-illustration-fair-v22: 12-06 Ted(PRD 인터뷰 6-2, outreach README)
 */
export const CONTACT_DEFERRED: Readonly<Record<string, Deferral>> = {
  "seoul-illustration-fair-v22": {
    reason: "Ted 결정 12-06",
    resumeWhen: "홈테이블데코 첫 DM을 다 보낸 다음 날",
  },
};

/**
 * 공식 배치도가 아직 안 나온 행사(slug → 이유). 결정 문서 "배치도가 D-7까지 안 나오면 배치도 장과 지도 준비는
 * 나오는 날로 미룬다"를 옮겼다. 배치도가 등록되면(준비됨) 미룸이 아니라 완료로 본다.
 * 배치도가 나왔는데 등록이 안 된 행사(K-핸드메이드)는 여기에 넣지 않는다. 그건 늦음이 맞다.
 */
export const FLOORPLAN_NOT_RELEASED: Readonly<Record<string, Deferral>> = {
  "seoul-illustration-fair-v22": {
    reason: "공식 배치도가 아직 안 나옴",
    resumeWhen: "배치도가 나오는 날",
  },
};

/** 공식 배치도가 나온 날과 어디서 나왔는지. */
export interface PublishedFloorplan {
  publishedOn: string;
  note: string;
}

/**
 * 공식 배치도가 나왔는데 Roam(FLOORPLANS)에 아직 넣지 않은 행사(slug → 나온 날). DB에 담을 칸이 없어 상수로 둔다
 * (FLOORPLAN_NOT_RELEASED와 같은 방식, 2026-12-07 헤더). 관리자 행사 데이터 준비표가 D-7 전이라도 주황으로 보여 준다.
 * FLOORPLANS에 등록되면 이 목록에 있어도 "있음"으로 본다.
 * - k-handmade-2026: 11-11 공식 배치도 공지
 */
export const PUBLISHED_FLOORPLANS: Readonly<Record<string, PublishedFloorplan>> = {
  "k-handmade-2026": { publishedOn: "2026-11-11", note: "공식 배치도 공지" },
};

/** 마감이 있는 준비 단계와 개막 며칠 전인지. */
export const STAGE_OFFSET = { contact: 21, cardNews: 14, service: 7 } as const;
export type DeadlineKey = keyof typeof STAGE_OFFSET;
export type StageKey = DeadlineKey | "open" | "after";

export const STAGE_LABEL: Record<StageKey, string> = {
  contact: "D-21 연락",
  cardNews: "D-14 카드뉴스",
  service: "D-7 배치도와 서비스",
  open: "개막",
  after: "끝난 뒤",
};

/**
 * 단계 하나의 상태(시안의 진행 중, 예정, 완료, 늦음).
 * - progress: 진행 중(연락은 한 곳이라도 보냄, 카드뉴스는 일부 올림, 개막은 기간 중)
 * - done: 완료(카드뉴스 편을 다 올림, 서비스 준비됨)
 * - late: 늦음. 날짜가 지났는데 기록상 시작하지 않았다
 * - planned: 예정. 아직 날짜 전이다
 * - unknown: 판정할 기록이 없다(경고하지 않는다)
 * - skipped: 하지 않기로 했다(연락 안 함)
 * - deferred: 미룸. Ted가 미룬 단계라 늦음이 아니다
 */
export type StageState = "progress" | "done" | "late" | "planned" | "unknown" | "skipped" | "deferred";

export interface StageView {
  key: StageKey;
  label: string;
  state: StageState;
  /** 오른쪽 상태 글. 예: "진행 중", "4일 늦음", "기록 없음". */
  status: string;
  /** 아래 한 줄 설명. 예: "보냄 158/335, 답 50곳, 허락 45곳", "12-03이 마감". */
  detail: string;
  /** 단계 날짜(YYYY-MM-DD). 끝난 뒤는 끝난 다음 날. */
  due: string;
  /** 늦은 날수(late일 때만). */
  lateDays?: number;
  /** 미룬 이유(deferred일 때만). */
  deferral?: Deferral;
  href: string | null;
}

/**
 * 연락 보드 숫자. 보드를 못 읽었으면 null. 답은 답장 이후 상태 전부, 허락은 허락과 일부 허락.
 * firstSentOn은 보드 줄 sentAt 가운데 가장 이른 날(KST YYYY-MM-DD).
 */
export type ContactFacts = { sent: number; total: number; answered?: number; granted?: number; firstSentOn?: string | null } | null;
/** 카드뉴스 편(0084) 숫자. 표가 없거나 못 읽었으면 null. 편이 0이면 기록 없음으로 본다. */
export type CardNewsFacts = { episodes: number; posted: number } | null;

export interface FairScheduleInput {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  venue?: string | null;
  contact: ContactFacts;
  cardNews: CardNewsFacts;
  /** 서비스 준비: 배치도 등록, 부스 수(못 읽었으면 null), 브랜드 수(모르면 null). */
  service: { floorplan: boolean; booths: number | null; brands: number | null };
  /** 지도 연 사람(map_load_result를 보낸 기기 수). 기록이 없거나 못 읽었으면 null. */
  mapOpen: number | null;
}

export interface FairCardView {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  /** "D-10", "D-day", "3일째". */
  dday: string;
  phase: "before" | "during";
  stages: StageView[];
  mapOpen: number | null;
}

export interface ScheduleWarning {
  /** late는 늦음(빨강), deferred는 미룸(회색). */
  level: "late" | "deferred";
  fairId: string;
  fairName: string;
  stage: StageKey;
  lateDays: number;
  text: string;
  href: string;
  linkLabel: string;
}

const day10 = (s: string) => s.slice(0, 10);

export function addDaysISO(iso: string, days: number): string {
  return new Date(Date.parse(`${day10(iso)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetweenISO(from: string, to: string): number {
  return Math.round((Date.parse(`${day10(to)}T00:00:00Z`) - Date.parse(`${day10(from)}T00:00:00Z`)) / 86_400_000);
}

/** "12-10" 꼴. */
export const md = (iso: string) => day10(iso).slice(5);

function ddayLabel(start: string, today: string): { dday: string; phase: "before" | "during" } {
  const n = daysBetweenISO(today, start);
  if (n > 0) return { dday: `D-${n}`, phase: "before" };
  if (n === 0) return { dday: "D-day", phase: "during" };
  return { dday: `${-n + 1}일째`, phase: "during" };
}

const lateStatus = (n: number) => `${n}일 늦음`;

function contactStage(f: FairScheduleInput, today: string): StageView {
  const due = addDaysISO(f.startDate, -STAGE_OFFSET.contact);
  const base = { key: "contact" as const, label: STAGE_LABEL.contact, due, href: `/admin/brands/contacts?fair=${encodeURIComponent(f.slug)}` };
  if (CONTACT_SKIPPED_SLUGS.has(f.slug)) return { ...base, state: "skipped", status: "연락 안 함", detail: "이 행사는 DM을 보내지 않기로 했어요" };
  if (!f.contact || f.contact.total === 0) return { ...base, state: "unknown", status: "기록 없음", detail: "연락 보드에 이 행사 브랜드가 없어요" };
  const { sent, total, answered, granted, firstSentOn } = f.contact;
  const extra = [answered !== undefined ? `답 ${answered}곳` : null, granted !== undefined ? `허락 ${granted}곳` : null].filter(Boolean);
  if (sent > 0) {
    // 늦게 시작했으면 그 사실을 남긴다. 상태는 진행 중 그대로다.
    const lateStart = firstSentOn ? daysBetweenISO(due, firstSentOn) : 0;
    const start = firstSentOn && lateStart > 0 ? `${md(firstSentOn)} 시작(${lateStart}일 늦게)` : null;
    return { ...base, state: "progress", status: "진행 중", detail: [`보냄 ${sent}/${total}`, start, ...extra].filter(Boolean).join(", ") };
  }
  const deferral = CONTACT_DEFERRED[f.slug];
  if (deferral) return { ...base, state: "deferred", status: "미룸", detail: deferredDetail(deferral), deferral };
  const late = daysBetweenISO(due, today);
  if (late > 0) return { ...base, state: "late", status: lateStatus(late), detail: `보냄 0/${total}, ${md(due)}까지 시작`, lateDays: late };
  return { ...base, state: "planned", status: "예정", detail: `${md(due)}까지 시작, 보낼 곳 ${total}` };
}

function cardNewsStage(f: FairScheduleInput, today: string): StageView {
  const due = addDaysISO(f.startDate, -STAGE_OFFSET.cardNews);
  const base = { key: "cardNews" as const, label: STAGE_LABEL.cardNews, due, href: "/admin/tasks/card-news" };
  // 편이 하나도 없으면 "안 만들었다"가 아니라 "기록이 없다"로 본다. 카드뉴스는 Figma와 인스타에서 만들고,
  // 이 표는 헤더가 파일로 맞출 때만 채워진다.
  if (!f.cardNews || f.cardNews.episodes === 0) return { ...base, state: "unknown", status: "기록 없음", detail: `${md(due)}부터, 편 기록이 없어요` };
  const { episodes, posted } = f.cardNews;
  if (posted === episodes) return { ...base, state: "done", status: "완료", detail: `${episodes}편 다 올림` };
  if (posted > 0) return { ...base, state: "progress", status: "진행 중", detail: `${episodes}편 중 ${posted}편 올림` };
  const late = daysBetweenISO(due, today);
  if (late > 0) return { ...base, state: "late", status: lateStatus(late), detail: `${md(due)}부터, ${episodes}편 중 0편 올림`, lateDays: late };
  return { ...base, state: "planned", status: "예정", detail: `${md(due)}부터, ${episodes}편 준비 중` };
}

function serviceStage(f: FairScheduleInput, today: string): StageView {
  const due = addDaysISO(f.startDate, -STAGE_OFFSET.service);
  const base = { key: "service" as const, label: STAGE_LABEL.service, due, href: "/admin/intake" };
  if (f.service.booths === null) return { ...base, state: "unknown", status: "기록 없음", detail: `${md(due)}까지, 부스를 읽지 못했어요` };
  const next: ReadinessStep | "ready" = readinessNext({
    registered: true,
    floorplan: f.service.floorplan,
    brands: f.service.brands === null ? null : { count: f.service.brands, fromFile: false },
    booths: f.service.booths,
  });
  if (next === "ready") return { ...base, state: "done", status: "완료", detail: `배치도와 부스 ${f.service.booths}곳 준비됨` };
  // 브랜드 수를 못 읽었으면 판정하지 않는다.
  if (next === "brandsUnknown") return { ...base, state: "unknown", status: "기록 없음", detail: `${md(due)}까지, 브랜드 수를 읽지 못했어요` };
  const deferral = FLOORPLAN_NOT_RELEASED[f.slug];
  if (deferral) return { ...base, state: "deferred", status: "미룸", detail: deferredDetail(deferral), deferral };
  const late = daysBetweenISO(due, today);
  const note = READINESS_NOTE[next];
  if (late > 0) return { ...base, state: "late", status: lateStatus(late), detail: `${md(due)}까지, ${note}`, lateDays: late };
  return { ...base, state: "planned", status: "예정", detail: `${md(due)}까지, ${note}` };
}

function openStage(f: FairScheduleInput, today: string): StageView {
  const start = day10(f.startDate);
  const end = day10(f.endDate || f.startDate);
  const detail = start === end ? md(start) : `${md(start)} ~ ${md(end)}`;
  const base = { key: "open" as const, label: STAGE_LABEL.open, due: start, href: null, detail };
  return start <= today ? { ...base, state: "progress", status: "진행 중" } : { ...base, state: "planned", status: "예정" };
}

function afterStage(f: FairScheduleInput): StageView {
  const due = addDaysISO(f.endDate || f.startDate, 1);
  return { key: "after", label: STAGE_LABEL.after, due, href: null, state: "planned", status: "예정", detail: `${md(due)}부터, 회고와 다음 행사 다시 연락` };
}

const WARNING_TEXT: Record<DeadlineKey, (name: string, s: StageView) => string> = {
  contact: (n, s) => `${n} 브랜드 연락이 ${s.lateDays}일 늦었어요. D-21 날짜(${md(s.due)})가 지났는데 보드에 보냄이 0곳이에요`,
  cardNews: (n, s) => `${n} 카드뉴스가 ${s.lateDays}일 늦었어요. D-14 날짜(${md(s.due)})가 지났는데 올린 편이 없어요`,
  service: (n, s) => `${n} 서비스 준비가 ${s.lateDays}일 늦었어요. D-7 날짜(${md(s.due)})가 지났어요(${s.detail.split(", ")[1] ?? "준비 중"})`,
};

const WARNING_LINK: Record<DeadlineKey, string> = {
  contact: "브랜드 연락으로",
  cardNews: "콘텐츠로",
  service: "인입으로",
};

const DEADLINES: DeadlineKey[] = ["contact", "cardNews", "service"];
const isDeadline = (k: StageKey): k is DeadlineKey => (DEADLINES as string[]).includes(k);

/** 끝나지 않은 행사를 개막일 순으로 카드로 만든다. 끝난 행사는 뺀다. */
export function buildFairCards(fairs: FairScheduleInput[], today: string): FairCardView[] {
  return fairs
    .filter((f) => day10(f.endDate || f.startDate) >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
    .map((f) => ({
      id: f.id,
      slug: f.slug,
      name: f.name,
      startDate: day10(f.startDate),
      endDate: day10(f.endDate || f.startDate),
      venue: f.venue ?? null,
      ...ddayLabel(f.startDate, today),
      stages: [contactStage(f, today), cardNewsStage(f, today), serviceStage(f, today), openStage(f, today), afterStage(f)],
      mapOpen: f.mapOpen,
    }));
}

/** 미룸 경고는 그 단계 날짜 며칠 전부터 보이나(2026-12-07 1단계 검증: 서울일러스트 D-7 미룸이 날짜 훨씬 전부터 떴음). */
export const DEFERRED_WARN_DAYS = 7;

const DEFERRED_TEXT: Record<DeadlineKey, string> = {
  contact: "브랜드 연락은",
  cardNews: "카드뉴스는",
  service: "배치도와 지도 준비는",
};

const deferredDetail = (d: Deferral) => `${d.reason}. 다시 시작: ${d.resumeWhen}`;

/**
 * 경고 줄: 날짜가 지났는데 기록상 시작하지 않은 준비 단계(늦음)와 Ted가 미룬 단계(미룸).
 * 늦음이 먼저, 많이 늦은 것부터. 미룸은 그 뒤에 회색으로, 그 단계 날짜 DEFERRED_WARN_DAYS일 전부터만.
 */
export function buildWarnings(cards: FairCardView[], today: string): ScheduleWarning[] {
  const late: ScheduleWarning[] = [];
  const deferred: ScheduleWarning[] = [];
  for (const c of cards) {
    for (const s of c.stages) {
      if (!isDeadline(s.key)) continue;
      const common = { fairId: c.id, fairName: c.name, stage: s.key, href: s.href ?? "/admin", linkLabel: WARNING_LINK[s.key] };
      if (s.state === "late") {
        late.push({ ...common, level: "late", lateDays: s.lateDays ?? 0, text: WARNING_TEXT[s.key](c.name, s) });
      } else if (s.state === "deferred" && s.deferral && today >= addDaysISO(s.due, -DEFERRED_WARN_DAYS)) {
        deferred.push({
          ...common,
          level: "deferred",
          lateDays: 0,
          text: `${c.name} ${DEFERRED_TEXT[s.key]} 미뤘어요(${s.deferral.reason}). 다시 시작: ${s.deferral.resumeWhen}, ${STAGE_LABEL[s.key]} 날짜는 ${md(s.due)}`,
        });
      }
    }
  }
  late.sort((a, b) => b.lateDays - a.lateDays || a.fairName.localeCompare(b.fairName));
  deferred.sort((a, b) => a.fairName.localeCompare(b.fairName));
  return [...late, ...deferred];
}

export interface WeekDeadlines {
  from: string;
  to: string;
  /** 이번 주(오늘부터 7일) 안에 드는 D-21, D-14, D-7 날짜. 연락 안 함과 미룸은 뺀다. */
  items: { fairName: string; key: DeadlineKey; due: string; met: boolean }[];
  met: number;
  /** 아직 안 끝난 다음 마감. */
  next: { due: string; daysLeft: number } | null;
}

/**
 * 화면 머리의 "이번 주 마감". 끝남은 기록으로 시작했거나(진행 중) 다 된(완료) 단계다.
 * 기록 없음은 끝난 것으로 세지 않는다.
 */
export function weekDeadlines(cards: FairCardView[], today: string): WeekDeadlines {
  const to = addDaysISO(today, 6);
  const items = cards
    .flatMap((c) =>
      c.stages
        .filter((s) => isDeadline(s.key) && s.state !== "skipped" && s.state !== "deferred" && s.due >= today && s.due <= to)
        .map((s) => ({ fairName: c.name, key: s.key as DeadlineKey, due: s.due, met: s.state === "done" || s.state === "progress" })),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  const pending = items.find((i) => !i.met);
  return {
    from: today,
    to,
    items,
    met: items.filter((i) => i.met).length,
    next: pending ? { due: pending.due, daysLeft: daysBetweenISO(today, pending.due) } : null,
  };
}
