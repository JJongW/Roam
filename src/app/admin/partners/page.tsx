import { getRepository } from "@/lib/repositories";
import { isApproverAdmin } from "@/lib/admin/approver";
import { adminEmailAllowlist } from "@/lib/env";
import { getAdminActor } from "@/lib/api/http";
import { todayISO } from "@/lib/exhibition/current";
import { loadPartners } from "@/lib/brands/partners-load";
import { filterCounts, matchesFilter, matchesQuery, PARTNER_FILTERS, sortPartners, type PartnerFilter } from "@/lib/brands/partners";
import { loadSales } from "@/lib/admin/sales-service";
import { PartnerDetail, PartnerFilters, PartnerLinks, PartnerList } from "@/components/admin/partners/partners-view";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "브랜드 파트너" };
export const dynamic = "force-dynamic";

/** 목록 한 번에 보여 줄 줄 수. 넘으면 찾기로 좁힌다. */
const LIST_LIMIT = 200;

type Props = { searchParams: Promise<{ f?: string; q?: string; brand?: string }> };

/**
 * 관리자 > 브랜드 파트너(2026-12-07 PRD 인터뷰 11, 시안 A). 브랜드 목록에서 고르면 오른쪽에 상세(출전 이력과 행사별 허락,
 * 허락 범위, 받은 사진, 실린 곳, 연락 금지)가 열리고, 아래에 그 브랜드가 걸린 연결 확인 짝이 보여요.
 * 버린 시안 B의 단점은 결정 문서(docs/decisions/2026-12-07_관리자-개편-4단계-브랜드파트너.md)에 적었어요.
 */
export default async function AdminPartnersPage({ searchParams }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const sp = await searchParams;
  const f: PartnerFilter = PARTNER_FILTERS.some((x) => x.key === sp.f) ? (sp.f as PartnerFilter) : "all";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const [data, actor] = await Promise.all([loadPartners(await getRepository(), todayISO()), getAdminActor()]);
  const canApprove = isApproverAdmin(actor, adminEmailAllowlist, process.env);

  const counts = filterCounts(data.partners);
  const matched = sortPartners(data.partners.filter((p) => matchesFilter(p, f) && matchesQuery(p, q)));
  const list = matched.slice(0, LIST_LIMIT);
  const selected = data.partners.find((p) => p.exhibitorId === sp.brand) ?? list[0] ?? null;
  // 영업 건(0087)은 표가 없어도 화면을 막지 않는다(loadSales는 던지지 않는다).
  const sales = selected ? await loadSales(await getRepository(), { exhibitorId: selected.exhibitorId, withPayments: false }) : undefined;

  return (
    <div data-admin-wide className="grid gap-5">
      <div>
        <h1 className="text-2xl font-bold">브랜드 파트너</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          허락한 브랜드, 받은 사진과 실린 곳, 다음 행사에 다시 연락할 곳을 브랜드마다 봐요. 허락은 행사마다 따로예요.
        </p>
        {data.missing.length > 0 && (
          <p className="mt-1 text-xs text-warning">읽지 못한 칸: {data.missing.join(", ")}. 그 칸은 기록 없음으로 보여요.</p>
        )}
      </div>
      <PartnerFilters f={f} q={q} counts={counts} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <PartnerList list={list} selected={selected?.exhibitorId ?? null} f={f} q={q} total={matched.length} />
        {selected ? (
          <PartnerDetail p={selected} canApprove={canApprove} canSaveDnc={data.canSaveDnc} missing={data.missing} sales={sales} />
        ) : (
          <p className="text-sm text-muted-foreground">브랜드 기록이 없어요.</p>
        )}
      </div>
      {selected && <PartnerLinks p={selected} rows={data.links} rejectedCount={data.rejectedLinks} />}
    </div>
  );
}
