import { adminPageGate } from "@/components/admin/admin-page-gate";
import { getRepository } from "@/lib/repositories";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { FairScopeSync } from "@/components/admin/metrics/fair-scope-sync";
import { todayISO } from "@/lib/exhibition/current";
import { loadAppUsage, loadContactNumbers, loadFairMetrics, loadSurveyNumbers } from "@/lib/admin/metrics-load";
import { loadFairIgReach, loadInstagramView } from "@/lib/admin/ig-load";
import { getInsightsStore } from "@/lib/instagram/insights-server";
import { FairIgCard, InstagramTab } from "@/components/admin/metrics/instagram-tab";
import type { CardNewsEpisode } from "@/lib/types";
import {
  ContactTab,
  FairTab,
  METRIC_TABS,
  MetricTabs,
  MetricWarningRows,
  FairDatesLine,
  PhaseBar,
  SurveyTab,
  UsageTab,
  type MetricTab,
} from "@/components/admin/metrics/metrics-view";

export const metadata = { title: "지표" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string; fair?: string }> };

/**
 * 지표 묶음의 첫 화면(2026-12-07 Ted PRD 인터뷰 4, 8, 시안 A 행사 하나를 깊게).
 * 위쪽 행사 고르기로 정한 행사를 본다. 탭은 앱 사용, 행사별, 인스타, 브랜드 연락, 설문.
 * 버린 B(행사끼리 나란히)의 단점: 행사 하나의 하루하루와 우리가 한 일이 숫자에 닿은 모양을 한 화면에서 못 본다.
 * 행사끼리 비교는 핵심 지표 아래 "직전 행사" 줄 하나로, 개막 후 같은 날수로 맞춘다.
 * 결정 기록: docs/decisions/2026-12-07_관리자-개편-3단계-지표.md
 */
export default async function MetricsPage({ searchParams }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { tab: raw, fair: fairParam } = await searchParams;
  const tab: MetricTab = METRIC_TABS.some((t) => t.key === raw) ? (raw as MetricTab) : "fair";
  const repo = await getRepository();
  const scope = await getAdminFairScope();
  const { exhibitions } = scope;
  // ?fair=가 있으면 그 행사가 먼저다(홈 "나빠짐" 줄에서 온 경우). 위쪽 고르기도 그 행사로 맞춘다(FairScopeSync).
  const fromUrl = fairParam ? exhibitions.find((e) => e.id === fairParam || e.slug === fairParam) : undefined;
  const fair = fromUrl ?? scope.exhibition;
  const today = todayISO();
  // 나빠짐 줄은 탭과 상관없이 위에 보인다. 행사별 숫자는 그래서 늘 읽는다.
  const view = fair ? await loadFairMetrics(repo, fair, exhibitions, today) : null;
  // 인스타 숫자는 그 탭과 행사별 탭에서만 읽는다. 편을 못 읽으면(0084 전) 회차 연결 없이 숫자만 보인다.
  const needsIg = tab === "instagram" || (tab === "fair" && !!fair);
  const episodes: CardNewsEpisode[] = needsIg ? await repo.listCardNewsEpisodes().catch(() => []) : [];
  const igStore = needsIg ? getInsightsStore() : null;

  return (
    <div data-admin-wide className="grid gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <AdminFairHeader title="지표" exhibition={fair}>
          {fair && <FairDatesLine fair={fair} today={today} />}
        </AdminFairHeader>
        <PhaseBar fair={fair} today={today} />
      </div>
      <MetricWarningRows warnings={view?.warnings ?? []} day={today} />
      {fromUrl && fromUrl.id !== scope.exhibition?.id && <FairScopeSync exhibitionId={fromUrl.id} />}
      <MetricTabs active={tab} fair={fromUrl?.id} />
      {tab === "fair" &&
        (view && fair ? (
          <FairTab view={view} ig={<FairIgCard ig={await loadFairIgReach(igStore!, episodes, fair.id)} fairId={fair.id} />} />
        ) : (
          <p className="text-sm text-muted-foreground">기록 없음</p>
        ))}
      {tab === "usage" && <UsageTab days={(await loadAppUsage(repo, today))?.days ?? null} />}
      {tab === "instagram" && (
        <InstagramTab
          view={await loadInstagramView(igStore!, {
            episodes,
            fairs: exhibitions.map((e) => ({ id: e.id, name: e.name })),
            fairId: fair?.id ?? null,
          })}
        />
      )}
      {tab === "contact" && <ContactTab fair={fair} numbers={fair ? await loadContactNumbers(repo, fair, today) : null} />}
      {tab === "survey" && <SurveyTab summary={await loadSurveyNumbers(repo)} />}
    </div>
  );
}
