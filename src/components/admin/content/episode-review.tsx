"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiClientError } from "@/lib/api/client";
import { GATE_LABEL, type BrandChip, type Verdict } from "@/lib/card-news/review";
import { PUBLISH_VIA_LABEL, approveHint, publishRoute } from "@/lib/card-news/approval";
import { kstDay, kstTime } from "@/lib/card-news/calendar";
import { CARD_NEWS_CONFIRM_BASIS_LABEL, CARD_NEWS_CONFIRM_LABEL, CARD_NEWS_STATUS_LABEL, fromKstInput } from "@/lib/card-news/model";
import { PHOTO_SCOPES, PHOTO_SCOPE_LABEL, type PhotoScope } from "@/lib/brands/contact";
import {
  CARD_NEWS_CONFIRM_BASES,
  CARD_NEWS_PUBLISH_VIA,
  type CardNewsConfirm,
  type CardNewsConfirmBasis,
  type CardNewsPublishVia,
  type CardNewsStatus,
} from "@/lib/types";
import { IgLinkCard, type IgPostOption } from "@/components/admin/content/ig-link-card";
import { cn } from "@/lib/utils";

// 카드뉴스 뷰의 편 하나(2026-12-13 다시 짬). Ted가 "이 편을 지금 올려도 되나"를 한 칸에서 본다:
// 실제 장 전부(가로로 넘기는 썸네일, 누르면 원본), 캡션 전문, 올릴 시각, 브랜드마다 확답과 허락 문 결과, 결론 한 줄과 승인 버튼 하나.
// 운영 중에 바뀌는 사실은 여기서 고친다: 올릴 시각(2026-12-14), "앱으로 직접 올렸어요", 편 상태와 브랜드 확답(2026-12-16).
// 고치면 바로 DB에 들어가고 change_log에 남아 파일 들이기(npm run card-news)가 덮지 않는다. 확답은 연락 보드의 허락과 뜻이
// 달라(허락 = 소개해도 된다, 확답 = 이 카드로 괜찮다) 합치지 않고 칩 안에 나란히 보인다.
// 2026-12-22: 게시 방법(0110), 브랜드 줄 빼기와 옮기기, 편 지우기, 미리보기가 옛 판일 때 경고와 풀린 승인 표시가 더해졌다.
// 승인은 게시 허락이다(2026-12-22 Ted 결정). 정한 시각에 저절로 올리는 길은 없다.
// 2026-12-22 2차: 칩에서 확답하면 근거(0111)와 사진 범위를 고르고 연락 보드(게시 전 공유, 허락 범위)도 같이 켠다. 둘이 어긋나면 경고한다.
// "Ted 확인 필요"(0111)는 처음 보는 답이라 Ted가 정할 때까지 막힌다.

export interface EpisodeReviewProps {
  episodeId: string;
  label: string;
  title: string;
  status: CardNewsStatus;
  /** 출전 id → 연락 보드 허락 상태 이름(participant_permission). 기록이 없으면 null. 읽기만. */
  permissions: Record<string, string | null>;
  plannedAt: string | null;
  plannedTentative: boolean;
  slideCount: number | null;
  /** 장마다 썸네일과 원본 서명 주소. 미리보기가 없으면 빈 배열. */
  slides: { thumb: string; full: string }[];
  hasPreview: boolean;
  previewPreparedAt: string | null;
  caption: string | null;
  chips: BrandChip[];
  otherProblems: string[];
  verdict: Verdict;
  approval: { approvedBy: string; approvedAt: string } | null;
  /** 게시 방법(0110). 정하지 않았으면 null. */
  publishVia: CardNewsPublishVia | null;
  /** 0110이 적용돼 게시 방법 칸이 있나. 없으면 고르기를 숨긴다. */
  publishViaReady: boolean;
  /** 미리보기가 옛 판인 이유 한 줄. 아니면 null. */
  outdated: string | null;
  /** 저절로 풀린 지난 승인(누가, 왜). 없으면 null. */
  releasedApproval: { approvedBy: string; reason: string } | null;
  /** 칩 확답과 연락 보드가 어긋난 곳 한 줄. 없으면 null. */
  confirmGap: string | null;
  /** 0111이 적용돼 확답 근거와 "Ted 확인 필요" 칸이 있나. */
  basisReady: boolean;
  /** 출전 id → 확답 근거. 없으면 null. */
  bases: Record<string, CardNewsConfirmBasis | null>;
  /** 출전 id → 연락 보드의 지금 사진 범위(확답할 때 고르기 기본값). */
  photoScopes: Record<string, Exclude<PhotoScope, "keep">>;
  /** 브랜드 줄을 옮길 수 있는 같은 박람회의 편(올리지 않은 편). */
  moveTargets: { no: number; title: string }[];
  canApprove: boolean;
  igOptions: IgPostOption[];
  igError: string | null;
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
function whenLong(iso: string): string {
  const d = kstDay(iso);
  const w = WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()];
  return `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일(${w}) ${kstTime(iso)}`;
}

