import Link from "next/link";
import type { MetricWarning } from "@/lib/admin/fair-metrics";
import type { DevWarning } from "@/lib/admin/dev-progress-load";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { md, type FairCardView, type ScheduleWarning, type StageState, type WeekDeadlines } from "@/lib/admin/fair-schedule";
import type { ApprovalRow } from "@/lib/admin/home-load";
import type { TodayItem } from "@/lib/admin/today";
import { cn } from "@/lib/utils";
import { DecisionCard } from "./decision-card";

// 관리자 홈 v2(2026-12-07 Ted 결정, 시안 Roam-design docs/decisions/assets/2026-12-07_admin-홈-v2.html).
// 순서: 화면 머리 → 경고 줄 → 다가오는 행사(세로 타임라인) → 승인 대기(결정 카드).
// 색은 관리자가 이미 쓰는 토큰(primary, success, destructive, warning, secondary, muted)만 쓴다.
// 왼쪽 가장자리에 붙는 강조 막대는 쓰지 않는다(Ted). 타임라인 점 사이 세로 선만 있다.

/** 화면 머리: 큰 제목, 한 줄 설명, 오른쪽 위 이번 주 마감 막대. */
export function HomeHeader({ week }: { week: WeekDeadlines }) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-3xl font-extrabold">홈</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">다가오는 행사가 어디까지 왔는지 보고, 사람이 정할 일을 승인해요.</p>
      </div>
      <div className="grid gap-1.5 sm:min-w-60 sm:justify-items-end" aria-label="이번 주 마감">
        <strong className="text-xs font-bold">
          이번 주 마감 {week.met} / {week.items.length}
        </strong>
        {week.items.length > 0 && (
          <div className="flex gap-1" aria-hidden>
            {week.items.map((i) => (
              <i
                key={`${i.fairName}:${i.key}`}
                title={`${i.fairName} ${md(i.due)}`}
                className={cn("h-1.5 w-8 rounded-full", i.met ? "bg-primary" : "bg-border")}
              />
            ))}
          </div>
        )}
        <small className="text-xs text-muted-foreground">
          {md(week.from)} ~ {md(week.to)}.{" "}
          {week.next
            ? `다음 마감 ${md(week.next.due)} (${week.next.daysLeft === 0 ? "오늘" : `${week.next.daysLeft}일 남음`})`
            : week.items.length > 0
              ? "이번 주 마감은 다 시작했어요"
              : "이번 주에 드는 마감이 없어요"}
        </small>
      </div>
    </header>
  );
}

/** ① 경고 줄. 늦음(날짜가 지났는데 기록상 시작 안 함, 빨강), 미룸(Ted가 미룬 단계, 회색), 확인(승인 대기). */
export function WarningLine({
  warnings,
  approvals,
  metrics = [],
  dev = [],
}: {
  warnings: ScheduleWarning[];
  approvals: ApprovalRow[];
  /** 나빠짐(지표 화면과 같은 판정 metricWarnings, 2026-12-07 3단계). */
  metrics?: MetricWarning[];
  /** 급한 개발 경고만: 운영 배포 실패, 실행본 뒤처짐(워커 코드 바뀜), 마이그레이션 미적용(2026-12-08 인터뷰 15). */
  dev?: DevWarning[];
}) {
  const waiting = approvals.filter((a) => a.count.state === "ok" && a.count.count > 0);
  if (warnings.length === 0 && waiting.length === 0 && metrics.length === 0 && dev.length === 0) {
    return <p className="text-sm text-muted-foreground">기록으로 판정할 수 있는 단계 중에 늦거나 미룬 곳은 없어요.</p>;
  }
  return (
    <section aria-label="경고" className="grid gap-2">
      {dev.map((d) => (
        <AlertRow key={d.key} level={d.key === "deploy" ? "배포 실패" : d.key === "worker" ? "실행본" : "적용 전"} tone={d.key === "deploy" ? "bad" : "warn"} text={d.text} href={d.href} link={d.link} />
      ))}
      {warnings.map((w) => (
        <AlertRow
          key={`${w.fairId}:${w.stage}`}
          level={w.level === "late" ? "늦음" : "미룸"}
          tone={w.level === "late" ? "bad" : "mute"}
          text={w.text}
          href={w.href}
          link={w.linkLabel}
        />
      ))}
      {metrics.map((m) => (
        <AlertRow key={`${m.fairId}:${m.kind}`} level="나빠짐" tone="bad" text={m.text} href={`/admin/metrics?fair=${encodeURIComponent(m.fairId)}`} link="이 행사 지표로" />
      ))}
      {waiting.map((a) => (
        <AlertRow
          key={a.key}
          level="확인"
          tone="warn"
          text={`${a.label} ${a.count.state === "ok" ? a.count.count : ""}${a.count.state === "ok" && a.count.atLeast ? "+" : ""}건이 승인을 기다려요`}
          href="#approve"
          link="승인 대기로"
        />
      ))}
    </section>
  );
}

