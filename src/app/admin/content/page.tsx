import { adminPageGate } from "@/components/admin/admin-page-gate";
import { isApproverActor } from "@/lib/admin/access-server";
import { Card } from "@/components/ui/card";
import { getRepository } from "@/lib/repositories";
import { getAdminActor } from "@/lib/api/http";
import { listExhibitionsCached } from "@/lib/repositories/cached";
import { todayISO } from "@/lib/exhibition/current";
import { isPostedEpisode, STALE_LABEL, approvalIsCurrent, outdatedLine, previewOutdated, staleReason, type CardNewsPreview } from "@/lib/card-news/approval";
import { getCardNewsApprovalStore, type CardNewsApprovalStore } from "@/lib/card-news/approval-store";
import { brandChips, episodeVerdict, needsReview, reviewOrder } from "@/lib/card-news/review";
import {
  CALENDAR_SHOWS,
  buildCalendar,
  cardNewsWarnings,
  episodeWhen,
  fairsWithoutEpisodes,
  parseMonth,
  perfRows,
  shortFairName,
  weekPosts,
  type CalendarShow,
} from "@/lib/card-news/calendar";
import type { BrandContactChannel, CardNewsEpisode } from "@/lib/types";
import { confirmGapLine, confirmGaps, notifyView } from "@/lib/card-news/board-link";
import { currentPhotoScope } from "@/lib/brands/contact";
import { PostNotify } from "@/components/admin/content/post-notify";
import { EpisodeReview, type EpisodeReviewProps } from "@/components/admin/content/episode-review";
import { IgLinkCard, type IgPostOption } from "@/components/admin/content/ig-link-card";
import { postViews, type IgPostView } from "@/lib/instagram/insights";
import { getInsightsStore } from "@/lib/instagram/insights-server";
import { IG_VIEW_DAYS } from "@/lib/admin/ig-load";
import { CalendarFilters, ContentCalendar, ContentHeader, ContentWarnings, PerfTable } from "@/components/admin/content/content-view";
import { seedCardNewsFixture } from "@/lib/card-news/dev-fixture";
import { CONTACT_STATUS_VIEW_LABEL } from "@/lib/brands/contact";

export const metadata = { title: "카드뉴스" };
export const dynamic = "force-dynamic";

type SP = Promise<{ month?: string; show?: string }>;

/** 카드뉴스 화면이 보는 연락 보드 한 줄(허락 범위, 체크리스트, 연락 채널). */
type BoardLite = { allowedUse: string[]; checklist: Record<string, string>; channel: BrandContactChannel | null };

