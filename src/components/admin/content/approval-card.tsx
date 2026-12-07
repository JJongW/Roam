"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api, ApiClientError } from "@/lib/api/client";
import { approveBlock, publishRoute } from "@/lib/card-news/approval";
import { EPISODE_STATE_LABEL, kstDay, kstTime, mmdd, type EpisodeState } from "@/lib/card-news/calendar";
import type { CardNewsStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ApprovalCardProps {
  episodeId: string;
  eyebrow: string;
  title: string;
  status: CardNewsStatus;
  state: EpisodeState;
  plannedAt: string | null;
  postedAt: string | null;
  permalink: string | null;
  slideCount: number | null;
  brandCount: number;
  preview: { slideUrls: string[]; caption: string; preparedAt: string } | null;
  /** 지금 미리보기와 시각에 맞는 승인. */
  approval: { approvedBy: string; approvedAt: string; plannedAt: string } | null;
  /** 지난 승인이 있지만 그 뒤 미리보기나 시각이 바뀜. */
  staleApproval: boolean;
  /** 이 관리자 계정이 승인자인가(자동화 화면과 같은 adminApproverSlackId 기준). */
  canApprove: boolean;
}

const when = (iso: string) => `${mmdd(kstDay(iso))} ${kstTime(iso)}`;

const BADGE: Record<EpisodeState, string> = {
  posted: "bg-success/10 text-success",
  waiting: "bg-primary/10 text-primary",
  approved: "bg-primary/10 text-primary",
  proposed: "bg-secondary text-muted-foreground",
};

/** 아직 기록이 어디에도 남지 않는 승인 직전 검사(결정 문서 "제안"). 칸만 두고 "기록 없음"으로 보인다. */
const CHECKS = ["윤문과 문구 검사", "브랜드 규칙 검토", "허락 문", "드라이런(업로드 준비까지)"];

function Tile({ label, value }: { label: string; value: string }) {
  const none = value === "기록 없음";
  return (
    <div className="grid gap-1 rounded-xl bg-secondary px-3 py-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <strong className={cn("font-extrabold tabular", none ? "text-sm text-muted-foreground" : "text-lg")}>{value}</strong>
    </div>
  );
}

/**
 * 시안 A 오른쪽 결정 카드(게시 승인). 카드 장을 한 장씩 다 넘겨 보고 캡션을 끝까지 읽어야 승인 버튼이 켜진다.
 * 승인은 누가, 언제, 어느 시각으로 승인했는지만 남긴다. 게시는 하지 않는다(npm run ig:publish가 한다).
 */
export function ApprovalCard(p: ApprovalCardProps) {
  const router = useRouter();
  const slides = p.preview?.slideUrls ?? [];
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set(slides.length ? [0] : []));
  const [captionRead, setCaptionRead] = useState(false);
  const [pending, setPending] = useState(false);
  const captionRef = useRef<HTMLDivElement>(null);

  const checkCaption = useCallback(() => {
    const el = captionRef.current;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) setCaptionRead(true);
  }, []);
  // 캡션이 상자 안에 다 들어가면 열자마자 다 본 것이다.
  useEffect(checkCaption, [checkCaption]);

  const go = (n: number) => {
    const next = Math.max(0, Math.min(slides.length - 1, n));
    setIndex(next);
    setSeen((s) => new Set(s).add(next));
  };

  const route = publishRoute(slides.length || p.slideCount);
  const block = approveBlock({ status: p.status, postedAt: p.postedAt, plannedAt: p.plannedAt }, p.preview && { episodeId: p.episodeId, preparedBy: null, ...p.preview });
  const seenBlock = block ?? approveBlock({ status: p.status, postedAt: p.postedAt, plannedAt: p.plannedAt }, p.preview && { episodeId: p.episodeId, preparedBy: null, ...p.preview }, { slides: seen.size, caption: captionRead });
  const canApprove = p.canApprove && !p.approval && !seenBlock && !pending;

  async function approve() {
    if (!p.preview || !p.plannedAt) return;
    setPending(true);
    try {
      await api.post("/api/admin/content/approvals", {
        episodeId: p.episodeId,
        plannedAt: p.plannedAt,
        previewPreparedAt: p.preview.preparedAt,
        seenSlides: seen.size,
        captionRead,
      });
      toast.success("승인을 남겼어요. 게시는 ig:publish가 해요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "승인을 남기지 못했어요");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="grid gap-3 p-5" aria-label="게시 승인">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-bold text-muted-foreground">{p.eyebrow}</span>
        <span className={cn("shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold", BADGE[p.state])}>
          {p.state === "waiting" ? "결정 대기" : EPISODE_STATE_LABEL[p.state]}
        </span>
      </div>
      <h3 className="text-base font-bold">{p.title}</h3>

      <p className="text-sm leading-relaxed text-muted-foreground">
        {p.state === "posted" ? (
          <>
            <b className="text-foreground">올린 편이에요.</b> {p.postedAt ? `${when(p.postedAt)}에 올렸어요.` : "올린 시각 기록은 없어요."}
          </>
        ) : p.approval ? (
          <>
            <b className="text-foreground">승인했어요.</b> {p.approval.approvedBy}, {when(p.approval.approvedAt)}에 {when(p.approval.plannedAt)} 시각으로
            승인했어요. 게시는 ig:publish가 해요.
          </>
        ) : block ? (
          <>
            <b className="text-foreground">아직 승인할 수 없어요.</b> {block}.
          </>
        ) : (
          <>카드 장과 캡션을 끝까지 보면 승인 버튼이 켜져요. 승인은 기록만 남기고, 게시는 ig:publish가 해요.</>
        )}
        {p.staleApproval && !p.approval && " 지난 승인 뒤 미리보기나 올릴 시각이 바뀌어 다시 승인해야 해요."}
      </p>
      {route && p.state !== "posted" && (
        <span className="w-fit rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-muted-foreground">
          {route === "aside" ? "Aside가 웹에서 올려요" : "ig:publish 자동 게시"}
        </span>
      )}

      <div className="grid grid-cols-3 gap-2">
        <Tile label={p.state === "posted" ? "올린 시각" : "올릴 시각"} value={(p.state === "posted" ? p.postedAt : p.plannedAt) ? when((p.state === "posted" ? p.postedAt : p.plannedAt)!) : "기록 없음"} />
        <Tile label="장 수" value={slides.length ? String(slides.length) : p.slideCount ? String(p.slideCount) : "기록 없음"} />
        <Tile label="나오는 브랜드" value={p.brandCount ? String(p.brandCount) : "기록 없음"} />
      </div>

      {p.state !== "posted" && (
        <div className="rounded-xl border border-border px-3 py-1">
          {CHECKS.map((c, i) => (
            <div key={c} className={cn("flex justify-between gap-3 py-1.5 text-xs", i > 0 && "border-t border-border")}>
              <span>{c}</span>
              <span className="text-muted-foreground">기록 없음</span>
            </div>
          ))}
        </div>
      )}

      {slides.length > 0 && p.state !== "posted" && (
        <section aria-label="카드 장 미리보기" className="grid gap-2">
          <div className="flex justify-center overflow-hidden rounded-xl bg-secondary">
            {/* eslint-disable-next-line @next/next/no-img-element -- 미리보기는 ig-publish 버킷 주소라 next/image 도메인 목록에 넣지 않는다 */}
            <img src={slides[index]} alt={`${index + 1}장`} className="aspect-[3/4] h-72 w-auto object-cover" />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <Button size="sm" variant="outline" onClick={() => go(index - 1)} disabled={index === 0} aria-label="앞 장">
              <ChevronLeft className="size-4" />
            </Button>
            <span className="tabular text-muted-foreground">
              {index + 1} / {slides.length}장, 본 장 {seen.size}
            </span>
            <Button size="sm" variant="outline" onClick={() => go(index + 1)} disabled={index === slides.length - 1} aria-label="다음 장">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </section>
      )}

      {p.preview && p.state !== "posted" && (
        <section aria-label="캡션 전문" className="grid gap-1">
          <span className="text-xs font-bold text-muted-foreground">캡션 전문{captionRead ? ", 끝까지 봄" : ", 끝까지 내려 주세요"}</span>
          <div ref={captionRef} onScroll={checkCaption} className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl bg-secondary px-3 py-2 text-xs leading-relaxed">
            {p.preview.caption}
          </div>
        </section>
      )}

      {p.state === "posted" ? (
        p.permalink && (
          <a href={p.permalink} target="_blank" rel="noreferrer" className="text-sm font-semibold text-primary hover:underline">
            인스타에서 보기
          </a>
        )
      ) : (
        !p.approval &&
        p.state !== "proposed" && (
          <>
            <Button className="w-full" onClick={approve} disabled={!canApprove}>
              승인하기{p.plannedAt && slides.length ? ` (${slides.length}장, ${when(p.plannedAt)})` : ""}
            </Button>
            {!p.canApprove ? (
              <span className="text-xs text-muted-foreground">이 관리자 계정은 슬랙 승인자와 이어져 있지 않아 여기서 승인할 수 없어요.</span>
            ) : (
              seenBlock && !block && <span className="text-xs text-muted-foreground">{seenBlock}</span>
            )}
          </>
        )
      )}
      {p.state !== "posted" && <span className="text-xs text-muted-foreground">11장부터는 Aside가 웹에서 올려요. 관리자 버튼은 게시하지 않아요.</span>}
    </Card>
  );
}
