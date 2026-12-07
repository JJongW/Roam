"use client";

import { useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { BOT_STATE_LABEL, kickstartCommand, type BotCard, type BotState } from "@/lib/ops/bots";
import type { ApprovalItem } from "@/lib/ops/approvals";
import type { BotHeartbeat } from "@/lib/types";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * 자동화 화면(시안 자동화 A): ① 늦거나 실패한 봇 줄 ② 승인 대기 ③ 봇과 워커 카드 ④ 최근 실패.
 * 시안의 예시 값은 쓰지 않는다. 기록이 없으면 "기록 없음".
 * 시안에 있던 "다시 돌리기", "로그 줄 보기"는 만들지 않았다(새 흐름). 맥 잡 재시작은 버튼 없이 명령 복사만(PRD 인터뷰 7).
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function ago(iso: string, nowMs: number) {
  const min = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min}분 전`;
  if (min < 48 * 60) return `${Math.round(min / 60)}시간 전`;
  return `${Math.round(min / 1440)}일 전`;
}

const STATE_TONE: Record<BotState, string> = {
  ok: "bg-success/15 text-success",
  failed: "bg-destructive/10 text-destructive",
  late: "bg-warning/15 text-warning",
  none: "bg-secondary text-muted-foreground",
};

const ALERT_TONE: Record<"failed" | "late", string> = { failed: "text-destructive", late: "text-warning" };

export function AutomationView({
  cards,
  failures,
  runsError,
  approvals,
  approvalErrors,
  canApprove,
  nowMs,
  windowDays,
}: {
  cards: BotCard[];
  failures: (BotHeartbeat & { botName: string })[];
  runsError: boolean;
  approvals: ApprovalItem[];
  approvalErrors: string[];
  canApprove: boolean;
  nowMs: number;
  windowDays: number;
}) {
  const alerts = cards.flatMap((c) =>
    c.keyViews
      .filter((k) => k.state === "failed" || k.state === "late")
      .map((k) => ({
        key: k.key,
        level: k.state as "failed" | "late",
        text:
          k.state === "failed"
            ? `${c.name}${c.keys.length > 1 ? ` ${k.label}` : ""} 마지막 실행이 실패했어요${k.last?.error ? `: ${k.last.error}` : ""}`
            : `${c.name}${c.keys.length > 1 ? ` ${k.label}` : ""} 기록이 ${k.last ? ago(k.last.finishedAt, nowMs) : ""} 뒤로 없어요. 맥이 꺼져 있었을 수 있어요`,
      })),
  );

  return (
    <div data-admin-wide className="grid gap-7">
      <header className="space-y-1">
        <h1 className="text-2xl font-extrabold">봇과 워커</h1>
        <p className="text-sm text-muted-foreground">
          승인 없이 하는 일은 읽기와 보고, 빈칸 채우기, 보드 상태 바꾸기뿐이에요. 나머지는 승인을 받아요.
        </p>
      </header>

      {runsError ? (
        <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          실행 기록을 읽지 못했어요. 봇 실행 기록 표(0085)가 운영에 들어간 뒤부터 보여요.
        </p>
      ) : (
        alerts.length > 0 && (
          <section aria-label="경고" className="grid gap-2">
            {alerts.map((a) => (
              <div key={a.key} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
                <span className={cn("shrink-0 text-xs font-bold", ALERT_TONE[a.level])}>{a.level === "failed" ? "실패" : "늦음"}</span>
                <p className="min-w-0 flex-1">{a.text}</p>
              </div>
            ))}
          </section>
        )
      )}

      <Approvals items={approvals} errors={approvalErrors} canApprove={canApprove} />

      <section className="grid gap-3" aria-label="봇과 워커">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-lg font-extrabold">봇과 워커 {cards.length}개</h2>
          <p className="text-xs text-muted-foreground">초록 꼬리표는 승인 없이 하는 일, 주황은 승인을 받는 일이에요. 최근 {windowDays}일 기록이에요</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => (
            <BotCardView key={c.id} card={c} nowMs={nowMs} />
          ))}
        </div>
      </section>

      <section className="grid gap-3" aria-label="최근 실패">
        <h2 className="text-lg font-extrabold">최근 실패</h2>
        {failures.length === 0 ? (
          <p className="text-sm text-muted-foreground">기록 없음</p>
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-semibold">시각</th>
                  <th className="px-2 py-2 font-semibold">누가</th>
                  <th className="px-4 py-2 font-semibold">무엇이 왜</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {failures.map((f) => (
                  <tr key={f.id}>
                    <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">{when(f.finishedAt)}</td>
                    <td className="px-2 py-2 whitespace-nowrap">{f.botName}</td>
                    <td className="px-4 py-2">{f.error ?? f.summary ?? "이유 기록 없음"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>
    </div>
  );
}

function Approvals({ items, errors, canApprove }: { items: ApprovalItem[]; errors: string[]; canApprove: boolean }) {
  /** 이 화면에서 처리했거나 슬랙에서 먼저 처리된 것. */
  const [settled, setSettled] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(item: ApprovalItem, decision: "approve" | "reject") {
    const key = `${item.kind}:${item.id}`;
    setBusy(key);
    try {
      const r = await api.post<{ state: "done" | "elsewhere" | "unchanged" }>("/api/admin/automation/approvals", {
        kind: item.kind,
        id: item.id,
        decision,
      });
      if (r.state === "unchanged") toast.message("바뀌지 않았어요. 슬랙 스레드를 봐 주세요");
      else
        setSettled((s) => ({
          ...s,
          [key]: r.state === "elsewhere" ? "처리됨(슬랙에서 먼저)" : `처리됨(${decision === "approve" ? item.approveLabel : item.rejectLabel})`,
        }));
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "처리하지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="grid gap-3" aria-label="승인 대기">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-lg font-extrabold">승인 대기 {items.length}건</h2>
        <p className="text-xs text-muted-foreground">승인하면 바로 돌아요. 슬랙에서 먼저 누르면 여기서도 처리됨으로 바뀌어요</p>
      </div>
      {!canApprove && items.length > 0 && (
        <p className="rounded-xl bg-secondary px-4 py-2.5 text-sm text-muted-foreground">
          이 관리자 계정은 슬랙 승인자와 이어져 있지 않아 여기서 승인할 수 없어요. 슬랙에서 승인해 주세요.
        </p>
      )}
      {errors.map((e) => (
        <p key={e} className="text-sm text-destructive">
          {e}
        </p>
      ))}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <div className="grid gap-2">
          {items.map((item) => {
            const key = `${item.kind}:${item.id}`;
            const done = settled[key];
            return (
              <Card key={key} className="flex flex-wrap items-center gap-3 p-4">
                <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-bold text-warning">{item.verb}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{item.title}</p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {item.from}, {when(item.createdAt)}. {item.detail}
                  </p>
                </div>
                {done ? (
                  <span className="text-sm font-semibold text-muted-foreground">{done}</span>
                ) : (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={!canApprove || !!busy} onClick={() => decide(item, "reject")}>
                      {item.rejectLabel}
                    </Button>
                    <Button size="sm" disabled={!canApprove || !!busy} onClick={() => decide(item, "approve")}>
                      {busy === key ? <Loader2 className="animate-spin" /> : item.approveLabel}
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}

function BotCardView({ card, nowMs }: { card: BotCard; nowMs: number }) {
  return (
    <Card className="grid content-start gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-extrabold">{card.name}</p>
          <p className="text-xs text-muted-foreground">
            {card.where}. {card.schedule}
          </p>
          {card.recordedBy && <p className="text-xs text-muted-foreground">대신 기록({card.recordedBy}가 읽음)</p>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-bold", STATE_TONE[card.state])}>{BOT_STATE_LABEL[card.state]}</span>
      </div>

      <dl className="grid gap-1 text-sm">
        {card.keyViews.map((k) => (
          <div key={k.key} className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">{card.keys.length > 1 ? k.label : "마지막"}</dt>
            <dd className="min-w-0">
              {k.last ? (
                <>
                  {when(k.last.finishedAt)} <span className="text-muted-foreground">({ago(k.last.finishedAt, nowMs)})</span>
                  {k.lastRun?.summary && <span className="block truncate text-xs text-muted-foreground">{k.lastRun.summary}</span>}
                </>
              ) : (
                <span className="text-muted-foreground">기록 없음</span>
              )}
            </dd>
          </div>
        ))}
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">실패</dt>
          <dd className={cn(card.failures > 0 && "font-semibold text-destructive")}>{card.failures}건</dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-1.5">
        {card.auto.map((t) => (
          <span key={t} className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
            {t}
          </span>
        ))}
        {card.approval.map((t) => (
          <span key={t} className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning">
            {t}
          </span>
        ))}
      </div>

      <div className="space-y-1">
        <p className="text-xs font-bold text-muted-foreground">최근 실행</p>
        {card.recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">기록 없음</p>
        ) : (
          <ol className="space-y-0.5 text-xs">
            {card.recent.map((r) => (
              <li key={r.id} className="flex gap-2">
                <span className="shrink-0 text-muted-foreground">{when(r.finishedAt)}</span>
                <span className={cn("min-w-0 truncate", !r.ok && "text-destructive")}>
                  {r.ok ? (r.summary ?? "성공") : `실패${r.error ? `: ${r.error}` : ""}`}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {card.launchd && (
        <div className="flex flex-wrap gap-1.5">
          {card.launchd.map((label) => (
            <Button
              key={label}
              size="sm"
              variant="ghost"
              onClick={() =>
                navigator.clipboard
                  .writeText(kickstartCommand(label))
                  .then(() => toast.success("다시 띄우는 명령을 복사했어요. 맥 터미널에 붙여 넣어 주세요"))
                  .catch(() => toast.error("복사하지 못했어요"))
              }
            >
              <Copy />
              {card.launchd!.length > 1 ? `${label.replace("kr.roam.", "")} 다시 띄우기 명령` : "다시 띄우기 명령 복사"}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
