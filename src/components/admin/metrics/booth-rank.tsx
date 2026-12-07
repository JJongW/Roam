"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { BoothRankRow } from "@/lib/admin/metrics-load";

const BASES = {
  open: { label: "부스 카드 연 사람", note: "booth_card_open을 보낸 기기 수" },
  heart: { label: "하트 남긴 사람", note: "heart_add를 보낸 기기 수(되돌리기 빼고)" },
} as const;

/** 부스 순위(시안 A). 기준은 부스 카드 연 사람과 하트 남긴 사람 둘. 기간 중 기록만 센다. */
export function BoothRank({ byOpen, byHeart }: { byOpen: BoothRankRow[]; byHeart: BoothRankRow[] }) {
  const [base, setBase] = useState<keyof typeof BASES>("open");
  const rows = base === "open" ? byOpen : byHeart;
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="순위 기준">
        {(Object.keys(BASES) as (keyof typeof BASES)[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={base === k}
            onClick={() => setBase(k)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-semibold",
              base === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-secondary",
            )}
          >
            {BASES[k].label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <ol className="grid gap-2.5">
          {rows.map((r, i) => (
            <li key={r.boothId} className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-3 text-sm">
              <span className="text-xs text-muted-foreground tabular-nums">{i + 1}</span>
              <div className="min-w-0">
                <p className="truncate font-medium">{r.name}</p>
                <div className="mt-1 h-1.5 rounded-full bg-secondary">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(r.count / max) * 100}%` }} />
                </div>
              </div>
              <span className="font-bold tabular-nums">{r.count}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">{BASES[base].note}, 기간 중 기록이에요</p>
    </div>
  );
}
