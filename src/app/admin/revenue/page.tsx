import { Card } from "@/components/ui/card";
import { MANUAL_SOURCE, PRICE_NOTE, PRICE_ROWS, SALES_STAGES, TAX_CALENDAR, TAX_NOTE } from "@/lib/admin/revenue";

export const metadata = { title: "수익과 B2B" };

/**
 * 관리자 > 수익과 B2B(2026-12-07 PRD 인터뷰 12, 시안 A). 영업 일곱 단계 보드, 단가표, 세무 달력.
 * 표와 달력은 Roam-design 매뉴얼에서 옮긴 상수(lib/admin/revenue.ts)이고, 영업 건, 매출, 계약, 영수증 기록은 아직 없어
 * 숫자를 내지 않고 "기록 없음"으로 둔다. 영업 건 표는 0087 마이그레이션 파일만 있고 운영에 적용하지 않았다.
 */
export default function AdminRevenuePage() {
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
          <h2 className="text-lg font-bold">영업 보드</h2>
          <span className="text-xs text-muted-foreground">매뉴얼 §4-3 일곱 단계. 브랜드 연락 보드의 허락과는 따로예요(돈이 오가는 건만)</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          {SALES_STAGES.map((s) => (
            <Card key={s.key} className="grid content-start gap-1.5 p-3">
              <span className="text-xs font-bold text-muted-foreground">
                {s.no} {s.label}
              </span>
              <b className="text-sm text-muted-foreground">기록 없음</b>
              <small className="text-[11px] text-muted-foreground">{s.due ?? s.output}</small>
            </Card>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">영업 건을 담을 표는 아직 운영에 없어요. 그래서 단계마다 기록 없음이에요. 매출, 계약, 영수증도 기록이 없어요.</p>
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
