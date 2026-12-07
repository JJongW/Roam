// 관리자 > 행사 데이터 준비표(2026-12-07 시안 A). 순수 계산, I/O 없음(fair-data-load.ts가 읽어 넘긴다).
//
// D-7 판정은 홈 행사 카드와 같은 함수(fair-schedule.ts buildFairCards의 "D-7 배치도와 서비스" 단계,
// today.ts readinessNext)로 정한다. 두 화면이 다르게 말하지 않게 여기서 새 기준을 만들지 않는다.
// 숫자는 기록만 쓴다. 못 읽었으면 0이 아니라 "기록 없음"이다.
import {
  addDaysISO,
  buildFairCards,
  daysBetweenISO,
  FLOORPLAN_NOT_RELEASED,
  md,
  PUBLISHED_FLOORPLANS,
  STAGE_OFFSET,
} from "./fair-schedule";
import { READINESS_NOTE, readinessNext } from "./today";

/** 끝난 행사를 이만큼 지난 것까지 흐리게 아래에 둔다. */
export const ENDED_LOOKBACK_DAYS = 30;
/** 레포 파일에만 있는(행사 등록 전) 행사는 이만큼 안에 시작하는 것만 본다(홈 다가오는 박람회와 같다). */
export const FILE_ONLY_WINDOW_DAYS = 60;

export type Tone = "ok" | "warn" | "bad" | "off";

export interface FairDataInput {
  /** 운영에 있으면 id, 레포 파일에만 있으면 null(행사 등록 전). */
  id: string | null;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  /** FLOORPLANS에 등록됐나. */
  floorplan: boolean;
  /** 출전 부스 수. 못 읽었으면 null. */
  booths: number | null;
  /** 연락 보드 줄 수(그 행사의 참가). 못 읽었으면 null. */
  board: number | null;
  /** 레포 brands.v1 파일의 브랜드 수. 파일이 없으면 null. */
  brandFile: number | null;
  /** 태그 검토에서 안 본 것이 남은 브랜드 수. 못 읽었으면 null. */
  tagsLeft: number | null;
  /** 초안 검수 대기(사람이 볼 초안). 못 읽었으면 null. */
  drafts: number | null;
  /** 대조 검수 대기. 못 읽었으면 null. */
  verify: number | null;
  /** 인입: 레포에 있는 파일 종류와 올리면 바뀌는 파일 종류. 레포를 못 읽었으면 null. */
  intake: { files: string[]; pending: string[] } | null;
}

export interface Cell {
  /** 큰 글자. */
  value: string;
  sub: string | null;
  tone: Tone | null;
  /** 누르면 갈 작업 화면. 행사 등록 전이면 없을 수 있다. */
  href: string | null;
}

export interface FairDataRow {
  id: string | null;
  slug: string;
  name: string;
  /** "12-17, 코엑스 C홀, D-10" 같은 한 줄. */
  meta: string;
  ended: boolean;
  /** D-7 판정. */
  verdict: { label: string; tone: Tone; sub: string; due: string };
  floorplan: Cell;
  booths: Cell;
  brands: Cell;
  tags: Cell;
  review: Cell;
  intake: Cell;
}

const NONE = "기록 없음";
const day10 = (s: string) => s.slice(0, 10);

function ddayText(start: string, end: string, today: string): string {
  if (end < today) return "끝남";
  const d = daysBetweenISO(today, start);
  if (d > 0) return `D-${d}`;
  if (d === 0) return "D-day";
  return `${daysBetweenISO(start, today) + 1}일째`;
}

function verdictOf(f: FairDataInput, today: string, ended: boolean): FairDataRow["verdict"] {
  const due = addDaysISO(day10(f.startDate), -STAGE_OFFSET.service);
  const brands = f.board === null ? null : { count: f.board, fromFile: false };
  const registered = f.id !== null;
  const next = readinessNext({
    registered,
    floorplan: f.floorplan,
    brands: registered ? brands : f.brandFile === null ? null : { count: f.brandFile, fromFile: true },
    booths: registered ? (f.booths ?? 0) : 0,
  });
  if (ended) return { label: next === "ready" ? "준비됨" : READINESS_NOTE[next], tone: next === "ready" ? "ok" : "off", sub: "끝난 뒤", due };

  const published = !f.floorplan ? PUBLISHED_FLOORPLANS[f.slug] : undefined;
  const late = daysBetweenISO(due, today) > 0;
  const lateSub = late ? `${md(due)} 마감, ${daysBetweenISO(due, today)}일 지남` : `${md(due)} 마감`;
  // 배치도는 나왔는데 Roam에 없음: D-7 전이라도 주황, 지났으면 빨강(2026-12-07 헤더).
  if (published) return { label: "배치도 나옴, 안 넣음", tone: late ? "bad" : "warn", sub: lateSub, due };
  if (!registered) return { label: READINESS_NOTE[next], tone: late ? "bad" : "warn", sub: lateSub, due };

  // 운영 행사는 홈 행사 카드의 D-7 단계를 그대로 쓴다.
  const card = buildFairCards(
    [
      {
        id: f.id!,
        slug: f.slug,
        name: f.name,
        startDate: f.startDate,
        endDate: f.endDate,
        contact: null,
        cardNews: null,
        service: { floorplan: f.floorplan, booths: f.booths, brands: f.board },
        mapOpen: null,
      },
    ],
    today,
  )[0];
  const stage = card?.stages.find((s) => s.key === "service");
  if (!stage) return { label: NONE, tone: "off", sub: lateSub, due };
  if (stage.state === "done") return { label: "준비됨", tone: "ok", sub: stage.detail, due };
  if (stage.state === "deferred") return { label: "미룸", tone: "off", sub: stage.deferral?.resumeWhen ?? stage.detail, due };
  if (stage.state === "unknown") return { label: NONE, tone: "off", sub: stage.detail, due };
  return { label: READINESS_NOTE[next], tone: stage.state === "late" ? "bad" : "warn", sub: lateSub, due };
}

