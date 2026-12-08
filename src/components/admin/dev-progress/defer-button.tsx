"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/** PRD 항목 "미룸"(인터뷰 15). 누르면 회색, "미룸 풀기"로 다시 빨간 줄. 0093가 없으면 눌러도 이유만 보인다. */
export function DeferButton({ itemKey, label, deferred, disabledReason }: { itemKey: string; label: string; deferred: boolean; disabledReason?: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (disabledReason) return <span className="text-xs text-muted-foreground">{disabledReason}</span>;

  const toggle = () => {
    setError(null);
    start(async () => {
      try {
        const res = await fetch("/api/admin/dev-progress/defer", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ itemKey, label, deferred: !deferred }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          setError(body?.error?.message ?? "바꾸지 못했어요");
          return;
        }
        router.refresh();
      } catch {
        setError("바꾸지 못했어요");
      }
    });
  };

  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        className={cn(
          "rounded-md border border-border px-2 py-1 text-xs font-semibold hover:bg-secondary disabled:opacity-50",
          deferred ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {deferred ? "미룸 풀기" : "미룸"}
      </button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
