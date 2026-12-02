"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OpsTask } from "@/lib/types";

const SOURCE_LABEL: Record<OpsTask["source"], string> = { auto: "추천", manual: "직접", slack: "슬랙" };

const selectClass =
  "flex h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

function dueText(dueOn: string, today: string): string {
  if (dueOn === today) return "오늘까지";
  if (dueOn < today) return `${dueOn}까지(지남)`;
  return `${dueOn}까지`;
}

/** 할 일 목록과 더하기. 고치기는 마감일, 다 했어요, 지우기만 둔다(달력토끼 결정에 있는 것만). */
export function TaskBoard({
  open,
  done,
  today,
  fairs,
  fairNames,
}: {
  open: OpsTask[];
  done: OpsTask[];
  today: string;
  fairs: { id: string; name: string }[];
  fairNames: Record<string, string>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState(today);
  const [fairId, setFairId] = useState("");
  const [assignee, setAssignee] = useState("");

  async function run(fn: () => Promise<unknown>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(okText);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    run(async () => {
      await api.post("/api/admin/tasks", {
        title,
        dueOn,
        exhibitionId: fairId || null,
        assignee: assignee || null,
      });
      setTitle("");
      setAssignee("");
    }, "할 일을 더했어요");

  const patch = (id: string, body: Record<string, unknown>, okText: string) =>
    run(() => api.patch(`/api/admin/tasks/${id}`, body), okText);
  const remove = (id: string) => run(() => api.del(`/api/admin/tasks/${id}`), "지웠어요");

  const name = (t: OpsTask) => (t.exhibitionId ? (fairNames[t.exhibitionId] ?? "지난 박람회") : "박람회 없음");

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <h2 className="font-semibold">할 일 더하기</h2>
        <div className="grid gap-3 md:grid-cols-[2fr_1fr_1.5fr_1fr_auto]">
          <Input placeholder="할 일" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} aria-label="마감일" />
          <select className={selectClass} value={fairId} onChange={(e) => setFairId(e.target.value)} aria-label="박람회">
            <option value="">박람회 없음</option>
            {fairs.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <Input placeholder="담당(선택)" value={assignee} onChange={(e) => setAssignee(e.target.value)} maxLength={60} />
          <Button onClick={add} disabled={busy || !title.trim() || !dueOn}>
            더하기
          </Button>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">열린 할 일 {open.length}건</h2>
        {open.length === 0 && <p className="text-sm text-muted-foreground">열린 할 일이 없어요.</p>}
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {open.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs text-muted-foreground">
                  {name(t)}, {SOURCE_LABEL[t.source]}
                  {t.slackNo != null && `, 슬랙 ${t.slackNo}번`}
                  {t.assignee && `, 담당 ${t.assignee}`}
                </p>
                <p className="font-semibold">{t.title}</p>
                <p className={t.dueOn <= today ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                  {dueText(t.dueOn, today)}
                </p>
              </div>
              <Input
                type="date"
                defaultValue={t.dueOn}
                className="w-40"
                aria-label="마감일 바꾸기"
                onBlur={(e) => {
                  if (e.target.value && e.target.value !== t.dueOn) patch(t.id, { dueOn: e.target.value }, "마감을 바꿨어요");
                }}
              />
              <Button size="sm" onClick={() => patch(t.id, { status: "done" }, "다 했어요로 바꿨어요")} disabled={busy}>
                다 했어요
              </Button>
              <Button size="sm" variant="outline" onClick={() => remove(t.id)} disabled={busy}>
                지우기
              </Button>
            </li>
          ))}
        </ul>
      </section>

      {done.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">최근 끝낸 할 일</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {done.map((t) => (
              <li key={t.id} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">{name(t)}</p>
                  <p className="text-muted-foreground line-through">{t.title}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => patch(t.id, { status: "open" }, "다시 열었어요")} disabled={busy}>
                  다시 열기
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