const num = (n: number | null, href: string | null, sub: string | null = null, tone: Tone | null = null): Cell =>
  n === null ? { value: NONE, sub, tone: "off", href } : { value: String(n), sub, tone, href };

export function buildFairDataRow(f: FairDataInput, today: string): FairDataRow {
  const start = day10(f.startDate);
  const end = day10(f.endDate || f.startDate);
  const ended = end < today;
  const registered = f.id !== null;
  const notYet: Cell = { value: "행사 등록 전", sub: null, tone: "off", href: null };

  const published = PUBLISHED_FLOORPLANS[f.slug];
  const notReleased = FLOORPLAN_NOT_RELEASED[f.slug];
  const floorplan: Cell = f.floorplan
    ? { value: "있음", sub: null, tone: "ok", href: registered ? "/admin/exhibitions" : null }
    : published
      ? { value: `공식 ${md(published.publishedOn)}`, sub: "Roam엔 없음", tone: "warn", href: registered ? "/admin/exhibitions" : null }
      : notReleased
        ? { value: "안 나옴", sub: notReleased.reason, tone: "off", href: null }
        : { value: "없음", sub: null, tone: ended ? "off" : "bad", href: registered ? "/admin/exhibitions" : null };

  let brands: Cell;
  if (!registered) {
    brands = f.brandFile === null ? notYet : { value: `파일 ${f.brandFile}곳`, sub: "행사 등록 전", tone: "off", href: "/admin/intake" };
  } else if (f.board !== null && f.brandFile !== null) {
    const diff = Math.abs(f.brandFile - f.board);
    brands = {
      value: `${f.board} / ${f.brandFile}`,
      sub: diff === 0 ? "보드와 파일 같음" : `보드와 파일 ${diff}곳 차이`,
      tone: diff === 0 ? "ok" : "warn",
      href: "/admin/brands/links",
    };
  } else if (f.board !== null) {
    brands = { value: `보드 ${f.board}`, sub: "파일 기록 없음", tone: null, href: "/admin/brands/links" };
  } else {
    brands = { value: NONE, sub: null, tone: "off", href: "/admin/brands/links" };
  }

  const reviewTotal = f.drafts === null || f.verify === null ? null : f.drafts + f.verify;
  const review: Cell = !registered
    ? notYet
    : reviewTotal === null
      ? { value: NONE, sub: null, tone: "off", href: "/admin/enrichment" }
      : { value: String(reviewTotal), sub: `초안 ${f.drafts}, 대조 ${f.verify}`, tone: reviewTotal > 0 ? "warn" : null, href: "/admin/enrichment" };

  let intake: Cell;
  if (!f.intake) intake = { value: NONE, sub: "레포 파일을 못 읽었어요", tone: "off", href: "/admin/intake" };
  else if (f.intake.pending.length > 0) intake = { value: `대기 ${f.intake.pending.length}`, sub: f.intake.pending.join(", "), tone: "warn", href: "/admin/intake" };
  else if (f.intake.files.length > 0) intake = { value: "반영", sub: f.intake.files.join(", "), tone: "ok", href: "/admin/intake" };
  else intake = { value: "파일 없음", sub: null, tone: "off", href: "/admin/intake" };

  return {
    id: f.id,
    slug: f.slug,
    name: f.name,
    meta: [start === end ? md(start) : `${md(start)} ~ ${md(end)}`, f.venue, ddayText(start, end, today)].filter(Boolean).join(", "),
    ended,
    verdict: verdictOf(f, today, ended),
    floorplan,
    booths: registered ? num(f.booths, "/admin/booths") : notYet,
    brands,
    tags: registered ? num(f.tagsLeft, "/admin/tags/review", null, f.tagsLeft ? "warn" : null) : notYet,
    review,
    intake,
  };
}

/** 안 끝난 행사는 개막 순, 끝난 행사는 흐리게 아래로(최근 끝난 것 먼저). */
export function buildFairDataRows(fairs: FairDataInput[], today: string): FairDataRow[] {
  const rows = fairs.map((f) => buildFairDataRow(f, today));
  const live = rows.filter((r) => !r.ended);
  const ended = rows.filter((r) => r.ended);
  const startOf = new Map(fairs.map((f) => [f.slug, day10(f.startDate)]));
  live.sort((a, b) => startOf.get(a.slug)!.localeCompare(startOf.get(b.slug)!) || a.name.localeCompare(b.name));
  ended.sort((a, b) => startOf.get(b.slug)!.localeCompare(startOf.get(a.slug)!) || a.name.localeCompare(b.name));
  return [...live, ...ended];
}

/** 화면 머리: D-7 마감이 오늘부터 7일 안이거나 지났는데 아직 준비 안 된 행사(미룸, 준비됨은 뺀다). */
export function d7Pending(rows: FairDataRow[], today: string): { name: string; due: string }[] {
  const to = addDaysISO(today, 6);
  return rows
    .filter((r) => !r.ended && r.verdict.label !== "준비됨" && r.verdict.label !== "미룸" && r.verdict.due <= to)
    .map((r) => ({ name: r.name, due: r.verdict.due }))
    .sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
}

/** 끝난 행사를 표에 남길까. */
export function keepEnded(endDate: string, today: string): boolean {
  return day10(endDate) >= addDaysISO(today, -ENDED_LOOKBACK_DAYS);
}
