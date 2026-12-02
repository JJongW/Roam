"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { CalendarWeek } from "@/lib/tokki/calendar";
import type { OpsTask } from "@/lib/types";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** 한 칸에 보이는 할 일 줄 수. 넘으면 "외 N건"으로 접고, 눌러서 그날 목록을 본다. */
const MAX_PER_DAY = 3;

export type CalendarTask = Pick<OpsTask, "id" | "title" | "dueOn" | "status" | "exhibitionId" | "source">;

/**
 * 한 달 달력(달력토끼, 0081). 박람회 기간은 막대, 할 일은 마감일 칸에 줄로.
 * 줄을 누르면 아래 시트에서 마감을 바꾸거나 끝냄으로 표시한다. 끌어서 옮기기는 없다(2026-12-02 Ted "넣지 않아도 돼요").
 * 확정 전 제안 줄은 점선으로 보이고, 마감만 바꿀 수 있다(넣기/빼기와 확정은 아래 "박람회 할 일 틀"에서).
 */
export function TaskCalendar({
  month,
  label,
  prevMonth,
  nextMonth,
  thisMonth,
  weeks,
  today,
  fairNames,
}: {
  month: string;
  label: string;
  prevMonth: string;
  nextMonth: string;
  thisMonth: string;
  weeks: CalendarWeek<CalendarTask>[];
  today: string;
  fairNames: Record<string, string>;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<CalendarTask | null>(null);
  const [day, setDay] = useState<{ date: string; tasks: CalendarTask[] } | null>(null);
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);

  const open = (t: CalendarTask) => {
    setDay(null);
    setPicked(t);
    setDueOn(t.dueOn);
  };

  async function run(fn: () => Promise<unknown>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(okText);
      setPicked(null);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const saveDue = (t: CalendarTask) =>
    run(
      () =>
        t.status === "proposed"
          ? api.post(`/api/admin/tasks/plans/${t.exhibitionId}`, { action: "due", taskId: t.id, dueOn })
          : api.patch(`/api/admin/tasks/${t.id}`, { dueOn }),
      "마감을 바꿨어요",
    );
  const setStatus = (t: CalendarTask, status: "open" | "done") =>
    run(() => api.patch(`/api/admin/tasks/${t.id}`, { status }), status === "done" ? "다 했어요로 바꿨어요" : "다시 열었어요");

  const fairOf = (t: CalendarTask) => (t.exhibitionId ? (fairNames[t.exhibitionId] ?? "지난 박람회") : "박람회 없음");

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{label}</h2>
        <div className="ml-auto flex items-center gap-1">
          <Button asChild size="sm" variant="outline" aria-label="이전 달">
            <Link href={`/admin/tasks?month=${prevMonth}`} scroll={false}>
              <ChevronLeft className="size-4" />
            </Link>
          </Button>
          <Button asChild size="sm" variant={month === thisMonth ? "secondary" : "outline"}>
            <Link href={`/admin/tasks?month=${thisMonth}`} scroll={false}>
              이번 달
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" aria-label="다음 달">
            <Link href={`/admin/tasks?month=${nextMonth}`} scroll={false}>
              <ChevronRight className="size-4" />
            </Link>
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="h-2 w-4 rounded-full bg-primary/20" aria-hidden />
          박람회 기간
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-primary" aria-hidden />할 일
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full border border-dashed border-muted-foreground" aria-hidden />
          확정 전 제안
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-muted-foreground/40" aria-hidden />
          끝냄
        </span>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <div className="min-w-2xl">
          <div className="grid grid-cols-7 border-b border-border text-center text-xs text-muted-foreground">
            {WEEKDAYS.map((w, i) => (
              <div key={w} className={cn("py-2", i === 0 && "text-destructive")}>
                {w}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week.days[0].date} className="border-b border-border last:border-b-0">
              <div className="grid grid-cols-7">
                {week.days.map((d) => (
                  <div key={d.date} className={cn("px-2 pt-1.5 text-xs", !d.inMonth && "text-muted-foreground/50")}>
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full",
                        d.isToday && "bg-primary font-bold text-primary-foreground",
                      )}
                    >
                      {d.day}
                    </span>
                  </div>
                ))}
              </div>
              {week.lanes > 0 && (
                <div className="grid grid-cols-7 gap-y-1 px-1 py-1" style={{ gridTemplateRows: `repeat(${week.lanes}, auto)` }}>
                  {week.bars.map((b) => (
                    <div
                      key={b.fairId}
                      title={b.name}
                      className={cn(
                        "truncate bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary",
                        !b.continuesBefore && "rounded-l-full",
                        !b.continuesAfter && "rounded-r-full",
                      )}
                      style={{ gridColumn: `${b.start + 1} / ${b.end + 2}`, gridRow: b.lane + 1 }}
                    >
                      {b.name}
                    </div>
                  ))}
                </div>
              )}
              <div className="grid min-h-16 grid-cols-7">
                {week.days.map((d) => (
                  <ul key={d.date} className="min-w-0 space-y-0.5 px-1 pb-2">
                    {d.tasks.slice(0, MAX_PER_DAY).map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => open(t)}
                          title={`${fairOf(t)} ${t.title}`}
                          className={cn(
                            "flex w-full min-w-0 cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-left text-xs hover:bg-secondary",
                            t.status === "done" && "text-muted-foreground line-through",
                            t.status === "proposed" && "text-muted-foreground",
                            t.status === "open" && t.dueOn < today && "text-destructive",
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              t.status === "open" && "bg-primary",
                              t.status === "done" && "bg-muted-foreground/40",
                              t.status === "proposed" && "border border-dashed border-muted-foreground",
                            )}
                          />
                          <span className="truncate">{t.title}</span>
                        </button>
                      </li>
                    ))}
                    {d.tasks.length > MAX_PER_DAY && (
                      <li>
                        <button
                          type="button"
                          onClick={() => setDay({ date: d.date, tasks: d.tasks })}
                          className="cursor-pointer px-1 text-xs text-muted-foreground hover:underline"
                        >
                          외 {d.tasks.length - MAX_PER_DAY}건
                        </button>
                      </li>
                    )}
                  </ul>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <Sheet open={!!day} onOpenChange={(v) => !v && setDay(null)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{day?.date} 할 일</SheetTitle>
          </SheetHeader>
          <ul className="space-y-1 px-5 pb-6 pt-3">
            {day?.tasks.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => open(t)} className="w-full cursor-pointer rounded-lg p-2 text-left hover:bg-secondary">
                  <p className="text-xs text-muted-foreground">{fairOf(t)}</p>
                  <p className={cn("font-semibold", t.status === "done" && "line-through")}>{t.title}</p>
                </button>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>

      <Sheet open={!!picked} onOpenChange={(v) => !v && setPicked(null)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
          {picked && (
            <>
              <SheetHeader>
                <SheetTitle>{picked.title}</SheetTitle>
                <SheetDescription>
                  {fairOf(picked)},{" "}
                  {picked.status === "proposed" ? "확정 전 제안" : picked.status === "done" ? "끝냄" : "열린 할 일"}
                </SheetDescription>
              </SheetHeader>
              <div className="space-y-2 px-5 py-3">
                <label className="text-sm font-medium" htmlFor="calendar-due">
                  마감일
                </label>
                <Input id="calendar-due" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
                {picked.status === "proposed" && (
                  <p className="text-sm text-muted-foreground">넣기와 빼기, 확정은 아래 박람회 할 일 틀에서 해요.</p>
                )}
              </div>
              <SheetFooter>
                <Button onClick={() => saveDue(picked)} disabled={busy || !dueOn || dueOn === picked.dueOn}>
                  마감 바꾸기
                </Button>
                {picked.status === "open" && (
                  <Button variant="outline" onClick={() => setStatus(picked, "done")} disabled={busy}>
                    다 했어요
                  </Button>
                )}
                {picked.status === "done" && (
                  <Button variant="outline" onClick={() => setStatus(picked, "open")} disabled={busy}>
                    다시 열기
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
