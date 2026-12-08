import { adminPageGate } from "@/components/admin/admin-page-gate";
import { isApproverAdmin } from "@/lib/admin/approver";
import { adminEmailAllowlist } from "@/lib/env";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { getRepository } from "@/lib/repositories";
import { getAdminActor } from "@/lib/api/http";
import { listExhibitionsCached } from "@/lib/repositories/cached";
import { todayISO } from "@/lib/exhibition/current";
import { approvalIsCurrent, staleReason, type CardNewsPreview } from "@/lib/card-news/approval";
import { getCardNewsApprovalStore, type CardNewsApprovalStore } from "@/lib/card-news/approval-store";
import { getCardNewsCheckStore } from "@/lib/card-news/check-log-store";
import type { CardNewsCheck } from "@/lib/card-news/check-log";
import { postedLongAgo } from "@/lib/card-news/storage-cleanup";
import {
  CALENDAR_SHOWS,
  buildCalendar,
  cardNewsWarnings,
  episodeState,
  episodeSteps,
  episodeWhen,
  fairsWithoutEpisodes,
  kstDay,
  parseMonth,
  perfRows,
  shortFairName,
  weekPosts,
  type CalendarShow,
} from "@/lib/card-news/calendar";
import type { CardNewsEpisode } from "@/lib/types";
import { ApprovalCard } from "@/components/admin/content/approval-card";
import { IgLinkCard, type IgPostOption } from "@/components/admin/content/ig-link-card";
import { postViews, type IgPostView } from "@/lib/instagram/insights";
import { getInsightsStore } from "@/lib/instagram/insights-server";
import { IG_VIEW_DAYS } from "@/lib/admin/ig-load";
import {
  CalendarFilters,
  ContentCalendar,
  ContentHeader,
  ContentWarnings,
  EpisodeSteps,
  PerfTable,
  contentHref,
} from "@/components/admin/content/content-view";

export const metadata = { title: "콘텐츠" };
export const dynamic = "force-dynamic";

type SP = Promise<{ month?: string; show?: string; ep?: string }>;

async function load(today: string) {
  const repo = await getRepository();
  const { data: exhibitions } = await listExhibitionsCached();
  let episodes: CardNewsEpisode[] = [];
  let episodeError: string | null = null;
  try {
    episodes = await repo.listCardNewsEpisodes();
  } catch (e) {
    // 0084 적용 전이면 여기로 온다. 빈 달력으로 위장하지 않는다.
    episodeError = e instanceof Error ? e.message : String(e);
  }
  const articles = await repo.listArticles({ status: ["draft", "approved"], limit: 200 }).catch(() => null);
  const store = getCardNewsApprovalStore();
  const ids = episodes.map((e) => e.id);
  let approvalError: string | null = null;
  const [previews, approvals] = await Promise.all([store.listPreviews(ids), store.latestApprovals(ids)]).catch((e) => {
    // 0086 적용 전이면 여기로 온다. 승인 칸만 "기록 없음"이 되고 달력은 그대로 보인다.
    approvalError = e instanceof Error ? e.message : String(e);
    return [[], []] as const;
  });
  const fairs = exhibitions.map((e) => ({ id: e.id, slug: e.slug, name: e.name, startDate: e.startDate, endDate: e.endDate }));
  // 승인 버튼은 자동화 화면과 같은 승인자 기준(adminApproverSlackId)일 때만 켠다. API도 같은 기준으로 403을 돌려준다.
  const canApprove = isApproverAdmin(await getAdminActor(), adminEmailAllowlist, process.env);
  // 인스타 숫자(0088). 최근 90일 올린 게시물 + 편과 이은 게시물. 0088 적용 전이면 잇기와 성과 칸만 안내로 바뀐다.
  let igPosts: IgPostView[] = [];
  let igError: string | null = null;
  try {
    const mediaIds = episodes.flatMap((e) => (e.mediaId ? [e.mediaId] : []));
    const postedSince = new Date(Date.now() - IG_VIEW_DAYS * 864e5).toISOString();
    igPosts = postViews(await getInsightsStore().listMediaSnapshots({ postedSince, mediaIds }));
  } catch (e) {
    igError = e instanceof Error ? e.message : String(e);
  }
  return { today, fairs, episodes, episodeError, articles, previews, approvals, approvalError, canApprove, igPosts, igError, store };
}

/**
 * 고른 편의 장을 서버에서 잠깐 쓰는 서명 주소로 바꾼다(비공개 버킷 card-preview). 브라우저에는 서명 주소만 간다.
 * 버킷이 없거나 서명에 실패하면 500을 내지 않고 이유를 돌려준다. 화면은 장 없이 이유를 보여 주고 승인 버튼을 끈다.
 */
