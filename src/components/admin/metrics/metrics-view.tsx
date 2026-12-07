import Link from "next/link";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { MARKER_COLOR, PHASE_LABEL, pct, phaseOn, ratio, stageText, WARN_HEART_DROP, WARN_MAP_FAIL_RATE, WARN_MIN_MAP_ATTEMPTS, WARN_MIN_MAP_PEOPLE, type FairPhaseKind, type MetricWarning } from "@/lib/admin/fair-metrics";
import type { AppUsageDay, FairMetricsView } from "@/lib/admin/metrics-load";
import type { Funnel } from "@/lib/brands/board";
import type { SurveySummary } from "@/lib/survey/aggregate";
import type { Exhibition } from "@/lib/types";
import { MapOpenChart } from "./map-open-chart";
import { BoothRank } from "./booth-rank";

/**
 * 지표(시안 A 행사 하나를 깊게, 2026-12-07 Ted PRD 인터뷰 4, 8).
 * 시안의 예시 숫자는 쓰지 않는다. 기록이 없으면 "기록 없음", 모으지 않는 값은 "수집 필요".
 */

export const METRIC_TABS = [
  { key: "usage", label: "앱 사용" },
  { key: "fair", label: "행사별" },
  { key: "instagram", label: "인스타" },
  { key: "contact", label: "브랜드 연락" },
  { key: "survey", label: "설문" },
] as const;
export type MetricTab = (typeof METRIC_TABS)[number]["key"];

const md = (d: string) => `${d.slice(5, 7)}-${d.slice(8, 10)}`;
const PHASES: FairPhaseKind[] = ["before", "during", "after"];

/** 제목 아래 줄(기간, 장소, 단계). 머리는 다른 행사 화면과 같은 AdminFairHeader를 쓴다. */
export function FairDatesLine({ fair, today }: { fair: Exhibition; today: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      {md(fair.startDate)} ~ {md(fair.endDate || fair.startDate)}
      {fair.venue && `, ${fair.venue}`}. {stageText(fair, today)}
    </p>
  );
}

