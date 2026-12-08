"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  CARD_NEWS_CONFIRM_LABEL,
  CARD_NEWS_STATUS_LABEL,
  formatKst,
  fromKstInput,
  toKstInput,
  waitingBrands,
} from "@/lib/card-news/model";
import { CARD_NEWS_CONFIRMS, CARD_NEWS_STATUSES, type CardNewsConfirm, type CardNewsEpisode, type CardNewsStatus } from "@/lib/types";

export interface CardNewsFairRow {
  id: string;
  name: string;
  period: string;
  summary: string;
  next: string | null;
  episodes: CardNewsEpisode[];
}

const selectClass =
  "flex h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

const STATUS_TONE: Record<CardNewsStatus, string> = {
  planning: "bg-secondary text-muted-foreground",
  making: "bg-secondary text-foreground",
  brand_review: "bg-warning/20 text-foreground",
  ready: "bg-primary/15 text-primary",
  scheduled: "bg-primary/15 text-primary",
  posted: "bg-success/20 text-foreground",
  held: "bg-secondary text-muted-foreground",
};

/**
 * 박람회마다 카드뉴스 편 현황(0084). 한 줄 요약, 다음 할 일, 편 목록.
 * 누르는 것은 상태, 올릴 시각, 올림 표시(앱으로 직접 올린 편), 브랜드 확인, 메모뿐이다. 나머지는 헤더가 파일로 맞춘다.
 */
export function CardNewsBoard({ fairs }: { fairs: CardNewsFairRow[] }) {
  if (fairs.length === 0) return <p className="text-sm text-muted-foreground">카드뉴스 편이 있는 박람회가 없어요.</p>;
  return (
    <div className="space-y-6">
      {fairs.map((f) => (
        <section key={f.id} className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="font-semibold">{f.name}</h2>
            <p className="text-sm text-muted-foreground">{f.period}</p>
          </div>
          <p className="text-sm font-medium">{f.summary}</p>
          {f.next && <p className="text-sm text-muted-foreground">다음: {f.next}</p>}
          <ul className="divide-y divide-border rounded-xl border border-border">
            {f.episodes.map((e) => (
              <EpisodeRow key={e.id} ep={e} />
            ))}
            {f.episodes.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">아직 편이 없어요.</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}

function EpisodeRow({ ep }: { ep: CardNewsEpisode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [planned, setPlanned] = useState(toKstInput(ep.plannedAt));
  const [postedAt, setPostedAt] = useState(toKstInput(ep.postedAt));
  const [permalink, setPermalink] = useState(ep.permalink ?? "");
  const [note, setNote] = useState(ep.note ?? "");
  const waiting = waitingBrands(ep);
  const confirmed = ep.brands.length - waiting.length;

  async function act(body: Record<string, unknown>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${ep.id}`, body);
      toast.success(okText);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const when = ep.postedAt
    ? `${formatKst(ep.postedAt)} 올림`
    : ep.status === "posted"
      ? "올림(시각 모름)"
      : ep.plannedAt
        ? ep.plannedTentative
          ? `${new Date(Date.parse(ep.plannedAt) + 9 * 3_600_000).toISOString().slice(5, 10)} 제안, 시각 미정`
          : `${formatKst(ep.plannedAt)} 올릴 예정`
        : null;

  return (
    <li className="space-y-2 px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm tabular-nums text-muted-foreground">{ep.no}편</span>
        <span className="min-w-0 font-medium">{ep.title}</span>
        {ep.slideCount != null && <span className="text-xs text-muted-foreground">{ep.slideCount}장</span>}
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[ep.status])}>{CARD_NEWS_STATUS_LABEL[ep.status]}</span>
        {ep.brands.length > 0 && (
          <span className={cn("text-xs", waiting.length ? "text-foreground" : "text-muted-foreground")}>
            브랜드 확인 {confirmed}/{ep.brands.length}
            {waiting.length > 0 && `, 기다림: ${waiting.map((b) => b.name || b.participantId).join(", ")}`}
          </span>
        )}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "접기" : "고치기"}
        </Button>
      </div>
      {(when || ep.permalink || ep.note) && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {when && <span>{when}</span>}
          {ep.permalink && (
            <a href={ep.permalink} target="_blank" rel="noreferrer" className="text-primary hover:underline">
              게시물 열기
            </a>
          )}
          {ep.note && <span className="min-w-0 break-words">{ep.note}</span>}
        </div>
      )}
      {open && (
        <div className="space-y-3 rounded-xl bg-secondary/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm text-muted-foreground" htmlFor={`st-${ep.id}`}>
              상태
            </label>
            <select
              id={`st-${ep.id}`}
              className={selectClass}
              value={ep.status}
              disabled={busy}
              onChange={(e) => act({ action: "status", status: e.target.value }, "상태를 바꿨어요")}
            >
              {CARD_NEWS_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {CARD_NEWS_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="datetime-local" value={planned} onChange={(e) => setPlanned(e.target.value)} className="w-auto" aria-label="올릴 시각(한국 시각)" />
            <Button variant="outline" size="sm" disabled={busy} onClick={() => act({ action: "plan", plannedAt: fromKstInput(planned) }, planned ? "올릴 시각을 정했어요" : "올릴 시각을 지웠어요")}>
              올릴 시각 저장
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="datetime-local" value={postedAt} onChange={(e) => setPostedAt(e.target.value)} className="w-auto" aria-label="올린 시각(한국 시각)" />
            <Input placeholder="게시물 주소(선택)" value={permalink} onChange={(e) => setPermalink(e.target.value)} className="min-w-48 flex-1" />
            <Button
              size="sm"
              disabled={busy || !fromKstInput(postedAt)}
              onClick={() => act({ action: "posted", postedAt: fromKstInput(postedAt), permalink: permalink.trim() || null }, "올림으로 표시했어요")}
            >
              올림으로 표시
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input placeholder="메모" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="min-w-48 flex-1" />
            <Button variant="outline" size="sm" disabled={busy || note === (ep.note ?? "")} onClick={() => act({ action: "note", note: note.trim() || null }, "메모를 저장했어요")}>
              메모 저장
            </Button>
          </div>
          {ep.brands.length > 0 && (
            <ul className="space-y-1">
              {ep.brands.map((b) => (
                <li key={b.participantId} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-10 font-mono text-xs tabular-nums text-muted-foreground">{b.slideNo != null ? `${b.slideNo}장` : ""}</span>
                  <span className="min-w-0 flex-1">{b.name || b.participantId}</span>
                  <select
                    className={selectClass}
                    value={b.confirm}
                    disabled={busy}
                    aria-label={`${b.name} 확인 상태`}
                    onChange={(e) => act({ action: "brand", participantId: b.participantId, confirm: e.target.value as CardNewsConfirm }, "브랜드 확인을 바꿨어요")}
                  >
                    {CARD_NEWS_CONFIRMS.map((c) => (
                      <option key={c} value={c}>
                        {CARD_NEWS_CONFIRM_LABEL[c]}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
          {ep.exportDir && <p className="break-all text-xs text-muted-foreground">폴더 {ep.exportDir}</p>}
        </div>
      )}
    </li>
  );
}
