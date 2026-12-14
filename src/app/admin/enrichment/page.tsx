import { getRepository } from "@/lib/repositories";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { CandidateQueue } from "@/components/admin/candidate-queue";
import { CalibrationCard } from "@/components/admin/calibration-card";
import { calibration } from "@/lib/enrichment/calibration";
import { exhibitionTrust, MAX_DRAFT_ROUNDS } from "@/lib/enrichment/review-policy";
import { enrichmentQueue, enrichmentQueueByFair } from "@/lib/admin/queues";
import { DraftFairList } from "@/components/admin/draft-fair-list";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { EnrichmentViewTabs, ShortSummaryView } from "./short-summary-view";

/**
 * 검수 큐. 초안은 여기서 승인해야 booth_enrichment로 간다.
 * ?view=summary는 박람회별 부스 짧은 요약 목록(2026-12-11 Ted 16번 Q5: 보고, 고치고, 숨기기, short-summary-view.tsx).
 */
export default async function AdminEnrichmentPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { view } = await searchParams;
  if (view === "summary") return <ShortSummaryView />;
  const repo = await getRepository();
  const { exhibitions, exhibition } = await getAdminFairScope();

  // 큐 숫자는 관리자 홈과 같은 함수로 센다(lib/admin/queues.ts). 0.60 아래나 근거 못 찾은 초안은
  // 사람 큐에 올리지 않고 직접 조사할 목록(notFound)으로 따로 보여 준다.
  // 박람회별 줄은 홈 카드와 같은 함수(enrichmentQueueByFair)다. 고른 박람회가 0건이어도 홈 숫자가 여기 보인다.
  const [q, byFair] = await Promise.all([
    exhibition ? enrichmentQueue(repo, exhibition.id) : null,
    enrichmentQueueByFair(repo, exhibitions),
  ]);
  const reviewed = q?.reviewed ?? [];
  const cal = calibration(reviewed);
  const trust = q?.trust ?? exhibitionTrust([]);
  const giveUp = q?.giveUp ?? new Set<string>();
  const forHuman = q?.forHuman ?? [];
  const notFound = q?.notFound ?? [];
  const autoPassCount = q?.autoPassCount ?? 0;

  // 진행률은 **전 필드를 가져오는 조회**로 센다 — listBoothsByExhibitionId는
  // 컬럼을 좁혀서 enrichment가 늘 비어 보인다("없음"과 "비어 있음"의 그 함정).
  const booths = exhibition ? await repo.listBoothsFull(exhibition.id) : [];
  const exhibitors = booths.filter((b) => b.kind !== "facility");
  const filled = exhibitors.filter((b) => b.enrichment?.summary?.trim()).length;
  const boothNames = Object.fromEntries(
    booths.map((b) => [b.id, `${b.code ?? ""} ${b.name}`.trim()]),
  );

  return (
    <div className="space-y-6">
      <AdminFairHeader
        title="초안 검수"
        exhibitions={exhibitions}
        exhibition={exhibition}
        description="자동 초안은 여기서 승인해야 부스에 반영돼요. 고친 내용은 변경 이력에 남아 다음 초안을 더 좋게 만들어요."
      />
      <EnrichmentViewTabs current="queue" />
      <DraftFairList rows={byFair.rows} selectedId={exhibition?.id} />
      {exhibition && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">{exhibition.name} 채움 현황</p>
            <p className="text-sm text-muted-foreground">
              <span className="text-lg font-extrabold text-foreground">{filled}</span>
              {" / "}
              {exhibitors.length}곳
              <span className="ml-2">
                ({exhibitors.length ? Math.round((filled / exhibitors.length) * 100) : 0}%)
              </span>
            </p>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{
                width: `${exhibitors.length ? (filled / exhibitors.length) * 100 : 0}%`,
              }}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            시설 {booths.length - exhibitors.length}곳은 참가사가 아니라 셈에서 뺐어요.
            남은 {exhibitors.length - filled}곳, 검수 대기 {forHuman.length}건{q?.atLeast ? " 이상" : ""}
            {notFound.length > 0 && `, 직접 조사 ${notFound.length}건`}
          </p>
        </div>
      )}
      <CalibrationCard cal={cal} />

      {notFound.length > 0 && (
        <div className="rounded-2xl border border-warning/40 bg-warning/5 p-4">
          <p className="text-sm font-semibold">
            직접 조사 {notFound.length}곳, 기계가 못 찾은 곳
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            기계가 {MAX_DRAFT_ROUNDS}번(각 세 각도) 다시 찾아도 근거를 못 댄 곳이에요.
            다시 돌려도 웹에 없는 정보는 여전히 없어서 더 시도하지 않아요.
            인스타나 브랜드 사이트를 직접 찾아 <code>data/verified/</code>에 적으면
            대조 검수로 들어와요.
            {giveUp.size > 0 && ` 그중 ${giveUp.size}곳은 기계가 손을 뗐어요.`}
          </p>
          <p className="mt-2 text-sm">
            {notFound
              .map((c) => boothNames[c.boothId] ?? c.boothId)
              .join(", ")}
          </p>
        </div>
      )}

      <CandidateQueue
        candidates={forHuman}
        boothNames={boothNames}
        slug={exhibition?.slug ?? ""}
        autoPassCount={autoPassCount}
        policy={trust.policy}
      />
    </div>
  );
}
