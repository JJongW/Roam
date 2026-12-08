import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { ScheduleWarning } from "@/lib/admin/fair-schedule";
import {
  EPISODE_STATE_LABEL,
  kstDay,
  kstTime,
  mmdd,
  shiftMonth,
  type CalendarDay,
  type CalendarItem,
  type CalendarShow,
  type PerfRow,
  type StepRow,
} from "@/lib/card-news/calendar";
import { cn } from "@/lib/utils";

// 관리자 > 콘텐츠(2026-12-07 PRD 인터뷰 10, 시안 A 게시 달력).
// 시안: Roam-design docs/decisions/assets/2026-12-07_admin-콘텐츠-비교.html 시안 A. 시안의 예시 숫자는 쓰지 않는다.
// 색은 관리자가 쓰는 토큰(primary, success, destructive, warning, secondary, muted)만. 왼쪽 세로 강조 막대는 쓰지 않는다.

export function contentHref(q: { month: string; show: CalendarShow; ep?: string | null }): string {
  const p = new URLSearchParams({ month: q.month });
  if (q.show !== "all") p.set("show", q.show);
  if (q.ep) p.set("ep", q.ep);
  return `/admin/content?${p.toString()}`;
}

/** 화면 머리: 제목, 한 줄 설명, 오른쪽 위 이번 주 게시 막대(편 날짜 기준). */
export function ContentHeader({ week }: { week: { from: string; to: string; total: number; posted: number } }) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-3xl font-extrabold">콘텐츠</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          행사 일정에 맞춰 카드뉴스와 아티클을 언제 올릴지 보고, 게시를 승인하고, 올린 뒤 성과를 봐요.
        </p>
      </div>
      <div className="grid gap-1.5 sm:min-w-60 sm:justify-items-end" aria-label="이번 주 게시">
        <strong className="text-xs font-bold">
          이번 주 게시 {week.posted} / {week.total}
        </strong>
        {week.total > 0 && (
          <div className="flex gap-1" aria-hidden>
            {Array.from({ length: Math.min(week.total, 12) }, (_, i) => (
              <i key={i} className={cn("h-1.5 w-7 rounded-full", i < week.posted ? "bg-primary" : "bg-border")} />
            ))}
          </div>
        )}
        <small className="text-xs text-muted-foreground">
          {mmdd(week.from)} ~ {mmdd(week.to)}, {week.total > 0 ? "편 날짜 기준" : "이 기간에 날짜가 있는 편 기록 없음"}
        </small>
      </div>
    </header>
  );
}

/** 경고 줄. 홈과 같은 D-14 판정에서 카드뉴스 줄만. */
export function ContentWarnings({ warnings }: { warnings: ScheduleWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <section aria-label="경고" className="grid gap-2">
      {warnings.map((w) => (
        <div key={`${w.fairId}:${w.stage}`} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className={cn("shrink-0 text-xs font-bold", w.level === "late" ? "text-destructive" : "text-muted-foreground")}>
            {w.level === "late" ? "늦음" : "미룸"}
          </span>
          <p className="min-w-0 flex-1">{w.text}</p>
        </div>
      ))}
    </section>
  );
}

const SHOW_LABEL: Record<Exclude<CalendarShow, "all">, string> = { card: "카드뉴스", article: "아티클", schedule: "행사 일정만" };

/** 달 넘기기, 보기 거르기(카드뉴스, 아티클, 행사 일정만), 범례. 거르기는 다시 누르면 풀린다. */
export function CalendarFilters({ month, show }: { month: string; show: CalendarShow }) {
  const chip = "rounded-full border border-border px-3 py-1 text-xs";
  const [y, m] = month.split("-").map(Number);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Link href={contentHref({ month: shiftMonth(month, -1), show })} aria-label="지난달" className="rounded-full p-1 text-muted-foreground hover:bg-secondary">
        <ChevronLeft className="size-4" />
      </Link>
      <span className={cn(chip, "border-foreground bg-foreground font-semibold text-background")}>
        {y}년 {m}월
      </span>
      <Link href={contentHref({ month: shiftMonth(month, 1), show })} aria-label="다음 달" className="rounded-full p-1 text-muted-foreground hover:bg-secondary">
        <ChevronRight className="size-4" />
      </Link>
      {(Object.keys(SHOW_LABEL) as Exclude<CalendarShow, "all">[]).map((k) => (
        <Link
          key={k}
          href={contentHref({ month, show: show === k ? "all" : k })}
          aria-pressed={show === k}
          className={cn(chip, show === k ? "border-foreground bg-foreground font-semibold text-background" : "bg-card hover:bg-secondary")}
        >
          {SHOW_LABEL[k]}
        </Link>
      ))}
      <div className="ml-auto flex flex-wrap gap-3 text-xs text-muted-foreground">
        <Legend className="bg-success/15">올림</Legend>
        <Legend className="bg-primary">승인 대기</Legend>
        <Legend className="bg-primary/15">승인함</Legend>
        <Legend className="border border-dashed border-muted-foreground">제안</Legend>
        <Legend className="bg-warning/15">아티클</Legend>
        <Legend className="bg-destructive/15">날짜 지남</Legend>
      </div>
    </div>
  );
}

