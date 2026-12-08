"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { nextVocStatus } from "@/lib/voc/schema";
import { VOC_SOURCE_LABEL, VOC_STATUS_LABEL, maskPersonal, vocTime, type VocTag } from "@/lib/voc/view";
import type { VocFeedback, VocStatus } from "@/lib/types";
import { SendToDecisionButton } from "@/components/admin/decisions/send-to-decision";
import { titleFromText } from "@/lib/admin/decision-inbox";

export interface VocInboxItem {
  feedback: VocFeedback;
  tags: VocTag[];
}

const STATUS_TONE: Record<VocStatus, string> = {
  new: "bg-primary/15 text-primary",
  read: "bg-secondary text-foreground",
  done: "bg-success/20 text-foreground",
};

/**
 * VOC 받은함(시안 A): 목록과 오른쪽 상세. 원문은 고치지 않고 그대로 보인다.
 * 상태 단추 하나로 새 의견 → 읽음 → 처리함 → 새 의견을 돈다(관리자만, /api/admin/voc/[id]).
 */
export function VocInbox({ items }: { items: VocInboxItem[] }) {
  const [rows, setRows] = useState(items);
  // 붙여 넣기 뒤 router.refresh()로 새 목록이 오면 받아 쓴다(렌더 중 상태 맞추기, React 문서의 "prop이 바뀔 때 상태 조정").
  const [seen, setSeen] = useState(items);
  if (items !== seen) {
    setSeen(items);
    setRows(items);
  }
  const [selectedId, setSelectedId] = useState<string | null>(items[0]?.feedback.id ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const selected = rows.find((r) => r.feedback.id === selectedId) ?? null;

  const toggle = async (id: string, cur: VocStatus) => {
    const status = nextVocStatus(cur);
    setBusy(id);
    try {
      await api.post(`/api/admin/voc/${id}`, { status });
      setRows((rs) => rs.map((r) => (r.feedback.id === id ? { ...r, feedback: { ...r.feedback, status } } : r)));
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "상태를 바꾸지 못했어요");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/api/admin/voc/${id}/remove`, {});
      setRows((rs) => {
        const next = rs.filter((r) => r.feedback.id !== id);
        setSelectedId(next[0]?.feedback.id ?? null);
        return next;
      });
      toast.success("VOC에서 뺐어요");
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "VOC에서 빼지 못했어요");
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) return <p className="text-sm text-muted-foreground">기록 없음. 의견이 들어오면 여기 쌓여요.</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <ul className="min-w-0 divide-y divide-border rounded-xl border border-border bg-card">
        {rows.map(({ feedback: f, tags }) => (
          <li key={f.id}>
            <button
              type="button"
              onClick={() => setSelectedId(f.id)}
              aria-current={f.id === selectedId}
              className={cn(
                "flex w-full min-w-0 flex-col gap-1.5 p-3 text-left hover:bg-secondary/60",
                f.id === selectedId && "bg-secondary",
              )}
            >
              <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn("rounded-full px-2 py-0.5 font-medium", STATUS_TONE[f.status])}>
                  {VOC_STATUS_LABEL[f.status]}
                </span>
                <span>{VOC_SOURCE_LABEL[f.source]}</span>
                {tags.map((t) => (
                  <span key={t.name} className="rounded-full bg-secondary px-2 py-0.5">
                    {t.value}
                  </span>
                ))}
                <span className="ml-auto tabular-nums">{vocTime(f.createdAt)}</span>
              </span>
              {/* 목록에서는 개인 정보로 보이는 것을 가린다. 원문은 오른쪽 상세에서 그대로 보인다(PRD 인터뷰 9). */}
              <span className="line-clamp-2 break-words text-sm">{maskPersonal(f.text)}</span>
            </button>
          </li>
        ))}
      </ul>
      {selected && (
        <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 lg:sticky lg:top-4 lg:self-start">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{VOC_SOURCE_LABEL[selected.feedback.source]}</h2>
            <span className="text-sm tabular-nums text-muted-foreground">{vocTime(selected.feedback.createdAt)}</span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={busy === selected.feedback.id}
              onClick={() => toggle(selected.feedback.id, selected.feedback.status)}
              aria-label={`상태: ${VOC_STATUS_LABEL[selected.feedback.status]}. 눌러서 ${VOC_STATUS_LABEL[nextVocStatus(selected.feedback.status)]}으로`}
            >
              {VOC_STATUS_LABEL[selected.feedback.status]}
            </Button>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">원문(고치지 않음)</p>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-secondary p-3 text-sm">{selected.feedback.text}</p>
          </div>
          <SendToDecisionButton
            key={selected.feedback.id}
            input={{ sourceKind: "voc", sourceRef: selected.feedback.id, title: titleFromText(selected.feedback.text), body: selected.feedback.text }}
          />
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            {selected.tags.map((t) => (
              <Tag key={t.name} name={t.name} value={t.value} />
            ))}
          </dl>
          {selected.feedback.source !== "app" && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <p className="text-xs text-muted-foreground">VOC가 아닌데 잘못 옮겨졌으면 빼 주세요. 원문은 출처에 그대로 남아요.</p>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                disabled={busy === selected.feedback.id}
                onClick={() => remove(selected.feedback.id)}
              >
                VOC에서 빼기
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Tag({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="break-words">{value}</dd>
    </>
  );
}
