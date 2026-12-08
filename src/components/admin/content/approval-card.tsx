"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api, ApiClientError } from "@/lib/api/client";
import {
  PREVIEW_SOURCE,
  STALE_LABEL,
  approveBlock,
  gateSummary,
  publishRoute,
  type CardNewsPreview,
  type PreviewGateResult,
} from "@/lib/card-news/approval";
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
  /** 올릴 시각이 달력 자리용 임시값(0100). 시각 대신 "시각 미정"을 보이고 승인을 막는다. */
  plannedTentative?: boolean;
  postedAt: string | null;
  permalink: string | null;
  slideCount: number | null;
  brandCount: number;
  preview: {
    /** 버킷 안 경로(판정에 장 수만 쓴다). */
    slideUrls: string[];
    /** 서버가 만든 잠깐 쓰는 서명 주소. 보여 주는 데만 쓴다. */
    signedUrls: string[];
    /** 서명 주소를 못 만든 이유. 있으면 장을 보여 주지 않고 승인 버튼을 끈다. */
    signError: string | null;
    caption: string;
    preparedAt: string;
    slideSha256: string[] | null;
    source: string | null;
    gateResult: PreviewGateResult | null;
  } | null;
  /** 지금 미리보기와 시각에 맞는 승인. */
  approval: { approvedBy: string; approvedAt: string; plannedAt: string } | null;
  /** 지난 승인이 풀린 이유. preview: 미리보기를 다시 만듦(장이 바뀜), planned: 올릴 시각이 바뀜. */
  staleApproval: "preview" | "planned" | null;
  /** 이 관리자 계정이 승인자인가(자동화 화면과 같은 adminApproverSlackId 기준). */
  canApprove: boolean;
  /** 게시하고 7일이 지나 장 사진을 정리한 편(storage-cleanup). 미리보기 줄과 승인 기록은 남아 있다. */
  slidesCleaned?: boolean;
}

const when = (iso: string) => `${mmdd(kstDay(iso))} ${kstTime(iso)}`;

const BADGE: Record<EpisodeState, string> = {
  posted: "bg-success/10 text-success",
  waiting: "bg-primary/10 text-primary",
  approved: "bg-primary/10 text-primary",
  proposed: "bg-secondary text-muted-foreground",
};