const ALERT_TONE = { bad: "text-destructive", warn: "text-warning", mute: "text-muted-foreground" } as const;

function AlertRow({ level, tone, text, href, link }: { level: string; tone: keyof typeof ALERT_TONE; text: string; href: string; link: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <span className={cn("shrink-0 text-xs font-bold", ALERT_TONE[tone])}>{level}</span>
      <p className="min-w-0 flex-1">{text}</p>
      <Link href={href} className="shrink-0 font-bold text-primary hover:underline">
        {link}
      </Link>
    </div>
  );
}

const DOT: Record<StageState, string> = {
  progress: "border-primary bg-primary text-primary-foreground",
  late: "border-destructive bg-destructive text-primary-foreground",
  done: "border-success bg-success/10 text-success",
  planned: "border-border bg-secondary text-muted-foreground",
  unknown: "border-dashed border-border bg-card text-muted-foreground",
  skipped: "border-dashed border-border bg-card text-muted-foreground",
  deferred: "border-dashed border-border bg-secondary text-muted-foreground",
};

const STATUS_TONE: Record<StageState, string> = {
  progress: "text-primary",
  late: "font-bold text-destructive",
  done: "text-success",
  planned: "text-muted-foreground",
  unknown: "text-muted-foreground",
  skipped: "text-muted-foreground",
  deferred: "font-semibold text-muted-foreground",
};

