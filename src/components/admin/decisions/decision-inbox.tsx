"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  ANSWER_MAX,
  SOURCE_LABEL,
  STATUS_LABEL,
  decisionTime,
  splitDecisions,
  type DecisionItem,
} from "@/lib/admin/decision-inbox";

/**
 * 기획과 결정 위 "결정으로 넘어온 것"(0096, PRD 인터뷰 12, 17).
 * 열린 것은 최근 먼저, 출처 링크와 함께. 승인자는 답을 적어 "정함"으로 닫거나 "안 함"으로 닫는다.
 * 닫힌 것은 접힌 "닫힌 것"에 남고, 헤더가 문서로 옮긴 뒤 "문서로 옮김" 표시를 한다.
 */
export function DecisionInbox({ items, canAnswer }: { items: DecisionItem[]; canAnswer: boolean }) {
  const [rows, setRows] = useState(items);
  const { open, closed } = splitDecisions(rows);
  const replace = (item: DecisionItem) => setRows((rs) => rs.map((r) => (r.id === item.id ? item : r)));

  return (
    <div className="grid gap-3">
      {open.length === 0 ? (
        <p className="text-xs text-muted-foreground">열린 것이 없어요. VOC 의견이나 지표 경고에서 “결정으로 넘기기”를 누르면 여기 쌓여요.</p>
      ) : (
        <ul className="grid gap-2" aria-label="열린 것">
          {open.map((d) => (
            <OpenRow key={d.id} item={d} canAnswer={canAnswer} onClosed={replace} />
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details className="rounded-xl border border-border px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">닫힌 것 {closed.length}</summary>
          <ul className="mt-2 grid gap-2" aria-label="닫힌 것">
            {closed.map((d) => (
              <ClosedRow key={d.id} item={d} onChange={replace} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Source({ item }: { item: DecisionItem }) {
  const label = SOURCE_LABEL[item.sourceKind];
  return item.sourceHref ? (
    <Link href={item.sourceHref} className="font-semibold text-primary hover:underline">
      {label}에서 왔어요
    </Link>
  ) : (
    <span>{label}</span>
  );
}

function OpenRow({ item, canAnswer, onClosed }: { item: DecisionItem; canAnswer: boolean; onClosed: (d: DecisionItem) => void }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const close = async (result: "decided" | "dropped") => {
    setBusy(true);
    try {
      const r = await api.post<{ item: DecisionItem }>(`/api/admin/decision-inbox/${item.id}/answer`, {
        result,
        answer: answer.trim() || undefined,
      });
      onClosed(r.item);
      toast.success(result === "decided" ? "정함으로 닫았어요" : "안 함으로 닫았어요");
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "닫지 못했어요");
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-2 rounded-xl border border-border bg-background px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">{STATUS_LABEL.open}</span>
        <Source item={item} />
        {item.movedBy && <span>{item.movedBy} 넘김</span>}
        <span className="ml-auto tabular-nums">{decisionTime(item.createdAt)}</span>
      </div>
      <b className="break-words text-sm">{item.title}</b>
      {item.body && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.body}</p>}
      {canAnswer ? (
        <div className="grid gap-2">
          <Textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value.slice(0, ANSWER_MAX))}
            placeholder="답을 적어 주세요. 정함은 답이 있어야 닫혀요"
            aria-label={`${item.title} 답`}
            rows={2}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !answer.trim()} onClick={() => close("decided")}>
              정함
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => close("dropped")}>
              안 함
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">답과 닫기는 승인자만 할 수 있어요.</p>
      )}
    </li>
  );
}

function ClosedRow({ item, onChange }: { item: DecisionItem; onChange: (d: DecisionItem) => void }) {
  const [docPath, setDocPath] = useState(item.docPath ?? "");
  const [busy, setBusy] = useState(false);
  const mark = async (documented: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<{ item: DecisionItem }>(`/api/admin/decision-inbox/${item.id}/documented`, {
        documented,
        docPath: documented ? docPath.trim() || undefined : undefined,
      });
      onChange(r.item);
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "표시하지 못했어요");
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-1.5 rounded-lg bg-secondary/50 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className={cn("rounded-full px-2 py-0.5 font-semibold", item.status === "decided" ? "bg-success/20 text-foreground" : "bg-secondary text-foreground")}>
          {STATUS_LABEL[item.status]}
        </span>
        <Source item={item} />
        {item.answeredBy && <span>{item.answeredBy}</span>}
        {item.answeredAt && <span className="ml-auto tabular-nums">{decisionTime(item.answeredAt)}</span>}
      </div>
      <b className="break-words">{item.title}</b>
      {item.answer && <p className="whitespace-pre-wrap break-words">{item.answer}</p>}
      {item.status === "decided" &&
        (item.documentedAt ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>문서로 옮김 {decisionTime(item.documentedAt)}</span>
            {item.docPath && <code className="break-all rounded bg-secondary px-1.5 py-0.5">{item.docPath}</code>}
            <button type="button" className="font-semibold hover:underline" disabled={busy} onClick={() => mark(false)}>
              표시 지우기
            </button>
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={docPath}
              onChange={(e) => setDocPath(e.target.value.slice(0, 300))}
              placeholder="문서 경로(선택)"
              aria-label={`${item.title} 문서 경로`}
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-card px-2 text-xs"
            />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => mark(true)}>
              문서로 옮김
            </Button>
          </div>
        ))}
    </li>
  );
}