interface DownloadFile {
  name: string;
  url: string;
}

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
  const slides = p.preview && !p.preview.signError ? p.preview.signedUrls : [];
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set(slides.length ? [0] : []));
  const [captionRead, setCaptionRead] = useState(false);
  const [pending, setPending] = useState(false);
  const [downloads, setDownloads] = useState<DownloadFile[] | null>(null);
  const [downloading, setDownloading] = useState(false);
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

  const route = publishRoute(p.preview?.slideUrls.length || p.slideCount);
  const forBlock: CardNewsPreview | null = p.preview && {
    episodeId: p.episodeId,
    preparedBy: null,
    slideUrls: p.preview.slideUrls,
    caption: p.preview.caption,
    preparedAt: p.preview.preparedAt,
    slideSha256: p.preview.slideSha256,
    source: p.preview.source,
    gateResult: p.preview.gateResult,
  };
  const ep = { status: p.status, postedAt: p.postedAt, plannedAt: p.plannedAt, plannedTentative: p.plannedTentative };
  // 장을 못 불러오면(버킷 없음, 서명 실패) 볼 수 없으니 승인도 막는다.
  const block = approveBlock(ep, forBlock) ?? p.preview?.signError ?? null;
  const seenBlock = block ?? approveBlock(ep, forBlock, { slides: seen.size, caption: captionRead });
  const gate = p.preview?.gateResult ?? null;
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

  // 11장 넘는 편은 Aside가 웹에서 올린다. 승인한 그 장과 캡션을 잠깐 쓰는 내려받기 주소로 받는다(서버가 승인을 다시 본다).
  async function loadDownloads() {
    setDownloading(true);
    try {
      const res = await api.get<{ files: DownloadFile[] }>(`/api/admin/content/previews/${encodeURIComponent(p.episodeId)}/download`);
      setDownloads(res.files);
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "내려받기 주소를 만들지 못했어요");
    } finally {
      setDownloading(false);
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
        {p.staleApproval && !p.approval && ` ${STALE_LABEL[p.staleApproval]}.`}
      </p>
      {route && p.state !== "posted" && (
        <span className="w-fit rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-muted-foreground">
          {route === "aside" ? "Aside가 웹에서 올려요" : "ig:publish 자동 게시"}
        </span>
      )}

      <div className="grid grid-cols-3 gap-2">
        <Tile label={p.state === "posted" ? "올린 시각" : "올릴 시각"} value={
            p.state !== "posted" && p.plannedTentative && p.plannedAt
              ? "시각 미정"
              : (p.state === "posted" ? p.postedAt : p.plannedAt)
                ? when((p.state === "posted" ? p.postedAt : p.plannedAt)!)
                : "기록 없음"
          } />
        <Tile label="장 수" value={slides.length ? String(slides.length) : p.slideCount ? String(p.slideCount) : "기록 없음"} />
        <Tile label="나오는 브랜드" value={p.brandCount ? String(p.brandCount) : "기록 없음"} />
      </div>

      {p.slidesCleaned && (
        <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-muted-foreground">게시 뒤 정리한 장이에요. 캡션과 승인 기록은 그대로 남아 있어요.</p>
      )}

      {p.state !== "posted" && (
        <div className="rounded-xl border border-border px-3 py-1">
          {[
            ["미리보기 만든 곳", p.preview ? (p.preview.source === PREVIEW_SOURCE ? "ig:publish --preview" : (p.preview.source ?? "기록 없음")) : "기록 없음"],
            ["만든 시각", p.preview ? when(p.preview.preparedAt) : "기록 없음"],
            ["허락 문", gateSummary(gate)],
            ["윤문, 문구 검사, 브랜드 검토", "기록 없음"],
            ["장 지문", p.preview?.slideSha256?.length ? `${p.preview.slideSha256.length}장 모두 남김` : "기록 없음"],
          ].map(([label, value], i) => (
            <div key={label} className={cn("flex justify-between gap-3 py-1.5 text-xs", i > 0 && "border-t border-border")}>
              <span>{label}</span>
              <span className={cn(value === "기록 없음" && "text-muted-foreground", gate?.problems.length && label === "허락 문" && "font-bold text-destructive")}>
                {value}
              </span>
            </div>
          ))}
        </div>
      )}

      {gate && gate.problems.length > 0 && p.state !== "posted" && (
        <section aria-label="허락 문에 걸린 곳" className="grid gap-1 rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <b>허락 문에 걸려 승인할 수 없어요. 고친 뒤 --preview를 다시 돌려 주세요.</b>
          <ul className="grid gap-0.5">
            {gate.problems.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </section>
      )}

      {p.preview?.signError && p.state !== "posted" && <p className="text-xs text-destructive">{p.preview.signError}</p>}

      {slides.length > 0 && p.state !== "posted" && (
        <section aria-label="카드 장 미리보기" className="grid gap-2">
          <div className="flex justify-center overflow-hidden rounded-xl bg-secondary">
            {/* eslint-disable-next-line @next/next/no-img-element -- 미리보기는 비공개 버킷의 잠깐 쓰는 서명 주소라 next/image 최적화에 넣지 않는다 */}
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
              이 장과 캡션으로 승인
            </Button>
            {!p.canApprove ? (
              <span className="text-xs text-muted-foreground">이 관리자 계정은 슬랙 승인자와 이어져 있지 않아 여기서 승인할 수 없어요.</span>
            ) : (
              seenBlock && !block && <span className="text-xs text-muted-foreground">{seenBlock}</span>
            )}
          </>
        )
      )}
      {p.state !== "posted" && (
        <span className="text-xs leading-relaxed text-muted-foreground">
          승인해도 게시하지 않아요. 게시할 때 ig:publish가 폴더 장의 지문을 이 승인과 맞대 보고, 다르면 멈춰요. 11장 넘는 편은 Aside가 이
          화면에서 승인된 장을 받아 웹으로 올려요.
        </span>
      )}
      {route === "aside" && p.state !== "posted" && (
        <div className="grid gap-2">
          <Button size="sm" variant="outline" className="w-fit" onClick={loadDownloads} disabled={!p.approval || downloading}>
            승인된 장 내려받기 (Aside)
          </Button>
          {!p.approval && <span className="text-xs text-muted-foreground">승인한 뒤에 내려받을 수 있어요.</span>}
          {downloads && (
            <ul aria-label="내려받을 파일" className="grid gap-1 text-xs">
              {downloads.map((f) => (
                <li key={f.name}>
                  <a href={f.url} download={f.name} className="font-semibold text-primary hover:underline">
                    {f.name}
                  </a>
                </li>
              ))}
              <li className="text-muted-foreground">주소는 15분 동안만 열려요. 지나면 다시 눌러 주세요.</li>
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