async function signedSlides(store: CardNewsApprovalStore, preview: CardNewsPreview | null): Promise<{ urls: string[]; error: string | null }> {
  if (!preview) return { urls: [], error: null };
  try {
    return { urls: await store.signSlides(preview.slideUrls), error: null };
  } catch (e) {
    console.error("[admin/content] 카드 장 서명 주소", e);
    return { urls: [], error: "카드 장을 불러오지 못했어요. 비공개 버킷 card-preview가 있는지 확인해 주세요" };
  }
}

/** 고른 편의 검사 기록(0092). 0092 적용 전이면 이유를 돌려주고 단계 칸은 기록 없음으로 보인다. */
async function loadChecks(episodeId: string | null): Promise<{ checks: CardNewsCheck[]; error: string | null }> {
  if (!episodeId) return { checks: [], error: null };
  try {
    return { checks: await getCardNewsCheckStore().list([episodeId]), error: null };
  } catch (e) {
    return { checks: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 관리자 > 콘텐츠(2026-12-07 PRD 인터뷰 10, 시안 A 게시 달력).
 * 행사 일정(D-14, D-7, 개막), 카드뉴스 편, 아티클을 한 달력에 놓고, 편을 고르면 오른쪽에 결정 카드(게시 승인)와 단계가 열린다.
 * 버린 시안 B(단계별 회차 보드)의 단점: 날짜가 카드 안 작은 글자라 행사 일정에 비해 늦은 편이나 같은 날 겹치는 게시가 바로 안 보인다.
 * 승인은 기록만 남긴다. 실제 게시는 지금처럼 npm run ig:publish가 한다.
 */
export default async function AdminContentPage({ searchParams }: { searchParams: SP }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const sp = await searchParams;
  const d = await load(todayISO());
  const month = parseMonth(sp.month, d.today);
  const show: CalendarShow = CALENDAR_SHOWS.includes(sp.show as CalendarShow) ? (sp.show as CalendarShow) : "all";

  const previewOf = new Map(d.previews.map((p) => [p.episodeId, p]));
  const approvalOf = new Map(d.approvals.map((a) => [a.episodeId, a]));
  const current = (ep: CardNewsEpisode) => approvalIsCurrent(approvalOf.get(ep.id), ep, previewOf.get(ep.id));
  const approvedIds = new Set(d.episodes.filter(current).map((e) => e.id));

  const days = buildCalendar({ month, today: d.today, show, fairs: d.fairs, episodes: d.episodes, articles: d.articles ?? [], approvedIds });
  const fairOf = new Map(d.fairs.map((f) => [f.id, f]));

  // 고른 편. 없으면 오늘부터 가장 가까운 승인 대기 편.
  const waitingNext = d.episodes
    .filter((e) => episodeState(e, approvedIds.has(e.id)) === "waiting" && episodeWhen(e) && kstDay(episodeWhen(e)!) >= d.today)
    .sort((a, b) => episodeWhen(a)!.localeCompare(episodeWhen(b)!))[0];
  const selected = (sp.ep && d.episodes.find((e) => e.id === sp.ep)) || waitingNext || null;
  const selectedPreview = selected ? (previewOf.get(selected.id) ?? null) : null;
  // 게시하고 7일 지난 편의 장 사진은 정리 잡이 지운다(storage-cleanup). 없는 사진에 서명 주소를 만들지 않고 빈 상태로 보여 준다.
  const slidesCleaned = !!selected && !!selectedPreview && postedLongAgo(selected, new Date());
  const signed = await signedSlides(d.store, slidesCleaned ? null : selectedPreview);
  const checks = await loadChecks(selected?.id ?? null);
  const undated = d.episodes.filter((e) => !episodeWhen(e) && e.status !== "held");
  const noEpisodes = fairsWithoutEpisodes(d.fairs, d.episodes, month, d.today);

  // 인스타 게시물 잇기 목록과 성과 숫자. 다른 편과 이미 이은 게시물은 목록에서 막는다(0088 unique, API도 409).
  const takenBy = new Map(
    d.episodes.flatMap((e) => (e.mediaId ? [[e.mediaId, { id: e.id, name: `${shortFairName(fairOf.get(e.exhibitionId)?.name ?? "행사 기록 없음")} ${e.no}편` }] as const] : [])),
  );
  const igOptions = (episodeId: string): IgPostOption[] =>
    d.igPosts.map((p) => {
      const t = takenBy.get(p.mediaId);
      return { mediaId: p.mediaId, postedAt: p.postedAt, captionHead: p.captionHead, permalink: p.permalink, takenBy: t && t.id !== episodeId ? t.name : null };
    });
  const perfNumbers = new Map(
    d.igPosts.flatMap((p) =>
      p.latest ? [[p.mediaId, { reach: p.latest.metrics.reach ?? null, saved: p.latest.metrics.saved ?? null, follows: p.latest.metrics.follows ?? null, ageHours: p.latest.ageHours }] as const] : [],
    ),
  );

  return (
    <div data-admin-wide className="grid gap-6">
      <ContentHeader week={weekPosts(d.episodes, d.today)} />
      <ContentWarnings warnings={cardNewsWarnings(d.fairs, d.episodes, d.today)} />
      {d.episodeError && (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          카드뉴스 편을 읽지 못했어요. 마이그레이션 0084를 적용했는지 확인해 주세요. ({d.episodeError})
        </p>
      )}
      {d.approvalError && (
        <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">
          승인 기록을 읽지 못해 승인 칸은 기록 없음으로 보여요. 마이그레이션 0086을 적용했는지 확인해 주세요.
        </p>
      )}

      <CalendarFilters month={month} show={show} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-2">
          <ContentCalendar days={days} month={month} show={show} selectedId={selected?.id ?? null} />
          {d.articles === null && <p className="text-xs text-muted-foreground">아티클을 읽지 못해 달력에 넣지 못했어요.</p>}
          {noEpisodes.length > 0 && <p className="text-xs text-muted-foreground">편 기록 없음: {noEpisodes.join(", ")}</p>}
          {undated.length > 0 && (
            <p className="text-xs text-muted-foreground">
              날짜 기록이 없어 달력에 못 놓은 편:{" "}
              {undated.map((e, i) => (
                <span key={e.id}>
                  {i > 0 && ", "}
                  <Link href={contentHref({ month, show, ep: e.id })} className="text-primary hover:underline">
                    {shortFairName(fairOf.get(e.exhibitionId)?.name ?? "행사 기록 없음")} {e.no}편
                  </Link>
                </span>
              ))}
            </p>
          )}
        </div>

        <div className="grid gap-4">
          {selected ? (
            (() => {
              const fairName = fairOf.get(selected.exhibitionId)?.name ?? "행사 기록 없음";
              const preview = selectedPreview;
              const latest = approvalOf.get(selected.id) ?? null;
              const isCurrent = approvalIsCurrent(latest, selected, preview);
              const stale = staleReason(latest, selected, preview);
              const state = episodeState(selected, isCurrent) ?? "proposed";
              return (
                <>
                  <ApprovalCard
                    key={selected.id}
                    episodeId={selected.id}
                    eyebrow={`게시 승인, ${fairName} ${selected.no}편`}
                    title={selected.title}
                    status={selected.status}
                    state={state}
                    plannedAt={selected.plannedAt}
                    postedAt={selected.postedAt}
                    permalink={selected.permalink}
                    slideCount={selected.slideCount}
                    brandCount={selected.brands.length}
                    preview={
                      preview && {
                        slideUrls: preview.slideUrls,
                        signedUrls: signed.urls,
                        signError: signed.error,
                        caption: preview.caption,
                        preparedAt: preview.preparedAt,
                        slideSha256: preview.slideSha256,
                        source: preview.source,
                        gateResult: preview.gateResult,
                      }
                    }
                    approval={isCurrent && latest ? { approvedBy: latest.approvedBy, approvedAt: latest.approvedAt, plannedAt: latest.plannedAt } : null}
                    staleApproval={stale}
                    canApprove={d.canApprove}
                    slidesCleaned={slidesCleaned}
                  />
                  <IgLinkCard
                    key={`ig-${selected.id}`}
                    episodeId={selected.id}
                    linkedId={selected.mediaId}
                    options={igOptions(selected.id)}
                    readError={d.igError}
                  />
                  <EpisodeSteps
                    name={`${shortFairName(fairName)} ${selected.no}편`}
                    steps={episodeSteps(selected, !!preview, isCurrent ? latest : null, checks.checks)}
                    checkError={checks.error}
                  />
                </>
              );
            })()
          ) : (
            <Card className="p-5 text-sm text-muted-foreground">달력에서 편을 고르면 게시 승인과 단계가 여기에 열려요.</Card>
          )}
        </div>
      </div>

      <PerfTable rows={perfRows(d.episodes, d.fairs)} numbers={perfNumbers} readError={d.igError} />
    </div>
  );
}