function Legend({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <i className={cn("inline-block size-2.5 rounded-sm", className)} />
      {children}
    </span>
  );
}

const MS_DOT = { d14: "bg-warning", d7: "bg-success", open: "bg-primary" } as const;
const MS_LABEL = { d14: "D-14", d7: "D-7", open: "개막" } as const;

const EP_TONE: Record<string, string> = {
  posted: "bg-success/10 text-success",
  waiting: "bg-primary text-primary-foreground",
  approved: "bg-primary/10 text-primary",
  proposed: "border border-dashed border-border bg-card text-muted-foreground",
};

function itemNode(it: CalendarItem, q: { month: string; show: CalendarShow }, selected: string | null) {
  if (it.kind === "milestone") {
    return (
      <div key={`ms:${it.type}`} className={cn("flex items-start gap-1 text-[10px] font-bold", it.type === "open" ? "text-primary" : "text-muted-foreground")}>
        <i className={cn("mt-1 inline-block size-1.5 shrink-0 rounded-full", MS_DOT[it.type])} />
        <span>
          {it.names.join(", ")} {MS_LABEL[it.type]}
        </span>
      </div>
    );
  }
  if (it.kind === "article") {
    return (
      <Link key={`ar:${it.id}`} href={`/admin/articles/${it.id}`} className="grid gap-0.5 rounded-md bg-warning/10 px-1.5 py-1 text-[11px] leading-tight text-warning hover:underline">
        <b>아티클 {it.note}</b>
        <span className="truncate" title={it.title}>
          {it.title}
        </span>
      </Link>
    );
  }
  const late = it.late;
  return (
    <Link
      key={`ep:${it.id}`}
      href={contentHref({ ...q, ep: it.id })}
      aria-current={selected === it.id ? "true" : undefined}
      title={`${it.fairName} ${it.no}편, ${it.title}`}
      className={cn(
        "grid gap-0.5 rounded-md px-1.5 py-1 text-[11px] leading-tight",
        late ? cn("bg-destructive/10 text-destructive", it.state === "proposed" && "border border-dashed border-destructive/50") : EP_TONE[it.state],
        selected === it.id && "ring-2 ring-primary ring-offset-1 ring-offset-card",
      )}
    >
      <b className="truncate">
        {it.fairName} {it.no}편
      </b>
      <span className="truncate">
        {it.time}
        {it.slides ? `, ${it.slides}장` : ""}
        {it.state !== "posted" && `, ${EPISODE_STATE_LABEL[it.state]}`}
      </span>
    </Link>
  );
}