/** 오른쪽 단계 막대(개막 전, 기간 중, 끝난 뒤). */
export function PhaseBar({ fair, today }: { fair: Exhibition | undefined; today: string }) {
  const phase = fair ? phaseOn(fair, today) : null;
  return (
    <>
      {phase && (
        <div className="shrink-0 space-y-1 sm:text-right" aria-label={`지금 단계: ${PHASE_LABEL[phase]}`}>
          <p className="text-sm font-bold">{PHASE_LABEL[phase]}</p>
          <div className="flex gap-1 sm:justify-end">
            {PHASES.map((p) => (
              <span key={p} className={cn("h-1 w-14 rounded-full", PHASES.indexOf(p) <= PHASES.indexOf(phase) ? "bg-primary" : "bg-secondary")} />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">개막 전, 기간 중, 끝난 뒤</p>
        </div>
      )}
    </>
  );
}

export function MetricWarningRows({ warnings }: { warnings: MetricWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <section aria-label="나빠짐" className="grid gap-2">
      {warnings.map((w) => (
        <div key={w.kind} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className="shrink-0 text-xs font-bold text-destructive">나빠짐</span>
          <p className="min-w-0 flex-1">{w.text}</p>
        </div>
      ))}
    </section>
  );
}

export function MetricTabs({ active, fair }: { active: MetricTab; fair?: string }) {
  return (
    <nav aria-label="지표 탭" className="flex gap-1 overflow-x-auto border-b border-border">
      {METRIC_TABS.map((t) => (
        <Link
          key={t.key}
          href={`/admin/metrics?tab=${t.key}${fair ? `&fair=${encodeURIComponent(fair)}` : ""}`}
          aria-current={active === t.key ? "page" : undefined}
          className={cn(
            "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm",
            active === t.key ? "border-primary font-bold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

function Formula({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-secondary px-3 py-2 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

function Missing({ text }: { text: string }) {
  return <span className="rounded-md border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground">{text}</span>;
}

function num(n: number, error: boolean) {
  return error || n === 0 ? null : n;
}

/** 행사별 탭(시안 A): 핵심 지표와 하위 지표 셋 → 날짜별 추이와 퍼널 → 분석(준비 중)과 부스 순위. */
export function FairTab({ view }: { view: FairMetricsView }) {
  const { during, comparison: cmp, eventsError } = view;
  const f = during.funnel;
  const mapOpen = num(f.mapOpen, eventsError);
  // 둘 다 0이면 비교할 기록이 없다(+0명으로 보이지 않게).
  const comparable = cmp && (cmp.cur.funnel.mapOpen > 0 || cmp.prev.funnel.mapOpen > 0) ? cmp : null;
  const diff = comparable ? comparable.cur.funnel.mapOpen - comparable.prev.funnel.mapOpen : null;
  const before = phaseOn(view.fair, view.today) === "before";

  return (
    <div className="grid gap-5">
      {eventsError && (
        <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">앱 기록을 읽지 못했어요. 숫자는 기록 없음으로 둬요.</p>
      )}

      <Card className="grid gap-0 p-0 md:grid-cols-[1.4fr_1fr_1fr_1fr] md:divide-x divide-border">
        <div className="grid content-start gap-2 p-5">
          <span className="w-fit rounded-md bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">핵심 지표</span>
          <p className="text-sm font-bold">행사에서 지도를 연 사람</p>
          <p className="text-4xl font-extrabold tabular-nums">
            {mapOpen ?? <span className="text-2xl text-muted-foreground">기록 없음</span>}
            {mapOpen !== null && <span className="ml-1 text-sm font-semibold text-muted-foreground">명</span>}
          </p>
          <p className="text-xs font-semibold">
            {comparable && diff !== null ? (
              <span className={diff >= 0 ? "text-success" : "text-destructive"}>
                직전 행사 {comparable.prevName}보다 {diff >= 0 ? "+" : ""}
                {diff}명(개막 후 {comparable.days}일 기준, {comparable.cur.funnel.mapOpen} 대 {comparable.prev.funnel.mapOpen})
              </span>
            ) : (
              <span className="text-muted-foreground">
                {before
                  ? "개막 전이라 직전 행사와 비교하지 않아요"
                  : cmp
                    ? `직전 행사와 비교할 기록 없음(직전 행사: ${cmp.prevName})`
                    : view.prevName
                      ? "직전 행사 기록을 읽지 못했어요"
                      : "비교할 직전 행사가 없어요"}
              </span>
            )}
          </p>
          <Formula>이 행사 기간 중 지도 열기(map_load_result)를 보낸 기기 수. 성공과 실패 모두 세요. 웹과 iOS를 더해요</Formula>
        </div>
        <SubMetric
          title="하트 남긴 사람"
          value={num(f.heart, eventsError)}
          formula={`heart_add를 보낸 기기 가운데 지도를 연 기기 / 지도 연 사람 ${f.mapOpen} = ${pct(during.heartRate)}`}
        />
        <SubMetric
          title="다녀왔어요 남긴 사람"
          value={num(f.visit, eventsError)}
          formula={`visit_mark를 보낸 기기 가운데 하트 남긴 기기 / 하트 남긴 사람 ${f.heart} = ${pct(during.visitRate)}`}
        />
        <div className="grid content-start gap-2 p-5">
          <p className="text-xs text-muted-foreground">행사장 관람객 중 Roam</p>
          <p>
            <Missing text="수집 필요" />
          </p>
          <Formula>지도 연 사람 / 공식 관람객 수. 공식 관람객 수를 모으지 않아요</Formula>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card className="grid content-start gap-3 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-extrabold">지도 연 사람, 날짜별</h2>
            <p className="text-xs text-muted-foreground">개막 7일 전부터 끝난 뒤 3일까지</p>
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: MARKER_COLOR.ours }} />
              우리가 한 일(카드뉴스 게시)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: MARKER_COLOR.outside }} />
              바깥 변화(개막)
            </span>
            {view.cardNewsError && <span>카드뉴스 기록을 읽지 못해 게시 점이 빠졌어요</span>}
          </div>
          {eventsError || view.series.every((p) => p.mapOpen === 0) ? <p className="text-sm text-muted-foreground">기록 없음</p> : <MapOpenChart series={view.series} />}
          <details className="group text-sm">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              요약 → <span className="font-semibold text-primary">날짜별 표</span> →{" "}
              <a href={`/api/admin/metrics/events?exhibitionId=${encodeURIComponent(view.fair.id)}`} className="inline-flex items-center gap-1 hover:underline">
                <Download className="size-3" />
                원본 기록 내려받기
              </a>
            </summary>
            <table className="mt-3 w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1.5 font-semibold">날짜</th>
                  <th className="py-1.5 font-semibold">구간</th>
                  <th className="py-1.5 text-right font-semibold">지도 연 사람</th>
                  <th className="py-1.5 pl-4 font-semibold">점</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {view.series.map((p) => (
                  <tr key={p.day}>
                    <td className="py-1.5 tabular-nums">{md(p.day)}</td>
                    <td className="py-1.5 text-muted-foreground">{PHASE_LABEL[p.phase]}</td>
                    <td className="py-1.5 text-right tabular-nums">{p.mapOpen}</td>
                    <td className="py-1.5 pl-4 text-xs text-muted-foreground">{p.markers.map((m) => m.label).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </Card>

        <Card className="grid content-start gap-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-extrabold">지도에서 다녀오기까지</h2>
            <p className="text-xs text-muted-foreground">같은 기기를 따라 세요</p>
          </div>
          <FunnelStep no="01" title="지도 연 사람" value={f.mapOpen} max={f.mapOpen} note={f.mapOpen ? "기준 100%" : null} error={eventsError} />
          <FunnelStep no="02" title="하트 남긴 사람" value={f.heart} max={f.mapOpen} note={f.mapOpen ? `지도 연 ${f.mapOpen}명 중 ${pct(during.heartRate)}` : null} error={eventsError} />
          <FunnelStep
            no="03"
            title="다녀왔어요 남긴 사람"
            value={f.visit}
            max={f.mapOpen}
            note={f.heart ? `하트 남긴 ${f.heart}명 중 ${pct(during.visitRate)}. 하트 없이 다녀왔어요만 남긴 사람은 빼요` : null}
            error={eventsError}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            지표부엉이 #지표의 하트와 다녀왔어요는 건수예요. 이 화면은 사람 단위만 둬요.{" "}
            {during.mapFail.den > 0
              ? `지도 열기 실패 비율은 ${pct(during.mapFail)}예요(실패 ${during.mapFail.num} / iOS 지도 연 시도 ${during.mapFail.den}, 실패는 iOS 기록만).`
              : "지도 열기 실패 비율은 기록이 없어요."}
          </p>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr] lg:items-start">
        <Card className="grid content-start gap-2 p-5">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">AI</span>
            <h2 className="text-base font-extrabold">분석</h2>
          </div>
          <p className="text-sm text-muted-foreground">준비 중이에요. 근거 숫자가 붙는 문장을 어떻게 만들지 정한 뒤에 열어요.</p>
        </Card>
        <Card className="grid content-start gap-3 p-5">
          <h2 className="text-base font-extrabold">부스 순위</h2>
          {eventsError ? <p className="text-sm text-muted-foreground">기록 없음</p> : <BoothRank byOpen={view.boothsByOpen} byHeart={view.boothsByHeart} />}
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        나빠짐 기준: 지도 열기 실패 비율 {WARN_MAP_FAIL_RATE * 100}% 넘음(iOS 지도 연 시도 {WARN_MIN_MAP_ATTEMPTS}번 이상일 때만, 분자와 분모 모두 iOS만. 웹은
        성공만 보내요), 하트 남긴 비율이 직전 행사보다 {WARN_HEART_DROP * 100}% 넘게 낮음(개막 후 같은 날수, 두 행사 모두 지도 연 사람{" "}
        {WARN_MIN_MAP_PEOPLE}명 이상일 때만).
      </p>
    </div>
  );
}

function SubMetric({ title, value, formula }: { title: string; value: number | null; formula: string }) {
  return (
    <div className="grid content-start gap-2 border-t border-border p-5 md:border-t-0">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="text-2xl font-extrabold tabular-nums">
        {value === null ? <span className="text-base text-muted-foreground">기록 없음</span> : `${value}명`}
      </p>
      <Formula>{formula}</Formula>
    </div>
  );
}

function FunnelStep({ no, title, value, max, note, error }: { no: string; title: string; value: number; max: number; note: string | null; error: boolean }) {
  const empty = error || max === 0;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-bold">
          <span className="mr-1.5 text-muted-foreground tabular-nums">{no}</span>
          {title}
        </p>
        <p className="text-lg font-extrabold tabular-nums">{empty ? <span className="text-sm text-muted-foreground">기록 없음</span> : value}</p>
      </div>
      <div className="h-2 rounded-full bg-secondary">{!empty && <div className="h-full rounded-full bg-primary" style={{ width: `${(value / max) * 100}%` }} />}</div>
      {note && !empty && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

// ── 다른 탭 ──

function WholeAppNote() {
  return <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-muted-foreground">앱 전체</span>;
}

export function UsageTab({ days }: { days: AppUsageDay[] | null }) {
  return (
    <Card className="grid gap-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-extrabold">앱 사용, 어제까지 7일</h2>
        <WholeAppNote />
      </div>
      <p className="text-xs text-muted-foreground">행사로 나뉘지 않아요. 지표부엉이 #지표와 같은 계산이에요(웹과 iOS 합).</p>
      {!days || days.every((d) => d.mapOpen === 0 && d.newDevices === 0 && d.newAccounts === 0 && d.back1.den === 0) ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 font-semibold">날짜</th>
                <th className="py-2 text-right font-semibold">지도 연 사람</th>
                <th className="py-2 text-right font-semibold">새 기기</th>
                <th className="py-2 text-right font-semibold">새 계정</th>
                <th className="py-2 text-right font-semibold">다시 온 비율 1일</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {days.map((d) => (
                <tr key={d.day}>
                  <td className="py-2 tabular-nums">{md(d.day)}</td>
                  <td className="py-2 text-right tabular-nums">{d.mapOpen}</td>
                  <td className="py-2 text-right tabular-nums">{d.newDevices}</td>
                  <td className="py-2 text-right tabular-nums">{d.newAccounts}</td>
                  <td className="py-2 text-right tabular-nums">
                    {pct(d.back1)}
                    {d.back1.den > 0 && (
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        ({d.back1.num} / {d.back1.den})
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        새 기기는 그날 기록이 있고 앞선 30일 동안 기록이 없던 기기, 다시 온 비율 1일은 전날 새 기기 가운데 그날 다시 온 기기 / 전날 새 기기예요.{" "}
        <Link href="/admin/app-events" className="font-semibold text-primary hover:underline">
          앱 이벤트 전체 보기
        </Link>
      </p>
    </Card>
  );
}

export function InstagramTab() {
  return (
    <Card className="grid gap-2 p-5">
      <h2 className="text-base font-extrabold">행사별 인스타 도달</h2>
      <p>
        <Missing text="수집 필요" />
      </p>
      <p className="text-sm text-muted-foreground">게시물 성과 수집이 10-21에 멈췄고, 게시물을 행사 회차와 잇는 칸이 없어요. 둘이 생기면 여기에 보여요.</p>
    </Card>
  );
}

const ANSWERED = ["replied", "granted", "partial", "declined", "withdrawn"] as const;

export function ContactTab({ fair, numbers }: { fair: Exhibition | undefined; numbers: Funnel | null }) {
  if (!fair || !numbers || numbers.total === 0) {
    return (
      <Card className="p-5">
        <p className="text-sm text-muted-foreground">기록 없음</p>
      </Card>
    );
  }
  const s = numbers.byStatus;
  const sent = numbers.total - s["not-sent"];
  const answered = ANSWERED.reduce((n, k) => n + s[k], 0);
  const granted = s.granted + s.partial;
  const rows = [
    { title: "보낸 곳", value: sent, formula: `보낸 곳 / 보낼 대상 ${numbers.total} = ${pct(ratio(sent, numbers.total))}` },
    { title: "답 온 곳", value: answered, formula: `답장, 허락, 일부 허락, 거절, 철회 / 보낸 곳 ${sent} = ${pct(ratio(answered, sent))}` },
    { title: "허락한 곳", value: granted, formula: `허락 ${s.granted} + 일부 허락 ${s.partial} / 보낸 곳 ${sent} = ${pct(ratio(granted, sent))}` },
  ];
  return (
    <Card className="grid gap-4 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">{fair.name} 브랜드 연락</h2>
        <Link href="/admin/brands/contacts" className="text-sm font-semibold text-primary hover:underline">
          연락 보드로
        </Link>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {rows.map((r) => (
          <SubMetricPlain key={r.title} title={r.title} value={`${r.value}곳`} formula={r.formula} />
        ))}
      </div>
    </Card>
  );
}

function SubMetricPlain({ title, value, formula }: { title: string; value: string; formula: string }) {
  return (
    <div className="grid content-start gap-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="text-2xl font-extrabold tabular-nums">{value}</p>
      <Formula>{formula}</Formula>
    </div>
  );
}

export function SurveyTab({ summary }: { summary: SurveySummary | null }) {
  return (
    <Card className="grid gap-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-extrabold">설문</h2>
        <WholeAppNote />
      </div>
      <p className="text-xs text-muted-foreground">공개 설문(/survey) 응답은 행사로 나뉘지 않아요.</p>
      {!summary || summary.total === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <SubMetricPlain title="전체 응답" value={`${summary.total}명`} formula="설문을 낸 사람 수" />
          <SubMetricPlain title="오늘 응답" value={`${summary.today}명`} formula="오늘(한국 시각) 응답한 사람 수" />
        </div>
      )}
      <Link href="/admin/survey" className="text-sm font-semibold text-primary hover:underline">
        설문 결과 전체 보기
      </Link>
    </Card>
  );
}
