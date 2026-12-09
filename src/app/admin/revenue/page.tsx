import Link from "next/link";
import { Card } from "@/components/ui/card";
import { MANUAL_SOURCE, PRICE_NOTE, PRICE_ROWS, TAX_CALENDAR, TAX_NOTE } from "@/lib/admin/revenue";
import { PRODUCT_KEYS, PRODUCT_LABEL } from "@/lib/admin/sales";
import { loadSales, MISSING_0087 } from "@/lib/admin/sales-service";
import { getRepository } from "@/lib/repositories";
import type { ChangeRecord } from "@/lib/types";
import { ClosedDeals, DealDetail, SalesBoard } from "@/components/admin/sales/sales-board";
import { DealForm } from "@/components/admin/sales/sales-actions";
import { cn } from "@/lib/utils";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "수익과 B2B" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ new?: string; brand?: string; fair?: string; deal?: string }> };

/** 폼과 이름 표시에 쓰는 브랜드, 행사 목록. 읽지 못하면 빈 목록(폼에서 고를 수 없을 뿐 화면은 열린다). */
async function loadChoices(repo: Awaited<ReturnType<typeof getRepository>>) {
  const [graph, fairs] = await Promise.all([
    repo.loadExhibitorGraph().catch((e) => (console.error("[admin/revenue] 브랜드 읽기 실패", e), null)),
    repo.listExhibitions({ limit: 200, includeUnpublished: true }).catch((e) => (console.error("[admin/revenue] 행사 읽기 실패", e), null)),
  ]);
  return {
    brands: (graph?.exhibitors ?? []).map((x) => ({ id: x.id, name: x.canonicalName })).sort((a, b) => a.name.localeCompare(b.name)),
    fairs: (fairs?.data ?? []).map((f) => ({ id: f.id, name: f.name })),
  };
}

/**
 * 관리자 > 수익과 B2B(2026-12-07 PRD 인터뷰 12, 시안 A). 영업 일곱 단계 보드, 단가표, 세무 달력.
 * 표와 달력은 Roam-design 매뉴얼에서 옮긴 상수(lib/admin/revenue.ts)이고, 영업 건, 매출, 계약, 영수증 기록은 아직 없어
 * 숫자를 내지 않고 "기록 없음"으로 둔다. 영업 건(0087, 12-08 인터뷰 13)은 "+ 영업 건"으로 넣고 보드 버튼으로 옮긴다.
 * 0087이 운영에 없으면 "기록 없음"과 적용 안내만 보이고 화면은 그대로 열린다(lib/admin/sales-service.ts loadSales).
 */
export default async function AdminRevenuePage({ searchParams }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const sp = await searchParams;
  const repo = await getRepository();
  const [sales, choices] = await Promise.all([loadSales(repo), loadChoices(repo)]);
  const deals = sales.state === "ok" ? sales.deals : null;
  const fairName = (id: string | null) => (id ? (choices.fairs.find((f) => f.id === id)?.name ?? null) : null);
  const selected = deals && sp.deal ? (deals.find((d) => d.id === sp.deal) ?? null) : null;
  const showForm = sp.new === "1" && !selected;
  let changes: ChangeRecord[] | null = [];
  if (selected) {
    try {
      const [a, b] = await Promise.all([
        repo.listChanges({ entity: "sales_deal", entityId: selected.id, limit: 30 }),
        repo.listChanges({ entity: "sales_deal_payment", scopeId: selected.id, limit: 30 }),
      ]);
      changes = [...a, ...b].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
    } catch (e) {
      console.error("[admin/revenue] 변경 이력 읽기 실패", e);
      changes = null;
    }
  }
  const open = deals?.filter((d) => d.status === "open").length ?? 0;
  const panel = showForm || selected;

  return (
    <div data-admin-wide className="grid gap-6">
      <div>
        <h1 className="text-2xl font-bold">수익과 B2B</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          주최사와 브랜드 영업을 봐요. 단가와 사업 판단은 제안, 세무와 법률은 가설이에요. 출처는 {MANUAL_SOURCE.repo} 매뉴얼({MANUAL_SOURCE.commit})이에요.
        </p>
      </div>

      <section aria-label="영업 보드" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold">
            영업 보드 <span className="text-sm font-normal text-muted-foreground">진행 중 {deals ? `${open}건` : "기록 없음"}</span>
          </h2>
          <span className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">매뉴얼 §4-3 일곱 단계. 브랜드 연락 보드의 허락과는 따로예요(돈이 오가는 건만)</span>
            <Link href="/admin/revenue?new=1" className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">
              + 영업 건
            </Link>
          </span>
        </div>
        {sales.state === "missing" && <p className="text-xs text-warning">기록 없음. 영업 건 표(0087)가 아직 운영에 없어요. 0087을 적용하면 여기서 넣고 옮길 수 있어요.</p>}
        {sales.state === "error" && <p className="text-xs text-warning">기록 없음. 영업 건을 읽지 못했어요. 잠시 뒤 새로 고쳐 주세요.</p>}
        <div className={cn("grid items-start gap-4", panel && "xl:grid-cols-[minmax(0,1fr)_380px]")}>
          <div className="grid gap-3">
            <SalesBoard deals={deals} fairName={fairName} selected={selected?.id ?? null} />
            {deals && <ClosedDeals deals={deals} />}
            <p className="text-xs text-muted-foreground">
              옮길 때마다 변경 이력에 한 줄이 남아요(누가, 언제, 어느 단계에서 어느 단계로). 잘못 옮기면 상세의 변경 이력에서 그 줄을 되돌려요.
            </p>
          </div>
          {showForm && (
            <Card className="p-5">
              <DealForm
                brands={choices.brands}
                fairs={choices.fairs}
                products={PRODUCT_KEYS.map((k) => ({ key: k, label: PRODUCT_LABEL[k] }))}
                prefill={{ brandId: sp.brand ?? null, fairId: sp.fair ?? null }}
                disabledReason={sales.state === "missing" ? MISSING_0087 : null}
                closeHref="/admin/revenue"
              />
            </Card>
          )}
          {selected && (
            <DealDetail
              deal={selected}
              payments={sales.state === "ok" ? sales.payments.filter((p) => p.dealId === selected.id) : []}
              changes={changes}
              fairName={fairName(selected.exhibitionId)}
            />
          )}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section aria-label="단가표" className="grid gap-2">
          <h2 className="text-lg font-bold">상품(부가세 별도, 제안)</h2>
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead className="bg-secondary text-[11px] font-bold text-muted-foreground">
                <tr>
                  {["상품", "파일럿", "초기 유료", "성장기"].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PRICE_ROWS.map((r) => (
                  <tr key={r.product} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-semibold">
                      {r.product}
                    </th>
                    {[r.pilot, r.early, r.growth].map((v, i) => (
                      <td key={i} className={v ? "px-3 py-2" : "px-3 py-2 text-muted-foreground"}>
                        {v ?? "없음"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{PRICE_NOTE}</p>
        </section>

        <section aria-label="세무 달력" className="grid gap-2">
          <h2 className="text-lg font-bold">세무 달력</h2>
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[420px] text-left text-xs">
              <thead className="bg-secondary text-[11px] font-bold text-muted-foreground">
                <tr>
                  {["시기", "무엇", "누가"].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {TAX_CALENDAR.map((r) => (
                  <tr key={r.when + r.what} className="border-t border-border">
                    <td className="whitespace-nowrap px-3 py-2 font-semibold">{r.when}</td>
                    <td className="px-3 py-2">{r.what}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{r.who}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{TAX_NOTE}</p>
        </section>
      </div>
    </div>
  );
}