const VERDICT_TONE: Record<Verdict["state"], string> = {
  ok: "bg-success/15 text-foreground",
  approved: "bg-primary/10 text-primary",
  blocked: "bg-destructive/10 text-destructive",
  posted: "bg-secondary text-muted-foreground",
};

export function EpisodeReview(p: EpisodeReviewProps) {
  const router = useRouter();
  const n = p.slides.length;
  const [seen, setSeen] = useState<Set<number>>(() => new Set());
  const [captionRead, setCaptionRead] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [postedPanel, setPostedPanel] = useState(false);
  const [downloads, setDownloads] = useState<{ name: string; url: string }[] | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const captionEndRef = useRef<HTMLSpanElement>(null);

  // 썸네일이 띠 안에 실제로 보이면 본 장으로 센다(띠를 끝까지 넘겨야 다 본다).
  useEffect(() => {
    const root = stripRef.current;
    if (!root || n === 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).map((e) => Number((e.target as HTMLElement).dataset.i));
        if (hit.length) setSeen((s) => (hit.every((i) => s.has(i)) ? s : new Set([...s, ...hit])));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll("[data-i]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [n]);

  // 캡션 끝 표시가 화면에 들어오면 끝까지 읽은 것이다.
  useEffect(() => {
    const el = captionEndRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setCaptionRead(true), { threshold: 1 });
    io.observe(el);
    return () => io.disconnect();
  }, [p.caption]);

  const show = useCallback(
    (i: number) => {
      const next = Math.max(0, Math.min(n - 1, i));
      setOpen(next);
      setSeen((s) => (s.has(next) ? s : new Set(s).add(next)));
    },
    [n],
  );

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      else if (e.key === "ArrowRight") show(open + 1);
      else if (e.key === "ArrowLeft") show(open - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, show]);

  const allSeen = n > 0 && seen.size >= n;
  const ready = p.verdict.state === "ok" && p.canApprove && allSeen && captionRead && !pending;
  const route = publishRoute(n || p.slideCount);

  async function approve() {
    if (!p.plannedAt || !p.previewPreparedAt) return;
    setPending(true);
    try {
      await api.post("/api/admin/content/approvals", {
        episodeId: p.episodeId,
        plannedAt: p.plannedAt,
        previewPreparedAt: p.previewPreparedAt,
        seenSlides: seen.size,
        captionRead,
      });
      toast.success("승인했어요. 이 장과 캡션으로 올려도 돼요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "승인을 남기지 못했어요");
    } finally {
      setPending(false);
    }
  }

  // 11장 넘는 편은 Aside가 웹에서 올린다. 승인한 그 장과 캡션을 잠깐 쓰는 내려받기 주소로 받는다(서버가 승인을 다시 본다).
  async function loadDownloads() {
    setPending(true);
    try {
      const res = await api.get<{ files: { name: string; url: string }[] }>(`/api/admin/content/previews/${encodeURIComponent(p.episodeId)}/download`);
      setDownloads(res.files);
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "내려받기 주소를 만들지 못했어요");
    } finally {
      setPending(false);
    }
  }

  async function markPostedNow() {
    setPending(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${p.episodeId}`, { action: "posted", postedAt: new Date().toISOString() });
      toast.success("올림으로 표시했어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "표시하지 못했어요");
    } finally {
      setPending(false);
    }
  }

  const blockedChips = p.chips.filter((c) => c.blocked && c.reason);
  // 11장이 넘는 편, 웹 예약이나 앱으로 올리는 편은 승인된 장을 내려받아 올린다.
  const handUpload = p.publishVia === "web_schedule" || p.publishVia === "app_manual";
  const posted = p.verdict.state === "posted";

  return (
    <Card id={`ep-${p.episodeId}`} className="grid scroll-mt-20 gap-4 p-5" aria-label={`${p.label} ${p.title}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="text-xs font-bold text-muted-foreground">{p.label}</span>
          <h3 className="text-lg font-bold">{p.title}</h3>
          <div className="flex flex-wrap items-center gap-x-3">
            <StatusField episodeId={p.episodeId} status={p.status} />
            {p.publishViaReady && <PublishViaField episodeId={p.episodeId} publishVia={p.publishVia} />}
          </div>
        </div>
        <PlannedAtField
          episodeId={p.episodeId}
          plannedAt={p.plannedAt}
          tentative={p.plannedTentative}
          approved={!!p.approval}
          editable={p.verdict.state !== "posted"}
        />
      </div>

      <p className={cn("rounded-xl px-4 py-3 text-sm font-bold", VERDICT_TONE[p.verdict.state])} role="status">
        {p.verdict.line}
      </p>

      {p.confirmGap && (
        <p className="text-sm font-bold text-destructive" role="alert">
          {p.confirmGap}. 칩에서 확답을 다시 고르면 보드도 같이 켜져요.
        </p>
      )}

      {p.outdated && (
        <p className="text-sm font-bold text-destructive" role="alert">
          {p.outdated}. ig:publish --preview로 미리보기를 다시 만들어 주세요.
        </p>
      )}

      {n > 0 ? (
        <section aria-label="카드 장" className="grid gap-1.5">
          <div ref={stripRef} className="flex snap-x gap-2 overflow-x-auto pb-2">
            {p.slides.map((s, i) => (
              <button
                key={s.thumb}
                type="button"
                data-i={i}
                onClick={() => show(i)}
                className="group relative shrink-0 snap-start overflow-hidden rounded-lg bg-secondary focus-visible:outline-2 focus-visible:outline-primary"
                aria-label={`${i + 1}장 크게 보기`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 비공개 버킷의 서명 주소라 next/image 최적화에 넣지 않는다(최적화기가 원본을 다시 받아 egress가 는다). 썸네일은 --preview가 따로 올린 가로 270px본 */}
                <img src={s.thumb} alt={`${i + 1}장`} width={135} height={180} loading="lazy" decoding="async" className="block aspect-[3/4] w-[135px] object-cover transition group-hover:opacity-90" />
                <span className="absolute left-1.5 top-1.5 rounded-md bg-background/85 px-1.5 text-[11px] font-bold tabular-nums">{i + 1}</span>
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            {n}장{allSeen ? ", 다 봄" : `, ${seen.size}장 봄. 옆으로 넘겨 끝까지 봐 주세요`}. 누르면 원본으로 크게 보여요.
          </span>
        </section>
      ) : (
        <div className="grid place-items-center gap-1 rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          <b className="text-foreground">장 미리보기가 아직 없어요{p.slideCount ? `(${p.slideCount}장 예정)` : ""}</b>
          <span>헤더가 ig:publish --preview로 장과 캡션을 올리면 여기에 장이 보여요.</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="캡션 전문" className="grid content-start gap-1.5">
          <span className="text-xs font-bold text-muted-foreground">
            캡션 전문{p.caption ? `, ${[...p.caption].length}자` : ""}
          </span>
          {p.caption ? (
            <div className="whitespace-pre-wrap rounded-xl bg-secondary px-4 py-3 text-sm leading-relaxed">
              {p.caption}
              <span ref={captionEndRef} aria-hidden className="inline-block size-px" />
            </div>
          ) : (
            <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-muted-foreground">캡션 기록이 없어요. --preview가 장과 같이 올려요.</p>
          )}
        </section>

        <section aria-label="브랜드 확답과 허락 문" className="grid content-start gap-2">
          <span className="text-xs font-bold text-muted-foreground">브랜드 {p.chips.length}곳, 확답과 연락, 허락 문</span>
          {p.chips.length === 0 ? (
            <p className="text-sm text-muted-foreground">이 편에 나오는 브랜드 기록이 없어요.</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {p.chips.map((c) => (
                <li
                  key={c.participantId}
                  title={c.reason ?? undefined}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                    c.blocked ? "border-destructive/50 bg-destructive/10 text-destructive" : "border-border bg-card",
                  )}
                >
                  {c.slideNo != null && <span className="tabular-nums text-muted-foreground">{c.slideNo}장</span>}
                  <b className="font-semibold">{c.name}</b>
                  {c.confirm ? (
                    <ConfirmSelect
                      episodeId={p.episodeId}
                      participantId={c.participantId}
                      name={c.name}
                      confirm={c.confirm}
                      basis={p.bases[c.participantId] ?? null}
                      basisReady={p.basisReady}
                      photoScope={p.photoScopes[c.participantId] ?? "sent-photo"}
                    />
                  ) : (
                    <span className="font-bold">{c.confirmLabel}</span>
                  )}
                  <span className="text-muted-foreground">연락 {p.permissions[c.participantId] ?? "기록 없음"}</span>
                  <span className={cn(c.gate === "pass" ? "text-success" : c.gate === "no-record" ? "text-muted-foreground" : "font-bold")}>
                    {GATE_LABEL[c.gate]}
                  </span>
                  {c.confirm && !posted && (
                    <BrandRowMenu episodeId={p.episodeId} participantId={c.participantId} name={c.name} targets={p.moveTargets} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {(blockedChips.length > 0 || p.otherProblems.length > 0) && (
            <ul className="grid gap-0.5 text-xs text-destructive">
              {blockedChips.map((c) => (
                <li key={c.participantId}>
                  <b>{c.name}</b> {c.reason}
                </li>
              ))}
              {p.otherProblems.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}

          <div className="mt-2 grid gap-1.5">
            {p.releasedApproval && (
              <p className="text-xs font-semibold text-destructive">
                {p.releasedApproval.approvedBy}의 승인이 풀렸어요. {p.releasedApproval.reason}
              </p>
            )}
            {p.approval ? (
              <p className="text-sm text-muted-foreground">
                {p.approval.approvedBy}, {whenLong(p.approval.approvedAt)}에 승인했어요.
              </p>
            ) : (
              <>
                <Button onClick={approve} disabled={!ready}>
                  이 장과 캡션으로 승인
                </Button>
                <span className="text-xs text-muted-foreground">
                  {!p.canApprove
                    ? "이 관리자 계정은 슬랙 승인자와 이어져 있지 않아 승인할 수 없어요."
                    : p.verdict.state !== "ok"
                      ? "막힌 곳이 풀리면 승인할 수 있어요."
                      : !allSeen
                        ? `장을 끝까지 넘겨 봐 주세요(${seen.size}/${n}장).`
                        : !captionRead
                          ? "캡션을 끝까지 내려 주세요."
                          : approveHint(p.publishVia)}
                </span>
              </>
            )}
            {(route === "aside" || handUpload) && (
              <div className="grid gap-1 text-xs">
                <span className="text-muted-foreground">
                  {route === "aside"
                    ? "11장이 넘어 Aside가 웹에서 올려요."
                    : `게시 방법이 ${PUBLISH_VIA_LABEL[p.publishVia!]}이라 승인된 장을 내려받아 올려요.`}
                </span>
                {p.approval && !downloads && (
                  <Button size="sm" variant="outline" className="w-fit" onClick={loadDownloads} disabled={pending}>
                    승인된 장 내려받기 (Aside)
                  </Button>
                )}
                {downloads && (
                  <ul aria-label="내려받을 파일" className="grid gap-0.5">
                    {downloads.map((f) => (
                      <li key={f.name}>
                        <a href={f.url} download={f.name} className="font-semibold text-primary hover:underline">
                          {f.name}
                        </a>
                      </li>
                    ))}
                    <li className="text-muted-foreground">주소는 15분 동안만 열려요.</li>
                  </ul>
                )}
              </div>
            )}
            <button type="button" className="w-fit text-xs font-semibold text-primary hover:underline" onClick={() => setPostedPanel((v) => !v)} aria-expanded={postedPanel}>
              앱으로 직접 올렸어요
            </button>
            {postedPanel && (
              <div className="grid gap-2">
                <IgLinkCard episodeId={p.episodeId} linkedId={null} options={p.igOptions} readError={p.igError} />
                <Button size="sm" variant="outline" className="w-fit" disabled={pending} onClick={markPostedNow}>
                  게시물 없이 지금 시각으로 올림 표시
                </Button>
              </div>
            )}
            {!posted && <DeleteEpisode episodeId={p.episodeId} label={p.label} />}
          </div>
        </section>
      </div>

      {open !== null && p.slides[open] && (
        <div role="dialog" aria-modal="true" aria-label={`${open + 1}장 원본`} className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4" onClick={() => setOpen(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- 크게 보기만 원본을 받는다(비공개 서명 주소) */}
          <img src={p.slides[open].full} alt={`${open + 1}장 원본`} className="max-h-[88vh] w-auto rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
          <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-3 text-sm text-white" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="secondary" onClick={() => show(open - 1)} disabled={open === 0} aria-label="앞 장">
              <ChevronLeft className="size-4" />
            </Button>
            <span className="tabular-nums">
              {open + 1} / {n}
            </span>
            <Button size="sm" variant="secondary" onClick={() => show(open + 1)} disabled={open === n - 1} aria-label="다음 장">
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <Button size="sm" variant="secondary" className="absolute right-4 top-4" onClick={() => setOpen(null)} aria-label="닫기">
            <X className="size-4" />
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * 편 카드 오른쪽 위 "올릴 시각". 보기와 고치기(2026-12-14). 시각은 KST로 고르고 보인다.
 * 저장은 편 고치기 API의 plan 동작이다(관리자 edit 권한, 시각 미정을 풀고 올릴 시각 정함으로).
 * 승인은 승인한 올릴 시각을 품어서(0086) 시각을 바꾸면 그 승인은 지금 것이 아니게 되고 다시 승인해야 한다.
 */
function PlannedAtField(p: { episodeId: string; plannedAt: string | null; tentative: boolean; approved: boolean; editable: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [saving, setSaving] = useState(false);

  function startEdit() {
    setDay(p.plannedAt ? kstDay(p.plannedAt) : "");
    // 시각 미정의 12:00은 자리값이라 시각 칸은 비워 둔다.
    setTime(p.plannedAt && !p.tentative ? kstTime(p.plannedAt) : "");
    setEditing(true);
  }

  const next = day && time ? fromKstInput(`${day}T${time}`) : null;
  const unchanged = !!next && !!p.plannedAt && !p.tentative && Date.parse(next) === Date.parse(p.plannedAt);

  async function save() {
    if (!next || unchanged) return;
    setSaving(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${p.episodeId}`, { action: "plan", plannedAt: next });
      toast.success(p.approved ? "올릴 시각을 바꿨어요. 시각이 바뀌어 다시 승인해 주세요" : "올릴 시각을 정했어요");
      setEditing(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "올릴 시각을 저장하지 못했어요");
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <div className="grid justify-items-end gap-1.5">
        <span className="text-xs text-muted-foreground">올릴 시각(한국 시각)</span>
        <div className="flex flex-wrap justify-end gap-1.5">
          <Input type="date" className="w-auto" aria-label="올릴 날짜" value={day} onChange={(e) => setDay(e.target.value)} />
          <Input type="time" className="w-auto" aria-label="올릴 시각" step={60} value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        {p.approved && <span className="text-xs font-semibold text-destructive">시각을 바꾸면 승인이 풀려요. 다시 승인해 주세요.</span>}
        <div className="flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
            취소
          </Button>
          <Button size="sm" onClick={save} disabled={!next || unchanged || saving}>
            저장
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid justify-items-end">
      <span className="text-xs text-muted-foreground">올릴 시각</span>
      <strong className={cn("text-lg font-extrabold tabular-nums", !p.plannedAt || p.tentative ? "text-destructive" : "")}>
        {p.plannedAt ? (p.tentative ? `${whenLong(p.plannedAt).split(" ")[0]} 제안, 시각 미정` : whenLong(p.plannedAt)) : "기록 없음"}
      </strong>
      {p.editable && (
        <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={startEdit}>
          {p.plannedAt && !p.tentative ? "시각 바꾸기" : "시각 정하기"}
        </button>
      )}
    </div>
  );
}

const chipSelect =
  "h-6 rounded-md border border-input bg-background px-1 text-xs font-semibold outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60";

/** 칩의 확답 이름. 확인은 칩에서 "확답"으로 부른다(review.ts confirmLabel과 같게). */
const confirmText = (c: CardNewsConfirm) => (c === "confirmed" ? "확답" : CARD_NEWS_CONFIRM_LABEL[c]);

/** 확답 고르기에 내는 값. 브랜드 답장을 받아 적는 것들이다. 지금 값이 다른 것(안 보냄, 수정 요청)이면 그 값도 보인다. */
const CONFIRM_CHOICES: CardNewsConfirm[] = ["confirmed", "needs_ted", "sent", "waiting_photo"];

/**
 * 브랜드 칩 안의 확답(2026-12-16). 브랜드 답장을 받은 사람(Aside)이 바로 고른다. 고르면 저장하고 결론 줄이 다시 계산된다.
 * 저장은 편 고치기 API의 brand 동작이고 change_log에 남아 파일 들이기가 덮지 않는다.
 * 확답을 고르면 근거(브랜드 답, 읽고 답 없음, Ted 결정)와 연락 보드에 켤 사진 범위를 한 번 더 고르고 저장한다(2026-12-22).
 * 그때 보드의 게시 전 공유, 사진 범위, 글, 계정 표기도 같이 켜진다. "Ted 확인 필요"는 0111 적용 뒤에만 보인다.
 */
function ConfirmSelect(p: {
  episodeId: string;
  participantId: string;
  name: string;
  confirm: CardNewsConfirm;
  basis: CardNewsConfirmBasis | null;
  basisReady: boolean;
  photoScope: Exclude<PhotoScope, "keep">;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [basis, setBasis] = useState<CardNewsConfirmBasis>(p.basis ?? "brand_reply");
  const [photo, setPhoto] = useState<Exclude<PhotoScope, "keep">>(p.photoScope);
  const offered = CONFIRM_CHOICES.filter((c) => c !== "needs_ted" || p.basisReady);
  const choices = offered.includes(p.confirm) ? offered : [p.confirm, ...offered];

  async function save(next: CardNewsConfirm) {
    setSaving(true);
    try {
      const body =
        next === "confirmed"
          ? { action: "brand", participantId: p.participantId, confirm: next, photo, ...(p.basisReady ? { basis } : {}) }
          : { action: "brand", participantId: p.participantId, confirm: next };
      const res = await api.post<{ board?: { ok: boolean; reason?: string } | null }>(`/api/admin/tasks/card-news/${p.episodeId}`, body);
      toast.success(next === "confirmed" ? `${p.name} 확답을 남기고 연락 보드도 켰어요` : `${p.name} 확답을 바꿨어요(${confirmText(next)})`);
      if (res.board && !res.board.ok) toast.warning(`연락 보드에는 못 켰어요. ${res.board.reason ?? ""}`);
      setConfirming(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "확답을 저장하지 못했어요");
    } finally {
      setSaving(false);
    }
  }

  function change(next: CardNewsConfirm) {
    if (next === "confirmed") return setConfirming(true);
    if (next !== p.confirm) void save(next);
  }

  return (
    <>
      <select
        className={cn(chipSelect, p.confirm !== "confirmed" && "text-destructive")}
        aria-label={`${p.name} 확답`}
        value={confirming ? "confirmed" : p.confirm}
        disabled={saving}
        onChange={(e) => change(e.target.value as CardNewsConfirm)}
      >
        {choices.map((c) => (
          <option key={c} value={c}>
            {confirmText(c)}
          </option>
        ))}
      </select>
      {p.confirm === "confirmed" && p.basis && !confirming && (
        <span className="text-muted-foreground">근거 {CARD_NEWS_CONFIRM_BASIS_LABEL[p.basis]}</span>
      )}
      {p.confirm === "confirmed" && !confirming && (
        <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setConfirming(true)}>
          고치기
        </button>
      )}
      {confirming && (
        <span className="flex flex-wrap items-center gap-1">
          {p.basisReady && (
            <select className={chipSelect} aria-label={`${p.name} 확답 근거`} value={basis} disabled={saving} onChange={(e) => setBasis(e.target.value as CardNewsConfirmBasis)}>
              {CARD_NEWS_CONFIRM_BASES.map((b) => (
                <option key={b} value={b}>
                  근거 {CARD_NEWS_CONFIRM_BASIS_LABEL[b]}
                </option>
              ))}
            </select>
          )}
          <select className={chipSelect} aria-label={`${p.name} 보드에 켤 사진 범위`} value={photo} disabled={saving} onChange={(e) => setPhoto(e.target.value as Exclude<PhotoScope, "keep">)}>
            {PHOTO_SCOPES.map((s) => (
              <option key={s} value={s}>
                {PHOTO_SCOPE_LABEL[s]}
              </option>
            ))}
          </select>
          <Button size="sm" className="h-6 px-2 text-xs" disabled={saving} onClick={() => save("confirmed")}>
            확답 저장
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={saving} onClick={() => setConfirming(false)}>
            취소
          </Button>
        </span>
      )}
    </>
  );
}

/** 상태 고르기에 내는 값. 올림은 "앱으로 직접 올렸어요"와 게시물 잇기로만 한다(올린 시각과 주소가 같이 들어가야 해서). */
const STATUS_CHOICES: CardNewsStatus[] = ["planning", "making", "brand_review", "ready", "scheduled", "held"];

/** 편 상태(2026-12-16). 고르면 바로 저장한다. change_log에 남아 파일 들이기가 덮지 않는다. */
function StatusField(p: { episodeId: string; status: CardNewsStatus }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const choices = STATUS_CHOICES.includes(p.status) ? STATUS_CHOICES : [p.status, ...STATUS_CHOICES];

  async function change(next: CardNewsStatus) {
    if (next === p.status) return;
    setSaving(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${p.episodeId}`, { action: "status", status: next });
      toast.success(`상태를 바꿨어요(${CARD_NEWS_STATUS_LABEL[next]})`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "상태를 저장하지 못했어요");
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      상태
      <select className={chipSelect} value={p.status} disabled={saving} onChange={(e) => change(e.target.value as CardNewsStatus)}>
        {choices.map((s) => (
          <option key={s} value={s}>
            {CARD_NEWS_STATUS_LABEL[s]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 게시 방법 고르기(0110). 비우면 안 정함. 웹 예약과 앱에서 직접은 ig:publish --publish가 받지 않는다. */
function PublishViaField(p: { episodeId: string; publishVia: CardNewsPublishVia | null }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function change(raw: string) {
    const next = raw === "" ? null : (raw as CardNewsPublishVia);
    if (next === p.publishVia) return;
    setSaving(true);
    try {
      await api.post(`/api/admin/tasks/card-news/${p.episodeId}`, { action: "publishVia", publishVia: next });
      toast.success(next ? `게시 방법을 정했어요(${PUBLISH_VIA_LABEL[next]})` : "게시 방법을 비웠어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "게시 방법을 저장하지 못했어요");
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      게시 방법
      <select className={cn(chipSelect, !p.publishVia && "text-destructive")} value={p.publishVia ?? ""} disabled={saving} onChange={(e) => change(e.target.value)}>
        <option value="">안 정함</option>
        {CARD_NEWS_PUBLISH_VIA.map((v) => (
          <option key={v} value={v}>
            {PUBLISH_VIA_LABEL[v]}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * 브랜드 줄 고치기(2026-12-22): 이 편에서 빼기, 같은 박람회의 다른 편으로 옮기기(장 번호, 확답, 메모가 같이 간다).
 * 고르면 한 번 묻고 바로 저장한다. 뺀 줄은 파일 들이기가 다시 넣지 않는다.
 */
function BrandRowMenu(p: { episodeId: string; participantId: string; name: string; targets: { no: number; title: string }[] }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function run(value: string) {
    if (!value) return;
    const toNo = value === "remove" ? null : Number(value);
    const question = toNo === null ? `${p.name}을(를) 이 편에서 뺄까요?` : `${p.name}을(를) ${toNo}편으로 옮길까요? 장 번호, 확답, 메모가 같이 옮겨져요.`;
    if (!window.confirm(question)) return;
    setSaving(true);
    try {
      await api.post(
        `/api/admin/tasks/card-news/${p.episodeId}`,
        toNo === null ? { action: "brandRemove", participantId: p.participantId } : { action: "brandMove", participantId: p.participantId, toNo },
      );
      toast.success(toNo === null ? `${p.name}을(를) 이 편에서 뺐어요` : `${p.name}을(를) ${toNo}편으로 옮겼어요`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "브랜드 줄을 고치지 못했어요");
    } finally {
      setSaving(false);
    }
  }

  return (
    <select className={chipSelect} aria-label={`${p.name} 줄 고치기`} value="" disabled={saving} onChange={(e) => run(e.target.value)}>
      <option value="">줄 고치기</option>
      <option value="remove">이 편에서 빼기</option>
      {p.targets.map((t) => (
        <option key={t.no} value={t.no}>
          {t.no}편으로 옮기기
        </option>
      ))}
    </select>
  );
}

type DeleteInfo = { no: number; impact: { brands: number; checks: number | null; approvals: number | null; previewSlides: number | null }; block: string | null; secondConfirm: string | null };

/**
 * 편 지우기(2026-12-22). 누르면 같이 지워질 것(브랜드 줄, 검사, 승인, 미리보기)을 먼저 보여 준다. 올라간 편은 지울 수 없고,
 * 승인했거나 올릴 시각을 정한 편은 한 번 더 확인한다. 누가 지웠는지는 서버가 change_log에 남긴다.
 */
function DeleteEpisode(p: { episodeId: string; label: string }) {
  const router = useRouter();
  const [info, setInfo] = useState<DeleteInfo | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    try {
      setInfo(await api.get<DeleteInfo>(`/api/admin/tasks/card-news/${p.episodeId}`));
      setAgain(false);
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "지울 것을 읽지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!info) return;
    setBusy(true);
    try {
      const res = await api.del<{ fileWarning: string | null }>(`/api/admin/tasks/card-news/${p.episodeId}`, {
        confirmNo: info.no,
        confirmApproved: again,
      });
      toast.success(`${p.label}을(를) 지웠어요`);
      if (res.fileWarning) toast.warning(res.fileWarning);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "편을 지우지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  if (!info) {
    return (
      <button type="button" className="w-fit text-xs font-semibold text-destructive hover:underline" onClick={open} disabled={busy}>
        이 편 지우기
      </button>
    );
  }
  const i = info.impact;
  const known = (v: number | null, unit: string) => (v === null ? "모름" : `${v}${unit}`);
  return (
    <div className="grid gap-1.5 rounded-xl border border-destructive/40 p-3 text-xs">
      {info.block ? (
        <b className="text-destructive">{info.block}</b>
      ) : (
        <>
          <b className="text-destructive">{p.label}을(를) 지우면 아래가 같이 지워져요.</b>
          <span>
            브랜드 줄 {i.brands}개, 검사 기록 {known(i.checks, "줄")}, 승인 {known(i.approvals, "줄")}, 미리보기{" "}
            {i.previewSlides === null ? "모름" : i.previewSlides ? `${i.previewSlides}장` : "없음"}
          </span>
          {info.secondConfirm && (
            <label className="flex items-center gap-1.5 font-semibold text-destructive">
              <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
              {info.secondConfirm}
            </label>
          )}
        </>
      )}
      <div className="flex gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => setInfo(null)} disabled={busy}>
          취소
        </Button>
        {!info.block && (
          <Button size="sm" variant="destructive" onClick={remove} disabled={busy || (!!info.secondConfirm && !again)}>
            {info.no}편 지우기
          </Button>
        )}
      </div>
    </div>
  );
}
