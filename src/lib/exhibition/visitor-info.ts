/**
 * 관람 안내(운영 시간, 입장료) — 0102 `exhibition.visitor_info`(2026-12-10 Ted: "아직도 이거 제대로 안 받아오면 어떡하냐").
 *
 * 로미가 "몇 시까지 해요?"에 답하는 유일한 원천이다(iOS RomiAsk, UI 7-09). 계약:
 * - `visitorInfo`가 null이면 이 행사의 관람 안내를 아무것도 확인하지 못했다. 로미는 모른다고 답한다.
 * - `days`에 없는 날짜는 "모름"이다. 휴관이 아니다. 휴관은 `closed: true`로만 적는다.
 * - 칸이 null이면 그 칸을 확인하지 못했다(예: 입장 마감을 공식 안내가 말하지 않음). 끝 시각에서 30분을 빼는 식으로 짐작해 채우지 않는다.
 * - 시각은 그 행사장 현지 시각(Asia/Seoul) "HH:MM" 24시간이다.
 * - `reentry`는 다시 들어오기(재입장) 안내 한 줄(해요체). null = 공식 안내에서 확인하지 못함(되는지 안 되는지 모름).
 *   "안 돼요"도 공식 안내가 그렇게 말할 때만 적는다(2026-12-10, iOS UI 7-09c "몇 시까지 해요?" 답의 "다시 들어오기" 줄).
 * - `sources`는 공식 안내 주소다. 확인한 날이 `checkedAt`.
 *
 * 순수 모듈(서버, 클라이언트, 스크립트가 같이 쓴다).
 */
import { z } from "zod";

export const VISITOR_INFO_VERSION = "visitor-info.v1" as const;
export const VISITOR_INFO_TIMEZONE = "Asia/Seoul" as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const hhmm = z.string().regex(HHMM, "시각은 HH:MM(24시간)으로 적어요");

export const visitorDaySchema = z
  .object({
    date: z.string().regex(DATE, "날짜는 YYYY-MM-DD로 적어요"),
    open: hhmm.nullable(),
    close: hhmm.nullable(),
    lastEntry: hhmm.nullable(),
    closed: z.boolean(),
    note: z.string().max(120).nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.closed && (d.open || d.close || d.lastEntry))
      ctx.addIssue({ code: "custom", message: `${d.date}: 휴관인 날에는 시각을 적지 않아요` });
    if (!d.closed && !d.open && !d.close)
      ctx.addIssue({ code: "custom", message: `${d.date}: 여는 시각이나 닫는 시각 중 하나는 있어야 해요(모르면 그 날을 빼요)` });
    if (d.open && d.close && d.open >= d.close)
      ctx.addIssue({ code: "custom", message: `${d.date}: 닫는 시각이 여는 시각보다 늦어야 해요` });
    if (d.lastEntry && d.close && d.lastEntry > d.close)
      ctx.addIssue({ code: "custom", message: `${d.date}: 입장 마감이 닫는 시각보다 늦어요` });
    if (d.lastEntry && d.open && d.lastEntry <= d.open)
      ctx.addIssue({ code: "custom", message: `${d.date}: 입장 마감이 여는 시각보다 빨라요` });
  });

export const visitorSourceSchema = z
  .object({
    url: z.string().url().regex(/^https?:\/\//, "주소는 http(s)로 시작해요"),
    label: z.string().min(1).max(60),
  })
  .strict();

export const visitorInfoSchema = z
  .object({
    timezone: z.literal(VISITOR_INFO_TIMEZONE).default(VISITOR_INFO_TIMEZONE),
    days: z.array(visitorDaySchema).max(62),
    admission: z.string().max(400).nullable(),
    /** 다시 들어오기(재입장). null = 모름. 이 칸이 생기기 전(2026-12-10) 저장된 값은 null로 읽는다. */
    reentry: z.string().max(200).nullable().default(null),
    notes: z.string().max(600).nullable(),
    sources: z.array(visitorSourceSchema).max(8),
    checkedAt: z.string().regex(DATE).nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    for (const d of v.days) {
      if (seen.has(d.date)) ctx.addIssue({ code: "custom", message: `${d.date}이 두 번 있어요` });
      seen.add(d.date);
    }
    const hasFact = v.days.length > 0 || !!v.admission || !!v.reentry || !!v.notes;
    if (hasFact && v.sources.length === 0)
      ctx.addIssue({ code: "custom", message: "출처 주소가 하나는 있어야 해요(공식 안내 페이지)" });
  });

export type VisitorDay = z.infer<typeof visitorDaySchema>;
export type VisitorSource = z.infer<typeof visitorSourceSchema>;
export type ExhibitionVisitorInfo = z.infer<typeof visitorInfoSchema>;

/** 저장할 모양으로 다듬는다: 날짜순, 빈 글은 null. 내용이 하나도 없으면 null(=모름). */
export function normalizeVisitorInfo(v: ExhibitionVisitorInfo): ExhibitionVisitorInfo | null {
  const days = [...v.days].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
    date: d.date,
    open: d.closed ? null : d.open,
    close: d.closed ? null : d.close,
    lastEntry: d.closed ? null : d.lastEntry,
    closed: d.closed,
    ...(d.note?.trim() ? { note: d.note.trim() } : {}),
  }));
  const admission = v.admission?.trim() || null;
  const reentry = v.reentry?.trim() || null;
  const notes = v.notes?.trim() || null;
  if (days.length === 0 && !admission && !reentry && !notes) return null;
  return { timezone: VISITOR_INFO_TIMEZONE, days, admission, reentry, notes, sources: v.sources, checkedAt: v.checkedAt };
}