async function load(today: string) {
  const repo = await getRepository();
  // 로컬 화면 확인용 가짜 편(키 없는 mock 모드에서 CARD_NEWS_FIXTURE를 줄 때만). 운영에선 아무것도 하지 않는다.
  await seedCardNewsFixture(repo);
  const { data: exhibitions } = await listExhibitionsCached("admin");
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
  // 성과 표에 오르는 올린 편(최근 12편). 게시 알림 칸이 이 편들의 보드를 읽는다.
  const perfIds = new Set(perfRows(episodes, fairs).map((r) => r.id));
  // 승인 버튼은 자동화 화면과 같은 승인자 기준(adminApproverSlackId)일 때만 켠다. API도 같은 기준으로 403을 돌려준다.
  const canApprove = await isApproverActor(await getAdminActor());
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
  // 연락 보드의 허락 상태(participant_permission). 확답(이 카드로 괜찮다)과 뜻이 달라 합치지 않고 칩 옆에 읽기로만 보인다.
  // 같은 줄로 확답과 보드가 어긋나는지(2026-12-22), 게시 알림을 보냈는지(보드 체크와 연락 채널)도 본다.
  // 판단할 편과 성과 표의 올린 편이 나오는 박람회만 읽는다. 표가 없거나(STEP 1 전) 읽기에 실패하면 boards는 null이고
  // 칸만 비고 화면은 그대로다(어긋남 경고는 "보드를 못 읽었어요"로 바뀐다).
  const permissionOf = new Map<string, string>();
  let boards: Map<string, BoardLite> | null = null;
  try {
    if (episodes.length && (await repo.hasParticipantOutreach())) {
      const shown = [...episodes.filter(needsReview), ...episodes.filter((e) => perfIds.has(e.id))];
      const fairIds = [...new Set(shown.map((e) => e.exhibitionId))];
      const pids = new Set(shown.flatMap((e) => e.brands.map((b) => b.participantId)));
      const [perms, graph] = await Promise.all([
        Promise.all(fairIds.map((id) => repo.listParticipantPermissions(id))).then((x) => x.flat()),
        repo.loadExhibitorGraph(),
      ]);
      const exhibitorOf = new Map(graph.participants.filter((p) => pids.has(p.id)).map((p) => [p.id, p.exhibitorId]));
      const outs = exhibitorOf.size ? await repo.listBrandOutreach([...new Set(exhibitorOf.values())]) : [];
      const channelOf = new Map(outs.map((o) => [o.exhibitorId, o.channel]));
      const permOf = new Map(perms.map((p) => [p.participantId, p]));
      for (const p of perms) permissionOf.set(p.participantId, CONTACT_STATUS_VIEW_LABEL[p.status] ?? p.status);
      boards = new Map();
      for (const pid of pids) {
        const perm = permOf.get(pid);
        const ex = exhibitorOf.get(pid);
        boards.set(pid, { allowedUse: perm?.allowedUse ?? [], checklist: perm?.checklist ?? {}, channel: ex ? (channelOf.get(ex) ?? null) : null });
      }
    }
  } catch (e) {
    boards = null;
    console.error("[admin/content] 연락 보드 읽기", e);
  }
  return { today, fairs, episodes, episodeError, articles, previews, approvals, approvalError, canApprove, igPosts, igError, store, permissionOf, boards };
}

/**
 * 판단할 편들의 장을 서버에서 서명 주소로 바꾼다(비공개 버킷 card-preview). 한 번에 서명하고 편마다 나눈다.
 * 실패하면 500을 내지 않고 이유를 돌려준다. 그 편들은 장 없이 이유가 결론 줄에 붙고 승인 버튼이 꺼진다.
 */
async function signAll(
  store: CardNewsApprovalStore,
  previews: CardNewsPreview[],
): Promise<{ byEpisode: Map<string, { thumb: string; full: string }[]>; error: string | null }> {
  const byEpisode = new Map<string, { thumb: string; full: string }[]>();
  const paths = previews.flatMap((p) => p.slideUrls);
  if (paths.length === 0) return { byEpisode, error: null };
  try {
    const signed = await store.signPreview(paths);
    let k = 0;
    for (const p of previews) {
      byEpisode.set(p.episodeId, signed.slice(k, k + p.slideUrls.length));
      k += p.slideUrls.length;
    }
    return { byEpisode, error: null };
  } catch (e) {
    console.error("[admin/content] 카드 장 서명 주소", e);
    return { byEpisode, error: "카드 장을 불러오지 못했어요. 비공개 버킷 card-preview가 있는지 확인해 주세요" };
  }
}

/**
 * 관리자 > 카드뉴스(/admin/content, 2026-12-13 다시 짬. 처음 판은 2026-12-07 PRD 인터뷰 10 시안 A 게시 달력).
 * 이 뷰의 쓰임은 "이 편을 지금 올려도 되나"를 보고 승인하는 것이다. 위에 편성 한눈에 보기(달력), 아래에 올리지 않은 편마다
 * 실제 장 전부, 캡션 전문, 올릴 시각, 브랜드마다 확답과 허락 문 결과, 결론 한 줄과 승인 버튼 하나를 둔다.
 * 운영 중에 바뀌는 사실(편 상태, 올릴 시각, 올린 게시물, 브랜드 확답)은 여기서 고치고 바로 들어간다(2026-12-16). 고친 칸은
 * change_log에 남고 파일 들이기가 덮지 않는다. 옛 /admin/tasks/card-news는 여기로 넘긴다.
 * 승인은 게시 허락이다(2026-12-22 Ted 결정). 올리는 길은 편의 게시 방법(0110)대로이고, 정한 시각에 저절로 올리는 일은 없다.
 */
