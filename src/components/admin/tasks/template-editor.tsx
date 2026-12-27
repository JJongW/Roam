"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stepLabel } from "@/lib/tokki/templates";
import { SLACK_PEOPLE, SLACK_PERSON_NAMES } from "@/lib/slack/mentions";
import type { OpsTemplate, OpsTemplateStep } from "@/lib/types";

type DraftStep = Omit<OpsTemplateStep, "key"> & { key: string | null; uid: string };

const selectClass =
  "flex h-11 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

let seq = 0;
const nextUid = () => `d${(seq += 1)}`;
const toDraft = (s: OpsTemplateStep): DraftStep => ({ ...s, uid: nextUid() });

/** 틀 목록과 새 틀. 틀마다 카드 하나에서 이름, 기본 틀, 단계(이름, 기준, D-n, 기본 담당, 순서)를 고치고 저장한다. */
export function TemplateEditor({ templates }: { templates: OpsTemplate[] }) {
  return (
    <div className="space-y-4">
      {templates.map((t) => (
        <TemplateCard key={`${t.id}:${t.updatedAt}`} template={t} />
      ))}
      <TemplateCard template={null} />
    </div>
  );
}

function TemplateCard({ template }: { template: OpsTemplate | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(template !== null);
  const [name, setName] = useState(template?.name ?? "");
  const [isDefault, setIsDefault] = useState(template?.isDefault ?? false);
  const [steps, setSteps] = useState<DraftStep[]>(
    template ? template.steps.map(toDraft) : [{ key: null, uid: nextUid(), title: "", from: "start", offset: -7 }],
  );

  const update = (uid: string, patch: Partial<DraftStep>) => setSteps((list) => list.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) =>
    setSteps((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  async function run(fn: () => Promise<unknown>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(okText);
      router.refresh();
      if (!template) {
        setName("");
        setSteps([{ key: null, uid: nextUid(), title: "", from: "start", offset: -7 }]);
        setOpen(false);
      }
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const body = () => ({
    name,
    isDefault,
    steps: steps.map(({ key, title, from, offset, assignee }) => ({ key, title, from, offset, assignee: assignee?.trim() || null })),
  });
  const save = () =>
    run(() => (template ? api.put(`/api/admin/tasks/templates/${template.id}`, body()) : api.post("/api/admin/tasks/templates", body())), template ? "틀을 고쳤어요" : "틀을 만들었어요");
  const remove = () => template && run(() => api.del(`/api/admin/tasks/templates/${template.id}`), "틀을 지웠어요");

  if (!template && !open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> 새 틀
      </Button>
    );
  }

  const valid = name.trim() && steps.length > 0 && steps.every((s) => s.title.trim() && Number.isInteger(s.offset));

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input className="max-w-xs" placeholder="틀 이름" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="틀 이름" />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={isDefault}
            disabled={template?.isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
          />
          새 박람회의 기본 틀
        </label>
        {template?.isDefault && <span className="text-xs text-muted-foreground">다른 틀을 기본으로 고르면 꺼져요</span>}
      </div>

      <ul className="divide-y divide-border rounded-xl border border-border">
        {steps.map((s, i) => (
          <li key={s.uid} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="w-6 text-sm text-muted-foreground">{i + 1}.</span>
            <Input
              className="min-w-48 flex-1"
              placeholder="단계 이름"
              value={s.title}
              onChange={(e) => update(s.uid, { title: e.target.value })}
              maxLength={120}
              aria-label={`${i + 1}번 단계 이름`}
            />
            <select
              className={selectClass}
              value={s.from}
              onChange={(e) => update(s.uid, { from: e.target.value as DraftStep["from"] })}
              aria-label={`${i + 1}번 단계 기준`}
            >
              <option value="start">시작일 기준</option>
              <option value="end">끝날 기준</option>
            </select>
            <Input
              type="number"
              className="w-24"
              value={Number.isFinite(s.offset) ? s.offset : ""}
              onChange={(e) => update(s.uid, { offset: e.target.value === "" ? NaN : Number(e.target.value) })}
              aria-label={`${i + 1}번 단계 며칠(음수면 전)`}
            />
            <span className="w-20 text-sm text-muted-foreground">{Number.isInteger(s.offset) ? stepLabel(s) : ""}</span>
            <select
              className={selectClass}
              value={s.assignee ?? ""}
              onChange={(e) => update(s.uid, { assignee: e.target.value || null })}
              aria-label={`${i + 1}번 단계 기본 담당`}
            >
              <option value="">담당 없음</option>
              {SLACK_PERSON_NAMES.map((p) => (
                <option key={p} value={SLACK_PEOPLE[p].label}>
                  {SLACK_PEOPLE[p].label}
                </option>
              ))}
              {s.assignee && !SLACK_PERSON_NAMES.some((p) => SLACK_PEOPLE[p].label === s.assignee) && <option value={s.assignee}>{s.assignee}</option>}
            </select>
            <Button size="sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로">
              <ArrowUp className="size-4" />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label="아래로">
              <ArrowDown className="size-4" />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSteps((l) => l.filter((x) => x.uid !== s.uid))} aria-label="단계 빼기">
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        며칠은 기준일에서 센 날이에요. 시작일 기준 -30은 D-30, 0은 D-day예요. 끝날 기준 2는 마지막 날 이틀 뒤예요.
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => setSteps((l) => [...l, { key: null, uid: nextUid(), title: "", from: "start", offset: -7 }])}
          disabled={steps.length >= 30}
        >
          <Plus className="size-4" /> 단계 더하기
        </Button>
        <Button className="ml-auto" onClick={save} disabled={busy || !valid}>
          {template ? "저장" : "틀 만들기"}
        </Button>
        {template && !template.isDefault && (
          <Button variant="outline" onClick={remove} disabled={busy}>
            틀 지우기
          </Button>
        )}
        {!template && (
          <Button variant="ghost" onClick={() => setOpen(false)}>
            닫기
          </Button>
        )}
      </div>
    </section>
  );
}
