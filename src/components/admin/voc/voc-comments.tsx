"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { maskAuthor, maskPersonal, vocTime } from "@/lib/voc/view";
import { VOC_RETENTION_DAYS } from "@/lib/voc/cleanup";
import type { IgComment } from "@/lib/types";

/** 지워지기까지 남은 날(받은 날 + 90일). */
export function daysLeft(receivedAt: string, nowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(receivedAt) + VOC_RETENTION_DAYS * 86_400_000 - nowMs) / 86_400_000));
}

/**
 * VOC로 안 간 인스타 댓글(PRD 인터뷰 16). AI가 놓친 댓글을 사람이 다시 골라 VOC로 올린다.
 * 목록에서는 계정과 개인 정보로 보이는 것을 가린다(인터뷰 9). 올리면 원문 그대로 VOC 받은함에 들어간다.
 */
export function VocComments({ comments, nowMs }: { comments: IgComment[]; nowMs: number }) {
  const [rows, setRows] = useState(comments);
  const [busy, setBusy] = useState<string | null>(null);

  const pick = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/api/admin/voc/comments/${encodeURIComponent(id)}`, {});
      setRows((rs) => rs.filter((r) => r.commentId !== id));
      toast.success("VOC로 올렸어요. 새로 고치면 받은함에 보여요");
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "VOC로 올리지 못했어요");
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) return <p className="text-sm text-muted-foreground">기록 없음. VOC로 안 간 댓글이 없어요.</p>;

  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card">
      {rows.map((c) => (
        <li key={c.commentId} className="flex min-w-0 flex-col gap-2 p-3 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span className="rounded-full bg-secondary px-2 py-0.5">{maskAuthor(c.fromUsername ? `@${c.fromUsername}` : null) ?? "계정 모름"}</span>
              <span className="rounded-full bg-secondary px-2 py-0.5">
                {c.aiCheckedAt ? `AI 판단: ${c.aiReason ?? "해당 없음"}` : "AI가 아직 안 읽었어요"}
              </span>
              <span>{daysLeft(c.receivedAt, nowMs)}일 뒤 지워져요</span>
              <span className="ml-auto tabular-nums">{vocTime(c.receivedAt)}</span>
            </p>
            <p className="break-words text-sm">{maskPersonal(c.text)}</p>
          </div>
          <Button size="sm" variant="outline" disabled={busy === c.commentId} onClick={() => pick(c.commentId)}>
            VOC로 올리기
          </Button>
        </li>
      ))}
    </ul>
  );
}