/**
 * DB 값 읽기. 모양이 어긋난 값은 null(모름)로 읽는다 — 틀린 시간을 로미가 말하는 것보다 모른다고 하는 게 낫다.
 * 칸이 없으면(0102 적용 전) undefined.
 */
export function readVisitorInfo(raw: unknown): ExhibitionVisitorInfo | null | undefined {
  if (raw === undefined) return undefined;
  if (raw == null) return null;
  const r = visitorInfoSchema.safeParse(raw);
  if (!r.success) {
    console.warn("[visitor-info] 저장된 관람 안내 모양이 어긋나 비워 읽어요", r.error.issues[0]?.message);
    return null;
  }
  return normalizeVisitorInfo(r.data);
}

/** 그 날짜의 운영 시간. 없으면 null(모름 — 휴관이 아니다). */
export function dayOf(info: ExhibitionVisitorInfo | null | undefined, date: string): VisitorDay | null {
  return info?.days.find((d) => d.date === date) ?? null;
}

/** "YYYY-MM-DD" 사이의 날짜들(양 끝 포함). */
export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return out;
  for (let t = s.getTime(); t <= e.getTime() && out.length < 62; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

// --- 관리자 입력: 한 줄에 하루 --------------------------------------------------------------
//
// 입력칸을 줄이려고 운영 시간은 글 한 칸에 하루 한 줄로 적는다(관리자 화면, 데이터 파일 검토용).
//   12-17 10:00-18:00            여는 시각과 닫는 시각
//   12-17 10:00-18:00 마감 17:30  입장 마감이 있으면
//   12-17~12-18 10:00-18:00       며칠을 한 줄로
//   12-19 휴관
// 연도는 행사 시작일의 연도에서 시작하고, 월이 줄면(12월 → 1월) 다음 해로 넘긴다.

const LINE =
  /^(\d{1,2})[-/.](\d{1,2})(?:\s*~\s*(\d{1,2})[-/.](\d{1,2}))?\s+(?:(휴관|휴무|쉼)|(\d{1,2}:\d{2})\s*[-~]\s*(\d{1,2}:\d{2})(?:\s+(?:입장\s*)?마감\s*(\d{1,2}:\d{2}))?)\s*$/;

const pad = (n: string | number) => String(n).padStart(2, "0");
const normTime = (t: string) => {
  const [h, m] = t.split(":");
  return `${pad(h)}:${m}`;
};

export interface ParseDaysResult {
  days: VisitorDay[];
  errors: { line: number; text: string; message: string }[];
}

export function parseDayLines(text: string, startDate: string): ParseDaysResult {
  const year0 = Number(startDate.slice(0, 4));
  const month0 = Number(startDate.slice(5, 7));
  const yearFor = (m: number) => (m < month0 ? year0 + 1 : year0);
  const days: VisitorDay[] = [];
  const errors: ParseDaysResult["errors"] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = LINE.exec(line);
    if (!m) {
      errors.push({ line: i + 1, text: line, message: "\"12-17 10:00-18:00\", \"12-17 10:00-18:00 마감 17:30\", \"12-19 휴관\" 꼴로 적어요" });
      return;
    }
    const [, m1, d1, m2, d2, closedWord, open, close, last] = m;
    const from = `${yearFor(Number(m1))}-${pad(m1)}-${pad(d1)}`;
    const to = m2 ? `${yearFor(Number(m2))}-${pad(m2)}-${pad(d2)}` : from;
    const dates = datesBetween(from, to);
    if (dates.length === 0) {
      errors.push({ line: i + 1, text: line, message: "날짜를 읽지 못했어요" });
      return;
    }
    for (const date of dates) {
      const day: VisitorDay = closedWord
        ? { date, open: null, close: null, lastEntry: null, closed: true }
        : { date, open: normTime(open!), close: normTime(close!), lastEntry: last ? normTime(last) : null, closed: false };
      const ok = visitorDaySchema.safeParse(day);
      if (!ok.success) {
        errors.push({ line: i + 1, text: line, message: ok.error.issues[0]?.message ?? "값이 맞지 않아요" });
        continue;
      }
      if (days.some((d) => d.date === date)) {
        errors.push({ line: i + 1, text: line, message: `${date}이 두 번 있어요` });
        continue;
      }
      days.push(day);
    }
  });
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { days, errors };
}

