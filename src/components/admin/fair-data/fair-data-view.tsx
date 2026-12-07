import type { Cell, FairDataRow, Tone } from "@/lib/admin/fair-data";
import { md } from "@/lib/admin/fair-schedule";
import { cn } from "@/lib/utils";
import { FairCellLink } from "./fair-cell-link";

// 관리자 > 행사 데이터 준비표(2026-12-07 시안 A, Roam-design docs/decisions/assets/2026-12-07_admin-행사데이터-비교.html).
// 시안의 예시 숫자는 쓰지 않는다. 색은 관리자 토큰만, 왼쪽 세로 강조 막대는 쓰지 않는다.

const TONE_TEXT: Record<Tone, string> = { ok: "text-success", warn: "text-warning", bad: "text-destructive", off: "text-muted-foreground" };
const TONE_DOT: Record<Tone, string> = { ok: "bg-success", warn: "bg-warning", bad: "bg-destructive", off: "bg-muted-foreground/50" };
const TONE_BADGE: Record<Tone, string> = {
  ok: "bg-success/10 text-success",
  warn: "bg-warning/10 text-warning",
  bad: "bg-destructive/10 text-destructive",
  off: "bg-secondary text-muted-foreground",
};

/** 화면 머리 오른쪽: D-7 준비 마감이 7일 안이거나 지난 행사. */
export function D7Summary({ items }: { items: { name: string; due: string }[] }) {
  return (
    <div className="grid gap-1 sm:justify-items-end" aria-label="D-7 준비 마감">
      <strong className="text-xs font-bold">D-7 준비 마감 {items.length}곳</strong>
      <small className="text-xs text-muted-foreground">
        {items.length === 0 ? "7일 안에 드는 D-7 마감이 없어요" : items.map((i) => `${i.name} ${md(i.due)}`).join(", ")}
      </small>
    </div>
  );
}

function CellBody({ cell, big }: { cell: Cell; big?: boolean }) {
  return (
    <span className="grid gap-0.5">
      <span className={cn("flex items-center gap-1.5 font-semibold tabular", big ? "text-lg" : "text-sm", cell.tone && TONE_TEXT[cell.tone])}>
        {cell.tone && cell.tone !== "off" && <i className={cn("inline-block size-1.5 shrink-0 rounded-full", TONE_DOT[cell.tone])} />}
        {cell.value}
      </span>
      {cell.sub && <small className="text-[11px] text-muted-foreground">{cell.sub}</small>}
    </span>
  );
}

function CellLink({ row, cell, big }: { row: FairDataRow; cell: Cell; big?: boolean }) {
  if (!cell.href) return <div className="px-2 py-1.5"><CellBody cell={cell} big={big} /></div>;
  return (
    <FairCellLink exhibitionId={row.id} href={cell.href}>
      <CellBody cell={cell} big={big} />
    </FairCellLink>
  );
}

const STRIP: { key: keyof Pick<FairDataRow, "floorplan" | "booths" | "brands" | "tags" | "review" | "intake">; label: string }[] = [
  { key: "floorplan", label: "배치도" },
  { key: "booths", label: "부스 수" },
  { key: "brands", label: "브랜드(보드와 파일)" },
  { key: "tags", label: "태그 남은 곳" },
  { key: "review", label: "검수 대기" },
  { key: "intake", label: "인입 파일" },
];

/** 고른 행사의 준비 상태 한 줄. */
export function FairStrip({ row }: { row: FairDataRow }) {
  return (
    <section aria-label={`${row.name} 준비 상태`} className="grid gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">{row.name} 준비 상태</h2>
        <span className="text-xs text-muted-foreground">
          {row.meta}. D-7({md(row.verdict.due)})까지 배치도와 서비스 준비
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" role="list">
        {STRIP.map((s) => (
          <div key={s.key} role="listitem" className="rounded-xl border border-border bg-card p-2">
            <small className="px-2 text-xs text-muted-foreground">{s.label}</small>
            <CellLink row={row} cell={row[s.key]} big />
          </div>
        ))}
      </div>
    </section>
  );
}

const HEAD = ["행사", "D-7 판정", "배치도", "부스 수", "브랜드(보드와 파일)", "태그 남은 곳", "검수 대기", "인입 파일"];

/** 행사별 준비표. 끝난 행사는 흐리게 아래로. */
export function FairDataTable({ rows, selectedId }: { rows: FairDataRow[]; selectedId: string | null }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">준비표에 올릴 행사 기록이 없어요.</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full min-w-[1040px] text-left text-xs" aria-label="행사별 준비표">
        <thead className="bg-secondary text-[11px] font-bold text-muted-foreground">
          <tr>
            {HEAD.map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.slug} className={cn("border-t border-border align-top", r.ended && "opacity-55", r.id && r.id === selectedId && "bg-primary/5")}>
              <td className="px-4 py-2.5">
                <b className="block text-sm">{r.name}</b>
                <small className="text-[11px] text-muted-foreground">{r.meta}</small>
              </td>
              <td className="px-4 py-2.5">
                <span className={cn("inline-block rounded-md px-2 py-0.5 text-xs font-bold", TONE_BADGE[r.verdict.tone])}>{r.verdict.label}</span>
                <small className="mt-1 block text-[11px] text-muted-foreground">{r.verdict.sub}</small>
              </td>
              {(["floorplan", "booths", "brands", "tags", "review", "intake"] as const).map((k) => (
                <td key={k} className="px-2 py-1">
                  <CellLink row={r} cell={r[k]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
