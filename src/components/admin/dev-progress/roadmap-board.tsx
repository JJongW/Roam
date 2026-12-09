"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { DOC_REPOS } from "@/lib/admin/decisions";
import type { RoadmapRowView } from "@/lib/admin/dev-progress-load";
import { AREAS, STATUSES, TED_STATUSES, statusCounts, type Period, type PrLinkState } from "@/lib/admin/roadmap";

/**
 * 개발 진행 > 로드맵(2026-12-09 PRD 인터뷰 18). 지금, 다음, 나중을 펼치고 끝남은 접어 둬요.
 * 영역 거르기와 Ted 할 일 거르기(Ted 적용 대기, 결정 대기)는 이 화면 안에서만 바뀌어요. 표는 읽기만 해요.
 */
export function RoadmapBoard({ rows }: { rows: RoadmapRowView[] }) {
  const [area, setArea] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const counts = statusCounts(rows);
  const otherAreas = [...new Set(rows.filter((r) => !r.areaKnown).map((r) => r.area || "영역 없음"))];
  const areaOf = (r: RoadmapRowView) => (r.areaKnown ? r.area : r.area || "영역 없음");
  const shown = rows.filter((r) => (!area || areaOf(r) === area) && (!status || r.status === status));
  const unknownPeriod = shown.filter((r) => !r.periodKnown);
  const of = (p: Period) => shown.filter((r) => r.periodKnown === p);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        {TED_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            onClick={() => setStatus(status === s ? null : s)}
            className={cn(
              "min-h-8 rounded-full px-3 font-semibold",
              status === s ? "bg-foreground text-background" : counts[s] ? "bg-warning/15 text-warning" : "bg-secondary text-muted-foreground",
            )}
          >
            {s} {counts[s]}
          </button>
        ))}
        <span className="text-muted-foreground">
          {STATUSES.filter((s) => !(TED_STATUSES as readonly string[]).includes(s))
            .map((s) => `${s} ${counts[s]}`)
            .join(", ")}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="영역으로 거르기">
        <FilterChip on={area === null} onClick={() => setArea(null)}>
          모든 영역
        </FilterChip>
        {[...AREAS, ...otherAreas].map((a) => (
          <FilterChip key={a} on={area === a} onClick={() => setArea(area === a ? null : a)}>
            {a}
          </FilterChip>
        ))}
      </div>

      {(area || status) && (
        <p className="text-xs text-muted-foreground">
          {[area, status].filter(Boolean).join(", ")}만 보고 있어요. {shown.length}개.{" "}
          <button
            type="button"
            className="font-semibold text-primary hover:underline"
            onClick={() => {
              setArea(null);
              setStatus(null);
            }}
          >
            모두 보기
          </button>
        </p>
      )}

      {(["지금", "다음", "나중"] as const).map((p) => (
        <Group key={p} title={p} rows={of(p)} />
      ))}
      {unknownPeriod.length > 0 && <Group title="시기 모름" rows={unknownPeriod} />}
      <details className="group rounded-2xl border border-border bg-card">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm font-bold">
          끝남 <span className="text-xs font-semibold text-muted-foreground">{of("끝남").length}개</span>
          <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">펼쳐 보기</span>
        </summary>
        <div className="px-3 pb-3">
          <RowList rows={of("끝남")} />
        </div>
      </details>
    </div>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn("min-h-8 rounded-full px-3 text-xs font-semibold", on ? "bg-foreground text-background" : "bg-secondary text-foreground")}
    >
      {children}
    </button>
  );
}

function Group({ title, rows }: { title: string; rows: RoadmapRowView[] }) {
  return (
    <section aria-label={`로드맵 ${title}`} className="grid gap-2">
      <h3 className="text-sm font-bold">
        {title} <span className="text-xs font-semibold text-muted-foreground">{rows.length}개</span>
      </h3>
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">없어요.</p> : <RowList rows={rows} />}
    </section>
  );
}

const STATUS_TONE: Record<string, string> = {
  끝남: "bg-success/10 text-success",
  "개발 중": "bg-primary/10 text-primary",
  "검증 중": "bg-primary/10 text-primary",
  "Ted 적용 대기": "bg-warning/15 text-warning",
  "결정 대기": "bg-warning/15 text-warning",
  "안 함": "bg-secondary text-muted-foreground",
};

const PR_STATE: Record<PrLinkState, { label: string; tone: string }> = {
  open: { label: "열림", tone: "text-primary" },
  merged: { label: "머지", tone: "text-success" },
  closed: { label: "닫힘", tone: "text-muted-foreground" },
  unread: { label: "못 읽음", tone: "text-muted-foreground" },
};

function RowList({ rows }: { rows: RoadmapRowView[] }) {
  return (
    <ul className="grid gap-2">
      {rows.map((r) => (
        <li key={r.index} className="grid gap-1.5 rounded-xl border border-border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
            <b className="min-w-0 flex-1 basis-48 font-semibold">{r.item}</b>
            <span className="flex flex-wrap gap-1">
              <span
                className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", r.areaKnown ? "bg-secondary text-foreground" : "border border-border text-muted-foreground")}
                title={r.areaKnown ? undefined : "정한 영역 값이 아니에요"}
              >
                {r.area || "영역 없음"}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold",
                  r.statusKnown ? STATUS_TONE[r.statusKnown] : "border border-border text-muted-foreground",
                )}
                title={r.statusKnown ? undefined : "정한 상태 값이 아니에요"}
              >
                {r.status || "상태 없음"}
              </span>
            </span>
          </div>
          {(r.links.length > 0 || r.hint) && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
              {r.links.map((l) => (
                <span key={`${l.ref.repo}${l.ref.number}`} title={l.title ?? (l.state === "unread" ? "GitHub에서 이 PR을 읽지 못했어요" : undefined)}>
                  <a href={l.url} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">
                    {l.ref.repo === "roam" ? `#${l.ref.number}` : `${DOC_REPOS[l.ref.repo].label} #${l.ref.number}`}
                  </a>{" "}
                  <span className={PR_STATE[l.state].tone}>{PR_STATE[l.state].label}</span>
                </span>
              ))}
              {r.hint && <span className="font-semibold text-warning">{r.hint}</span>}
            </div>
          )}
          {r.basis && <small className="text-xs text-muted-foreground">{r.basis}</small>}
        </li>
      ))}
    </ul>
  );
}