export default async function AdminContentPage({ searchParams }: { searchParams: SP }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const sp = await searchParams;
  const d = await load(todayISO());
  const month = parseMonth(sp.month, d.today);
  const show: CalendarShow = CALENDAR_SHOWS.includes(sp.show as CalendarShow) ? (sp.show as CalendarShow) : "all";

  const previewOf = new Map(d.previews.map((p) => [p.episodeId, p]));
  const episodeById = new Map(d.episodes.map((e) => [e.id, e]));
  const approvalOf = new Map(d.approvals.map((a) => [a.episodeId, a]));
  const current = (ep: CardNewsEpisode) => approvalIsCurrent(approvalOf.get(ep.id), ep, previewOf.get(ep.id));
  const approvedIds = new Set(d.episodes.filter(current).map((e) => e.id));

  const days = buildCalendar({ month, today: d.today, show, fairs: d.fairs, episodes: d.episodes, articles: d.articles ?? [], approvedIds });
  const fairOf = new Map(d.fairs.map((f) => [f.id, f]));

  const undated = d.episodes.filter((e) => !episodeWhen(e) && e.status !== "held");
  const noEpisodes = fairsWithoutEpisodes(d.fairs, d.episodes, month, d.today);

  // 판단할 편: 올리지 않았고 보류도 아닌 편 전부. 장이 있는 편(미리보기)이 먼저, 그 안에서 올릴 시각 순.
  const toReview = d.episodes.filter(needsReview).sort(reviewOrder);
  const withSlides = toReview.filter((e) => previewOf.has(e.id));
  const withoutSlides = toReview.filter((e) => !previewOf.has(e.id));
  const signed = await signAll(d.store, withSlides.map((e) => previewOf.get(e.id)!));

  // 앱으로 직접 올린 편을 잇는 인스타 게시물 목록. 다른 편과 이미 이은 게시물은 목록에서 막는다(0088 unique, API도 409).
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

  const reviewProps = (ep: CardNewsEpisode): EpisodeReviewProps => {
    const preview = previewOf.get(ep.id) ?? null;
    const latest = approvalOf.get(ep.id) ?? null;
    const isCurrent = approvalIsCurrent(latest, ep, preview);
    const { chips, others } = brandChips(ep, preview?.gateResult);
    const approved = isCurrent && latest ? { approvedBy: latest.approvedBy, approvedAt: latest.approvedAt } : null;
    const signError = preview ? signed.error : null;
    const verdict = episodeVerdict({ ep, preview, chips, others, approved, signError });
    const stale = staleReason(latest, ep, preview);
    const outdated = previewOutdated(ep, preview);
    return {
      episodeId: ep.id,
      label: `${shortFairName(fairOf.get(ep.exhibitionId)?.name ?? "행사 기록 없음")} ${ep.no}편`,
      title: ep.title,
      status: ep.status,
      permissions: Object.fromEntries(chips.map((c) => [c.participantId, d.permissionOf.get(c.participantId) ?? null])),
      plannedAt: ep.plannedAt,
      plannedTentative: !!ep.plannedTentative,
      slideCount: ep.slideCount,
      slides: signed.byEpisode.get(ep.id) ?? [],
      hasPreview: !!preview,
      previewPreparedAt: preview?.preparedAt ?? null,
      caption: preview?.caption ?? null,
      chips,
      otherProblems: others,
      verdict: stale && !approved && verdict.state === "ok" ? { ...verdict, line: `${verdict.line}. ${STALE_LABEL[stale]}` } : verdict,
      approval: approved,
      publishVia: ep.publishVia ?? null,
      publishViaReady: ep.publishVia !== undefined,
      outdated: outdated && preview ? outdatedLine(outdated, ep, preview) : null,
      // 지난 승인이 저절로 풀렸으면 누가 한 승인이 왜 풀렸는지 보인다.
      releasedApproval: latest && stale && !approved ? { approvedBy: latest.approvedBy, reason: STALE_LABEL[stale] } : null,
      // 칩 확답과 보드가 어긋난 곳(2026-12-22). 보드를 못 읽었으면 그렇다고만 쓴다.
      confirmGap: d.boards ? confirmGapLine(confirmGaps(ep, d.boards)) : ep.brands.some((b) => b.confirm === "confirmed") ? "연락 보드를 못 읽어 확답과 보드가 맞는지 못 봤어요" : null,
      basisReady: ep.brands.some((b) => b.confirmBasis !== undefined),
      bases: Object.fromEntries(ep.brands.map((b) => [b.participantId, b.confirmBasis ?? null])),
      photoScopes: Object.fromEntries(ep.brands.map((b) => [b.participantId, currentPhotoScope(d.boards?.get(b.participantId)?.allowedUse ?? [])])),
      moveTargets: d.episodes
        .filter((e) => e.exhibitionId === ep.exhibitionId && e.id !== ep.id && !isPostedEpisode(e))
        .map((e) => ({ no: e.no, title: e.title })),
      canApprove: d.canApprove,
      igOptions: igOptions(ep.id),
      igError: d.igError,
    };
  };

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
          미리보기와 승인 기록을 읽지 못해 장이 안 보여요. 마이그레이션 0086을 적용했는지 확인해 주세요.
        </p>
      )}

      <details className="group grid gap-2" open>
        <summary className="cursor-pointer text-sm font-bold">편성 한눈에 보기</summary>
        <div className="mt-2 grid gap-2">
          <CalendarFilters month={month} show={show} />
          <ContentCalendar days={days} month={month} show={show} selectedId={null} />
          {d.articles === null && <p className="text-xs text-muted-foreground">아티클을 읽지 못해 달력에 넣지 못했어요.</p>}
          {noEpisodes.length > 0 && <p className="text-xs text-muted-foreground">편 기록 없음: {noEpisodes.join(", ")}</p>}
          {undated.length > 0 && (
            <p className="text-xs text-muted-foreground">
              날짜 기록이 없어 달력에 못 놓은 편:{" "}
              {undated.map((e, i) => (
                <span key={e.id}>
                  {i > 0 && ", "}
                  <a href={`#ep-${e.id}`} className="text-primary hover:underline">
                    {shortFairName(fairOf.get(e.exhibitionId)?.name ?? "행사 기록 없음")} {e.no}편
                  </a>
                </span>
              ))}
            </p>
          )}
        </div>
      </details>

      <section aria-label="올리기 전 판단" className="grid gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-extrabold">올리기 전 판단</h2>
          <span className="text-xs text-muted-foreground">
            장이 올라온 편 {withSlides.length}편, 올릴 시각 순. 장은 헤더가 ig:publish --preview로 올려요
          </span>
        </div>
        {withSlides.length === 0 && <Card className="p-5 text-sm text-muted-foreground">장이 올라온 편이 아직 없어요.</Card>}
        {withSlides.map((ep) => (
          <EpisodeReview key={ep.id} {...reviewProps(ep)} />
        ))}
        {withoutSlides.length > 0 && (
          <details className="grid gap-3">
            <summary className="cursor-pointer text-sm font-bold">장이 아직 없는 편 {withoutSlides.length}편</summary>
            <div className="mt-3 grid gap-4">
              {withoutSlides.map((ep) => (
                <EpisodeReview key={ep.id} {...reviewProps(ep)} />
              ))}
            </div>
          </details>
        )}
      </section>

      <PerfTable
        rows={perfRows(d.episodes, d.fairs)}
        numbers={perfNumbers}
        readError={d.igError}
        linkSlot={(r) => <IgLinkCard key={`ig-${r.id}-${r.mediaId ?? "none"}`} episodeId={r.id} linkedId={r.mediaId} options={igOptions(r.id)} readError={d.igError} />}
        notifySlot={(r) => {
          const ep = episodeById.get(r.id);
          if (!ep) return null;
          return (
            <PostNotify
              episodeId={ep.id}
              label={r.label}
              view={notifyView(ep, d.boards ?? new Map())}
              boardError={d.boards === null}
              skipReady={ep.postNotifySkip !== undefined}
            />
          );
        }}
      />
    </div>
  );
}
