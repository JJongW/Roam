"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api, ApiClientError } from "@/lib/api/client";
import { kstDay, kstTime, mmdd } from "@/lib/card-news/calendar";

export interface IgPostOption {
  mediaId: string;
  postedAt: string;
  captionHead: string | null;
  permalink: string | null;
  /** 이미 다른 편과 이어져 있으면 그 편 이름. */
  takenBy: string | null;
}

const when = (iso: string) => `${mmdd(kstDay(iso))} ${kstTime(iso)}`;
const optionText = (p: IgPostOption) => `${when(p.postedAt)} ${p.captionHead ?? "캡션 기록 없음"}${p.takenBy ? ` (이어진 편: ${p.takenBy})` : ""}`;

/**
 * 인스타 게시물 잇기(2026-12-07 PRD 인터뷰 8). 이미 올린 게시물을 이 편에 붙인다. 고를 수 있는 건 수집한 게시물뿐이다
 * (매일 13시 30분 cron, 최근 90일). ig:publish --episode로 올린 편은 게시하면서 이미 이어진다.
 */
export function IgLinkCard({
  episodeId,
  linkedId,
  options,
  readError,
}: {
  episodeId: string;
  linkedId: string | null;
  options: IgPostOption[];
  readError: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState("");
  const linked = linkedId ? (options.find((o) => o.mediaId === linkedId) ?? null) : null;

  async function send(mediaId: string | null, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${episodeId}`, { action: "media", mediaId });
      toast.success(okText);
      setPick("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "잇지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="grid gap-3 p-5" aria-label="인스타 게시물 잇기">
      <h2 className="text-base font-bold">인스타 게시물 잇기</h2>
      {linkedId ? (
        <div className="grid gap-2 text-sm">
          <p>
            이어진 게시물:{" "}
            {linked ? <b>{optionText({ ...linked, takenBy: null })}</b> : <span className="text-muted-foreground">media {linkedId}(최근 90일 수집 기록 없음)</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            {linked?.permalink && (
              <a href={linked.permalink} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary hover:underline">
                인스타에서 보기
              </a>
            )}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => send(null, "잇기를 풀었어요")}>
              잇기 풀기
            </Button>
          </div>
        </div>
      ) : readError ? (
        <p className="text-sm text-muted-foreground">인스타 기록을 읽지 못했어요. 마이그레이션 0088을 적용했는지 확인해 주세요.</p>
      ) : options.length === 0 ? (
        <p className="text-sm text-muted-foreground">수집한 게시물 기록 없음. 수집은 매일 13시 30분이에요.</p>
      ) : (
        <div className="grid gap-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            이미 올린 게시물 고르기
            <select
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              disabled={busy}
              className="h-11 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            >
              <option value="">게시물을 골라 주세요</option>
              {options.map((o) => (
                <option key={o.mediaId} value={o.mediaId} disabled={!!o.takenBy}>
                  {optionText(o)}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" disabled={busy || !pick} onClick={() => send(pick, "게시물을 이었어요")}>
            잇기
          </Button>
          <p className="text-xs text-muted-foreground">이으면 이 편이 올림으로 바뀌고, 지표의 행사별과 인스타 탭에 숫자가 보여요.</p>
        </div>
      )}
    </Card>
  );
}
