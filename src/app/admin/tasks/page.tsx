import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { TaskBoard } from "@/components/admin/tasks/task-board";
import { TaskCalendar, type CalendarTask } from "@/components/admin/tasks/task-calendar";
import { FairPlans, type FairPlanRow } from "@/components/admin/tasks/fair-plans";
import { gridRange, monthGrid, monthLabel, monthParam, shiftMonth } from "@/lib/tokki/calendar";
import { periodLabel } from "@/lib/tokki/dates";
import { stepLabel } from "@/lib/tokki/templates";
import type { OpsTask, OpsTemplate } from "@/lib/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const dynamic = "force-dynamic";

/**
 * 할 일(달력토끼, 0079 + 0081).
 * - 달력: 박람회 기간은 막대, 할 일은 마감일 칸. 누르면 마감 바꾸기와 끝냄. ?month=2026-12로 달을 넘긴다.
 * - 박람회 할 일 틀: 박람회마다 틀 고르기, 단계 넣고 빼기, 마감, 고른 것 확정(슬랙 추천안과 같은 기능).
 * - 할 일 목록: 열린 할 일은 마감순, 끝낸 할 일은 최근 30개(0079 그대로).
 */
export default async function AdminTasksPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();
  const today = todayISO();
  const month = monthParam((await searchParams).month, today);
  const { data: fairs } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });
  const fairNames = Object.fromEntries(fairs.map((f) => [f.id, f.name]));
  const upcoming = fairs
    .filter((f) => (f.endDate || f.startDate).slice(0, 10) >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  let open: OpsTask[] = [];
  let done: OpsTask[] = [];
  let monthTasks: OpsTask[] = [];
  let templates: OpsTemplate[] = [];
  let plans: FairPlanRow[] = [];
  let loadError = "";
  try {
    open = await repo.listOpsTasks({ status: ["open"] });
    done = (await repo.listOpsTasks({ status: ["done"] }))
      .sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""))
      .slice(0, 30);
    const range = gridRange(month);
    // 뺀 제안 줄은 달력에 싣지 않는다(확정하면 지워진다).
    monthTasks = (await repo.listOpsTasks({ dueOnOrAfter: range.from, dueOnOrBefore: range.to })).filter(
      (t) => t.status !== "proposed" || t.picked,
    );
    templates = await repo.listOpsTemplates();
    const planList = await repo.listOpsFairPlans();
    plans = await Promise.all(
      upcoming.map(async (f): Promise<FairPlanRow> => {
        const plan = planList.find((p) => p.exhibitionId === f.id) ?? null;
        const rows = plan
          ? (await repo.listOpsTasks({ exhibitionId: f.id }))
              .filter((t) => t.slackNo != null)
              .sort((a, b) => (a.slackNo ?? 0) - (b.slackNo ?? 0))
          : [];
        const tpl = templates.find((t) => t.id === plan?.templateId);
        const labels: Record<string, string> = {};
        for (const r of rows) {
          const s = r.source === "auto" ? tpl?.steps.find((x) => x.key === r.recipeKey) : undefined;
          if (s) labels[r.id] = stepLabel(s);
          else if (r.source === "auto") labels[r.id] = "틀 단계";
        }
        return {
          id: f.id,
          name: f.name,
          period: periodLabel(f.startDate.slice(0, 10), (f.endDate || f.startDate).slice(0, 10)),
          plan: plan && { status: plan.status, templateId: plan.templateId, skipped: plan.skipped, slackTs: plan.slackTs },
          rows: rows.map((r) => ({ id: r.id, title: r.title, dueOn: r.dueOn, status: r.status, picked: r.picked, slackNo: r.slackNo, source: r.source })),
          labels,
        };
      }),
    );
  } catch (e) {
    // 0079나 0081 적용 전이면 여기로 온다. 빈 목록으로 위장하지 않는다.
    loadError = e instanceof Error ? e.message : String(e);
  }

  const weeks = monthGrid<CalendarTask>(
    month,
    today,
    fairs.map((f) => ({ id: f.id, name: f.name, startDate: f.startDate, endDate: f.endDate })),
    monthTasks.map((t) => ({ id: t.id, title: t.title, dueOn: t.dueOn, status: t.status, exhibitionId: t.exhibitionId, source: t.source })),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-extrabold">할 일</h1>
          <Link href="/admin/tasks/card-news" className="ml-auto text-sm font-medium text-primary hover:underline">
            카드뉴스
          </Link>
          <Link href="/admin/tasks/templates" className="text-sm font-medium text-primary hover:underline">
            틀 고치기
          </Link>
        </div>
        <p className="text-sm text-muted-foreground">
          박람회가 등록되면 달력토끼가 기본 틀로 할 일 제안을 만들어 슬랙 #일정에 올려요. 틀을 고르고 단계를 넣고 뺀 뒤 확정하면 할 일이
          돼요. 매일 8시, 12시, 18시에 마감이 다가온 할 일을 알려요. 여기서 고치면 다음 알림부터 반영돼요.
        </p>
      </header>
      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          할 일을 읽지 못했어요. 마이그레이션 0079와 0081을 적용했는지 확인해 주세요. ({loadError})
        </p>
      ) : (
        <>
          <TaskCalendar
            month={month}
            label={monthLabel(month)}
            prevMonth={shiftMonth(month, -1)}
            nextMonth={shiftMonth(month, 1)}
            thisMonth={today.slice(0, 7)}
            weeks={weeks}
            today={today}
            fairNames={fairNames}
          />
          <section className="space-y-3">
            <h2 className="font-semibold">박람회 할 일 틀</h2>
            <FairPlans
              fairs={plans}
              templates={templates.map((t) => ({ id: t.id, name: t.name, steps: t.steps.length, isDefault: t.isDefault }))}
            />
          </section>
          <TaskBoard
            open={open}
            done={done}
            today={today}
            fairs={upcoming.map((f) => ({ id: f.id, name: f.name }))}
            fairNames={fairNames}
          />
        </>
      )}
    </div>
  );
}
