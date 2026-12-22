"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, ApiClientError } from "@/lib/api/client";
import { notifySummary, notifyViaLabel, type NotifyView } from "@/lib/card-news/board-link";
import { formatKst } from "@/lib/card-news/model";
import { CARD_NEWS_NOTIFY_VIA, type CardNewsNotifyVia } from "@/lib/types";
import { cn } from "@/lib/utils";

/** 조사까지 붙인 보낸 곳("DM으로", "메일로"). */
const VIA_TO: Record<CardNewsNotifyVia, string> = { dm: "DM으로", email: "메일로" };

/**
 * 올린 편의 게시 알림 칸(2026-12-22). 성과 표 한 줄 안에 "알림 보낼 곳 N곳 / 보냄 M곳"을 접어 두고, 펼치면 브랜드마다 장 번호,
 * 보낸 곳(DM, 메일), 보낸 시각이 보인다. 알림은 이 화면이 보내지 않는다. 보낸 사람(Aside)이 "DM으로 보냄"을 눌러 남기고,
 * 같은 순간 연락 보드 체크 "게시 알림 보냄"도 켜진다. 브랜드 태그 없는 행사 안내편은 "알림 안 함"으로 둔다(0111).
 */
export function PostNotify(p: { episodeId: string; label: string; view: NotifyView; boardError: boolean; skipReady: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const v = p.view;

  async function post(body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    try {
      const res = await api.post<{ board?: { ok: boolean; reason?: string } | null }>(`/api/admin/tasks/card-news/${p.episodeId}`, body);
      toast.success(okMsg);
      if (res.board && !res.board.ok) toast.warning(`연락 보드에는 못 남겼어요. ${res.board.reason ?? ""}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const open = !v.skip && v.total > 0 && v.sent < v.total;
  return (
    <details className="mt-1">
      <summary className={cn("cursor-pointer font-semibold", open ? "text-destructive" : "text-primary")}>{notifySummary(v)}</summary>
      <div className="mt-2 grid w-80 gap-1.5">
        {v.skip ? (
          <p className="text-muted-foreground">이 편은 게시 알림을 보내지 않아요.</p>
        ) : (
          <ul className="grid gap-1" aria-label={`${p.label} 게시 알림`}>
            {v.rows.map((r) => (
              <li key={r.participantId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {r.slideNo != null && <span className="tabular-nums text-muted-foreground">{r.slideNo}장</span>}
                <b className="font-semibold">{r.name}</b>
                {r.sentAt ? (
                  <>
                    <span>
                      {notifyViaLabel(r.via)}, {formatKst(r.sentAt)}
                      {r.from === "board" && <span className="text-muted-foreground"> 보드 체크</span>}
                    </span>
                    <button
                      type="button"
                      className="font-semibold text-muted-foreground hover:underline"
                      disabled={busy}
                      onClick={() => post({ action: "notify", participantId: r.participantId, via: null }, `${r.name} 알림 기록을 지웠어요`)}
                    >
                      되돌리기
                    </button>
                  </>
                ) : (
                  <span className="flex gap-1">
                    {CARD_NEWS_NOTIFY_VIA.map((via: CardNewsNotifyVia) => (
                      <Button
                        key={via}
                        size="sm"
                        variant={r.defaultVia === via ? "outline" : "ghost"}
                        className="h-6 px-1.5 text-xs"
                        disabled={busy}
                        onClick={() => post({ action: "notify", participantId: r.participantId, via }, `${r.name} 알림을 ${VIA_TO[via]} 보냈다고 남겼어요`)}
                      >
                        {VIA_TO[via]} 보냄
                      </Button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {!v.perEpisode && !v.skip && v.rows.length > 0 && (
          <p className="text-muted-foreground">편마다 남기는 칸은 마이그레이션 0111 뒤에 생겨요. 지금은 연락 보드 체크로만 남아요.</p>
        )}
        {p.boardError && <p className="text-muted-foreground">연락 보드를 못 읽어 보드 체크와 연락 채널은 빠졌어요.</p>}
        {p.skipReady && (
          <button
            type="button"
            className="w-fit font-semibold text-primary hover:underline"
            disabled={busy}
            onClick={() => post({ action: "notifySkip", skip: !v.skip }, v.skip ? "게시 알림 목록을 다시 켰어요" : "이 편은 알림 안 함으로 표시했어요")}
          >
            {v.skip ? "알림 안 함 풀기" : "이 편은 알림 안 함"}
          </button>
        )}
      </div>
    </details>
  );
}