function FairTimeline({ fair }: { fair: FairCardView }) {
  return (
    <Card className="grid gap-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <span className="text-xl font-extrabold tabular text-primary">{fair.dday}</span>
          <h3 className="mt-0.5 truncate text-base font-bold" title={fair.name}>
            {fair.name}
          </h3>
          <p className="text-xs text-muted-foreground">
            {fair.startDate === fair.endDate ? md(fair.startDate) : `${md(fair.startDate)} ~ ${md(fair.endDate)}`}
            {fair.venue && `, ${fair.venue}`}
          </p>
        </div>
        <div className="grid shrink-0 gap-0.5 text-right">
          <small className="text-xs text-muted-foreground">지도 연 사람</small>
          <strong className={cn("font-extrabold tabular", fair.mapOpen === null ? "text-sm text-muted-foreground" : "text-xl")}>
            {fair.mapOpen ?? "기록 없음"}
          </strong>
          <small className="text-xs text-muted-foreground">{fair.phase === "before" ? "개막 전" : "기간 중"}</small>
        </div>
      </div>
      <ol className="grid">
        {fair.stages.map((s, i) => {
          const body = (
            <>
              <span
                className={cn("relative z-10 grid size-5.5 place-items-center rounded-full border-2 text-xs font-bold", DOT[s.state])}
                aria-hidden
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <b className="block text-sm">{s.label}</b>
                <small className="block truncate text-xs text-muted-foreground" title={s.detail}>
                  {s.detail}
                </small>
              </div>
              <span className={cn("whitespace-nowrap text-xs", STATUS_TONE[s.state])}>{s.status}</span>
            </>
          );
          const cls = "grid grid-cols-[1.375rem_1fr_auto] items-start gap-2.5 pb-3";
          return (
            <li key={s.key} className="relative">
              {/* 점과 점을 잇는 타임라인 선. 카드 가장자리 강조 막대가 아니다. */}
              {i < fair.stages.length - 1 && <span className="absolute bottom-0 left-2.5 top-5.5 w-0.5 bg-border" aria-hidden />}
              {s.href ? (
                <Link href={s.href} className={cn(cls, "-mx-1.5 rounded-md px-1.5 hover:bg-secondary")}>
                  {body}
                </Link>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** ② 다가오는 행사. 끝나지 않은 행사를 개막일 순으로, 카드마다 세로 타임라인(2026-12-07 Ted, 변형 2). */
export function UpcomingFairCards({ fairs, cardNewsError }: { fairs: FairCardView[]; cardNewsError: string | null }) {
  return (
    <section className="grid gap-3" aria-labelledby="home-fairs-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="home-fairs-title" className="text-lg font-extrabold">
          다가오는 행사
        </h2>
        <p className="text-xs text-muted-foreground">D-21 연락, D-14 카드뉴스, D-7 배치도와 서비스, 개막, 끝난 뒤</p>
      </div>
      {cardNewsError && <p className="text-xs text-muted-foreground">카드뉴스 편을 읽지 못해서 D-14는 기록 없음으로 보여요.</p>}
      {fairs.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
          끝나지 않은 행사가 없어요.
        </p>
      ) : (
        <ul className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
          {fairs.map((f) => (
            <li key={f.id}>
              <FairTimeline fair={f} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** ③ 승인 대기. 지금 관리자에 있는 대기 화면만 결정 카드로. 0건과 못 센 곳은 아래 한 줄로 접는다. */
export function ApprovalQueue({ approvals, others }: { approvals: ApprovalRow[]; others: TodayItem[] }) {
  const open = approvals.filter((a) => a.count.state === "ok" && a.count.count > 0);
  const empty = approvals.filter((a) => a.count.state === "ok" && a.count.count === 0);
  const unknown = approvals.filter((a) => a.count.state === "unavailable");
  return (
    <section id="approve" className="grid scroll-mt-6 gap-3" aria-labelledby="home-approvals-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="home-approvals-title" className="text-lg font-extrabold">
          승인 대기 {open.length > 0 && <span className="tabular text-primary">{open.length}</span>}
        </h2>
        <p className="text-xs text-muted-foreground">카드를 누르면 결정 창이 열려요. 결정은 그 화면에서 해요</p>
      </div>
      {open.length > 0 ? (
        <ul className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {open.map((a) => (
            <li key={a.key}>
              <DecisionCard row={a} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed border-border px-6 py-8 text-center text-sm text-muted-foreground">
          지금은 기다리는 결정이 없어요.
        </p>
      )}
      <QuietLinks title="대기 없음" rows={empty.map((a) => ({ key: a.key, label: a.label, href: a.href }))} />
      <QuietLinks
        title="아직 못 셈"
        rows={unknown.map((a) => ({
          key: a.key,
          label: `${a.label}(${a.count.state === "unavailable" ? a.count.reason : ""})`,
          href: a.href,
        }))}
      />
      <QuietLinks
        title="그 밖에 볼 것"
        rows={others.map((i) => ({
          key: i.key,
          label: `${i.label} ${i.count.state === "ok" ? `${i.count.count}${i.count.atLeast ? "+" : ""}` : ""}`.trim(),
          href: i.href,
        }))}
      />
      <Link href="/admin/overview" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
        전체 개요에서 지표와 행사 포트폴리오 보기
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}

function QuietLinks({ title, rows }: { title: string; rows: { key: string; label: string; href: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-1 gap-y-1 text-sm text-muted-foreground">
      <span className="font-semibold">{title}:</span>
      {rows.map((r, i) => (
        <span key={r.key}>
          <Link href={r.href} className="underline-offset-2 hover:underline">
            {r.label}
          </Link>
          {i < rows.length - 1 && ","}
        </span>
      ))}
    </p>
  );
}
