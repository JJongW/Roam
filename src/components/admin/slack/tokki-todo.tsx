"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface TodoRow {
  id: string;
  title: string;
  fair: string | null;
  due: string;
  done: boolean;
}

/** 소통 화면 오른쪽 할 일(달력토끼). 버튼은 슬랙 #일정 버튼과 같은 함수를 부른다. */
export function TokkiTodo({ rows }: { rows: TodoRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, action: "done" | "tomorrow" | "undo") {
    setBusy(`${id}:${action}`);
    try {
      await api.post(`/api/admin/slack/tasks/${encodeURIComponent(id)}`, { action });
      toast.success(action === "done" ? "다 했어요로 바꿨어요" : action === "undo" ? "다시 열었어요" : "하루 미뤘어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "바꾸지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  if (rows.length === 0) return <p className="px-4 py-6 text-sm text-muted-foreground">#일정에 실릴 할 일이 없어요.</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id} className="grid gap-2 px-4 py-3">
          <div className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={r.done}
              disabled={!!busy}
              onChange={() => act(r.id, r.done ? "undo" : "done")}
              aria-label={`${r.title} ${r.done ? "되돌리기" : "다 했어요"}`}
            />
            <span className="grid min-w-0 gap-0.5">
              <b className={cn("text-sm", r.done && "text-muted-foreground line-through")}>
                {r.fair ? `${r.fair} ` : ""}
                {r.title}
              </b>
              <small className="text-[11px] text-muted-foreground">{r.done ? "오늘 다 했어요" : r.due}</small>
            </span>
          </div>
          <div className="flex gap-1.5 pl-6">
            {r.done ? (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(r.id, "undo")}>
                {busy === `${r.id}:undo` ? <Loader2 className="animate-spin" /> : "되돌리기"}
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(r.id, "tomorrow")}>
                {busy === `${r.id}:tomorrow` ? <Loader2 className="animate-spin" /> : "하루 미루기"}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