/** 월요일부터 시작하는 달 달력. 같은 날 여러 편은 막지 않고 시각 순으로 나란히 둔다. */
export function ContentCalendar({
  days,
  month,
  show,
  selectedId,
}: {
  days: CalendarDay[][];
  month: string;
  show: CalendarShow;
  selectedId: string | null;
}) {
  const selectedDay = selectedId ? days.flat().find((d) => d.items.some((i) => i.kind === "episode" && i.id === selectedId))?.date : undefined;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <div className="min-w-[640px]" role="grid" aria-label={`${month} 게시 달력`}>
        <div className="grid grid-cols-7 bg-secondary text-[11px] font-bold text-muted-foreground" role="row">
          {["월", "화", "수", "목", "금", "토", "일"].map((d) => (
            <span key={d} className="px-2 py-2" role="columnheader">
              {d}
            </span>
          ))}
        </div>
        {days.map((w) => (
          <div key={w[0].date} className="grid grid-cols-7 border-t border-border" role="row">
            {w.map((d, i) => (
              <div
                key={d.date}
                role="gridcell"
                className={cn(
                  "flex min-h-28 min-w-0 flex-col gap-1 p-1.5",
                  i > 0 && "border-l border-border",
                  d.today && "bg-primary/5",
                  !d.inMonth && "bg-secondary/40",
                  selectedDay === d.date && "outline outline-2 -outline-offset-2 outline-primary",
                )}
              >
                <span className={cn("text-[11px] font-bold", d.today ? "text-primary" : "text-muted-foreground")}>
                  {mmdd(d.date)}
                  {d.today && " 오늘"}
                </span>
                {d.items.map((it) => itemNode(it, { month, show }, selectedId))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const STEP_DOT: Record<StepRow["state"], string> = {
  done: "border-success bg-success",
  fail: "border-destructive bg-destructive",
  now: "border-[5px] border-primary",
  gap: "border-border",
  todo: "border-border",
};
const STEP_TEXT: Record<StepRow["state"], string> = {
  done: "text-success",
  fail: "font-bold text-destructive",
  now: "font-bold text-primary",
  gap: "text-warning",
  todo: "text-muted-foreground",
};

/** 회차 단계와 어디에 기록이 남나. */
export function EpisodeSteps({ name, steps, checkError }: { name: string; steps: StepRow[]; checkError?: string | null }) {
  return (
    <Card className="grid gap-3 p-5" aria-label="회차 단계">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold">{name} 단계</h2>
        <span className="text-xs text-muted-foreground">어디에 기록이 남나</span>
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.label} className={cn("grid grid-cols-[20px_1fr_auto] items-center gap-x-2 py-1.5 text-xs", i > 0 && "border-t border-border")}>
            <span className={cn("size-4 rounded-full border-2", STEP_DOT[s.state])} />
            <span>{s.label}</span>
            <span className={cn("text-right text-[11px]", STEP_TEXT[s.state])}>{s.status}</span>
            {s.note && <span className="col-start-2 col-end-4 text-[11px] text-muted-foreground">{s.note}</span>}
          </li>
        ))}
      </ol>
      {checkError ? (
        <p className="text-[11px] text-muted-foreground">검사 기록을 읽지 못해 검사 칸은 기록 없음으로 보여요. 마이그레이션 0092를 적용했는지 확인해 주세요.</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          드라이런, 허락 문, 미리보기는 ig:publish가 남기고, 윤문, 문구 검사, 브랜드 검토는 npm run card-news:check로 들어와요.
        </p>
      )}
    </Card>
  );
}

/** 게시된 회차 성과 칸 하나에 보일 숫자(0088 마지막 읽기). */
export interface PerfNumbers {
  reach: number | null;
  saved: number | null;
  follows: number | null;
  ageHours: number;
}

const noRecord = <span className="text-muted-foreground">기록 없음</span>;
const cell = (n: number | null | undefined) => (typeof n === "number" ? n : noRecord);

/** 게시된 회차 성과. 도달, 저장, 팔로우는 이은 게시물의 마지막 읽기(지표 > 인스타와 같은 표). 게시물과 잇지 않은 편은 기록 없음. */
export function PerfTable({ rows, numbers, readError }: { rows: PerfRow[]; numbers: Map<string, PerfNumbers>; readError?: string | null }) {
  return (
    <section aria-label="게시된 회차 성과" className="grid gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold">게시된 회차 성과</h2>
        <span className="text-xs text-muted-foreground">
          {readError ? "인스타 기록을 읽지 못했어요. 마이그레이션 0088을 적용했는지 확인해 주세요" : "매일 13시 30분에 읽은 마지막 숫자예요. 24시간과 7일 값은 "}
          {!readError && (
            <Link href="/admin/metrics?tab=instagram" className="font-semibold text-primary hover:underline">
              지표 인스타
            </Link>
          )}
          {!readError && "에서 봐요"}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">올린 편 기록 없음</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[860px] text-xs">
            <thead className="bg-secondary text-[11px] font-bold text-muted-foreground">
              <tr>
                {["회차", "올린 시각", "도달", "저장", "팔로우", "행사 연결", ""].map((h, i) => (
                  <th key={i} scope="col" className="px-4 py-2.5 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border align-middle">
                  <td className="px-4 py-2.5">
                    <b className="block">{r.label}</b>
                    <small className="text-muted-foreground">
                      {r.title}
                      {r.slides ? `, ${r.slides}장` : ""}
                    </small>
                  </td>
                  <td className="px-4 py-2.5 tabular">{r.postedAt ? `${mmdd(kstDay(r.postedAt))} ${kstTime(r.postedAt)}` : "기록 없음"}</td>
                  {(() => {
                    const n = r.mediaId ? numbers.get(r.mediaId) : undefined;
                    return (
                      <>
                        <td className="px-4 py-2.5 tabular">
                          {cell(n?.reach)}
                          {n && <small className="ml-1 text-muted-foreground">(게시 {n.ageHours}시간)</small>}
                        </td>
                        <td className="px-4 py-2.5 tabular">{cell(n?.saved)}</td>
                        <td className="px-4 py-2.5 tabular">{cell(n?.follows)}</td>
                      </>
                    );
                  })()}
                  <td className="px-4 py-2.5">{r.fairLink ?? <span className="text-muted-foreground">연결 기록 없음</span>}</td>
                  <td className="px-4 py-2.5">
                    <span className="text-muted-foreground">{r.note}</span>
                    {r.permalink && (
                      <a href={r.permalink} target="_blank" rel="noreferrer" className="ml-2 font-semibold text-primary hover:underline">
                        인스타에서 보기
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