/** 관리자 입력칸에 다시 채울 글. parseDayLines의 반대. 같은 시간이 이어지는 날은 한 줄로 묶는다. */
export function formatDayLines(days: VisitorDay[]): string {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const key = (d: VisitorDay) => (d.closed ? "휴관" : `${d.open ?? ""}-${d.close ?? ""}${d.lastEntry ? ` 마감 ${d.lastEntry}` : ""}`);
  const md = (date: string) => `${date.slice(5, 7)}-${date.slice(8, 10)}`;
  const next = (date: string) => new Date(new Date(`${date}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  const lines: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && key(sorted[j + 1]) === key(sorted[i]) && sorted[j + 1].date === next(sorted[j].date)) j++;
    // 여는 시각이나 닫는 시각 하나만 아는 날은 한 줄 문법으로 못 적는다. 그대로 남겨 사람이 보게 한다.
    const range = i === j ? md(sorted[i].date) : `${md(sorted[i].date)}~${md(sorted[j].date)}`;
    lines.push(`${range} ${key(sorted[i])}`);
    i = j + 1;
  }
  return lines.join("\n");
}

/** 미리보기와 드라이런용 한 줄(관리자, 로그에만. 로미 문장은 iOS가 만든다). */
export function describeDay(d: VisitorDay): string {
  if (d.closed) return `${d.date} 휴관`;
  const span = `${d.open ?? "?"}~${d.close ?? "?"}`;
  return `${d.date} ${span}${d.lastEntry ? `, 입장 마감 ${d.lastEntry}` : ""}`;
}

/** 행사 기간 중 운영 시간을 확인하지 못한 날(미리보기 경고). */
export function missingDates(info: ExhibitionVisitorInfo | null | undefined, startDate: string, endDate: string): string[] {
  return datesBetween(startDate, endDate).filter((date) => !dayOf(info, date));
}

// --- 데이터 파일(data/visitor-info/<slug>.json) ------------------------------------------------

export const visitorInfoFileSchema = z
  .object({
    version: z.literal(VISITOR_INFO_VERSION),
    slug: z.string().min(2),
    /** 공식 안내에서 운영 시간을 찾았나. false면 visitorInfo를 null로 두고 이유를 적는다. */
    found: z.boolean(),
    reasonIfNotFound: z.string().nullable().optional(),
    visitorInfo: visitorInfoSchema.nullable(),
    /** 사람이 확인할 원문 인용(저장하지 않는다). */
    evidence: z.string().nullable().optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.found && !f.visitorInfo) ctx.addIssue({ code: "custom", message: "found인데 visitorInfo가 없어요" });
    if (!f.found && !f.reasonIfNotFound) ctx.addIssue({ code: "custom", message: "못 찾았으면 이유를 적어요" });
  });
export type VisitorInfoFile = z.infer<typeof visitorInfoFileSchema>;

/** 같은 내용인가(드라이런 비교). checkedAt만 다르면 같다고 본다. */
export function sameVisitorInfo(a: ExhibitionVisitorInfo | null | undefined, b: ExhibitionVisitorInfo | null | undefined): boolean {
  const strip = (v: ExhibitionVisitorInfo | null | undefined) => (v ? JSON.stringify({ ...v, checkedAt: null }) : "null");
  return strip(a) === strip(b);
}

/** 0102 적용 전에 저장하려 하면 던진다. 라우트와 스크립트가 "0102 적용 전"으로 알린다. */
export const VISITOR_INFO_PENDING = "0102 적용 전";
export class VisitorInfoNotReadyError extends Error {
  constructor() {
    super(VISITOR_INFO_PENDING);
    this.name = "VisitorInfoNotReadyError";
  }
}

/** PostgREST가 없는 칸(visitor_info)을 말하는 오류인가. */
export function isMissingVisitorInfoColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /visitor_info/.test(error.message ?? "") && /column|does not exist|schema cache/i.test(error.message ?? "");
}
