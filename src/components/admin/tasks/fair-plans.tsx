"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import type { OpsFairPlan, OpsTask } from "@/lib/types";

export interface FairPlanRow {
  id: string;
  name: string;
  period: string;
  plan: Pick<OpsFairPlan, "status" | "templateId" | "skipped" | "slackTs"> | null;
  /** 번호가 붙은 줄(제안이면 넣은 줄과 뺀 줄, 확정이면 할 일). */
  rows: Pick<OpsTask, "id" | "title" | "dueOn" | "status" | "picked" | "slackNo" | "source">[];
  /** 틀 단계 줄의 설명("D-30" 등). 열쇠는 할 일 id. */
  labels: Record<string, string>;
}

const selectClass =
  "flex h-11 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

/**
 * 박람회마다 틀 고르기, 단계 넣고 빼기, 마감, 고른 것 확정(0081). 슬랙 추천안과 같은 함수(/api/admin/tasks/plans)를 지난다.
 * 여기서 고친 것은 맥 워커가 다음 회차(5분 안)에 슬랙 메시지에도 다시 그린다.
 */
export function FairPlans({
  fairs,
  templates,
}: {
  fairs: FairPlanRow[];
  templates: { id: string; name: string; steps: number; isDefault: boolean }[];
}) {
  if (fairs.length === 0) return <p className="text-sm text-muted-foreground">다가오는 박람회가 없어요.</p>;
  return (
    <div className="space-y-3">
      {fairs.map((f) => (
        <FairPlanCard key={f.id} fair={f} templates={templates} />
      ))}
    </div>
  );
}

function FairPlanCard({ fair, templates }: { fair: FairPlanRow; templates: { id: string; name: string; steps: number; isDefault: boolean }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const defaultId = templates.find((t) => t.isDefault)?.id ?? templates[0]?.id ?? "";
  const [newTpl, setNewTpl] = useState(fair.plan?.templateId ?? defaultId);
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const plan = fair.plan;
  const tplName = templates.find((t) => t.id === plan?.templateId)?.name;
  const picked = fair.rows.filter((r) => r.picked).length;

  async function act(body: Record<string, unknown>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/tasks/plans/${fair.id}`, body);
      toast.success(okText);
      router.refresh();
      return true;
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const badge = !plan ? "제안 없음" : plan.status === "proposed" ? "제안 중" : `확정${tplName ? `(${tplName})` : ""}`;

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <p className="font-semibold">{fair.name}</p>
      <p className="text-sm text-muted-foreground">{fair.period}</p>
      <span
        className={cn(
          "rounded-full px-2 py-0.5 text-xs font-medium",
          plan?.status === "proposed" ? "bg-primary/15 text-primary" : "bg-secondary text-muted-foreground",
        )}
      >
        {badge}
      </span>
      {plan && !plan.slackTs && <span className="text-xs text-muted-foreground">슬랙에 아직 안 올라감</span>}
    </div>
  );

  if (plan?.status === "confirmed") {
    return (
      <details className="rounded-2xl border border-border bg-card p-4">
        <summary className="cursor-pointer list-none">{header}</summary>
        <ul className="mt-3 space-y-1 text-sm">
          {fair.rows.map((r) => (
            <li key={r.id} className={cn(r.status === "done" && "text-muted-foreground line-through")}>
              {r.slackNo}. {r.title}, {r.dueOn}까지
            </li>
          ))}
          {fair.rows.length === 0 && <li className="text-muted-foreground">확정한 할 일이 없어요.</li>}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">확정한 할 일은 달력이나 아래 할 일 목록에서 고쳐요.</p>
      </details>
    );
  }

  const templateSelect = (
    <select className={cn(selectClass, "min-w-48")} value={newTpl} onChange={(e) => setNewTpl(e.target.value)} aria-label="틀">
      {templates.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}({t.steps}단계)
        </option>
      ))}
    </select>
  );

  if (!plan) {
    return (
      <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
        {header}
        <p className="text-sm text-muted-foreground">
          달력토끼가 이 박람회를 아직 못 봤어요. 여기서 틀을 고르면 그 제안이 슬랙 #일정에 올라가요.
        </p>
        <div className="flex flex-wrap gap-2">
          {templateSelect}
          <Button onClick={() => act({ action: "template", templateId: newTpl }, "제안을 만들었어요")} disabled={busy || !newTpl}>
            이 틀로 제안 만들기
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-primary/30 bg-card p-4">
      {header}
      <div className="flex flex-wrap items-center gap-2">
        {templateSelect}
        <Button
          variant="outline"
          onClick={() => act({ action: "template", templateId: newTpl }, "틀을 바꿨어요")}
          disabled={busy || !newTpl || newTpl === plan.templateId}
        >
          이 틀로 바꾸기
        </Button>
        <p className="text-xs text-muted-foreground">틀을 바꾸면 틀 단계는 새로 깔리고, 직접 더한 줄은 남아요.</p>
      </div>
      {plan.skipped.length > 0 && (
        <p className="text-sm text-muted-foreground">마감이 이미 지난 단계 {plan.skipped.length}건은 뺐어요({plan.skipped.join(", ")}).</p>
      )}
      <ul className="divide-y divide-border rounded-xl border border-border">
        {fair.rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={r.picked}
                disabled={busy}
                onChange={(e) => act({ action: "pick", taskId: r.id, picked: e.target.checked }, e.target.checked ? "넣었어요" : "뺐어요")}
              />
              <span className={cn("min-w-0", !r.picked && "text-muted-foreground line-through")}>
                {r.slackNo}. {r.title}
              </span>
              <span className="text-xs text-muted-foreground">{fair.labels[r.id] ?? (r.source === "slack" ? "스레드로 더함" : "직접 더함")}</span>
            </label>
            <Input
              type="date"
              defaultValue={r.dueOn}
              className="w-40"
              aria-label={`${r.title} 마감`}
              onBlur={(e) => {
                if (e.target.value && e.target.value !== r.dueOn) act({ action: "due", taskId: r.id, dueOn: e.target.value }, "마감을 바꿨어요");
              }}
            />
          </li>
        ))}
        {fair.rows.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">이 틀로 만들 단계가 없어요.</li>}
      </ul>
      <div className="grid gap-2 md:grid-cols-[2fr_1fr_auto]">
        <Input placeholder="단계 더하기" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} aria-label="더할 단계 마감" />
        <Button
          variant="outline"
          disabled={busy || !title.trim() || !dueOn}
          onClick={async () => {
            if (await act({ action: "add", title, dueOn }, "단계를 더했어요")) {
              setTitle("");
              setDueOn("");
            }
          }}
        >
          더하기
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">
          고른 것 {picked}건. 확정 전에는 8시, 12시, 18시 알림에 실리지 않아요.
        </p>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button className="ml-auto" disabled={busy}>
              고른 것 확정
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>할 일 확정</AlertDialogTitle>
              <AlertDialogDescription>고른 {picked}건을 할 일로 올려요. 확정하면 틀은 바꿀 수 없어요.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction onClick={() => act({ action: "confirm" }, "확정했어요")}>확정</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
