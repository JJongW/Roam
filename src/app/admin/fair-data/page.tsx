import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { FLOORPLANS } from "@/lib/floorplans";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { d7Pending } from "@/lib/admin/fair-data";
import { loadFairData } from "@/lib/admin/fair-data-load";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { D7Summary, FairDataTable, FairStrip } from "@/components/admin/fair-data/fair-data-view";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "행사 데이터" };
export const dynamic = "force-dynamic";

/**
 * 관리자 > 행사 데이터 준비표(2026-12-07 시안 A). 행사마다 D-7 판정, 배치도, 부스, 브랜드(보드와 파일), 태그 남은 곳,
 * 검수 대기, 인입 상태를 한 줄로 보고, 칸을 누르면 그 작업 화면으로 간다. 예전 메뉴 아홉은 주소 그대로 메뉴에 남는다.
 * 버린 시안 B(할 일 한 곳)의 단점: 행사 전체가 얼마나 준비됐는지는 위 한 줄에서만 보이고, 큰 덩어리가 한 줄로 접혀 무게가 가려진다.
 */
export default async function AdminFairDataPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { exhibitions, exhibition } = await getAdminFairScope();
  const today = todayISO();
  const rows = await loadFairData(await getRepository(), { exhibitions, today, floorplanSlugs: new Set(Object.keys(FLOORPLANS)) });
  const selected = exhibition ? rows.find((r) => r.id === exhibition.id) : undefined;

  return (
    <div data-admin-wide className="grid gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <AdminFairHeader
          title="행사 데이터"
          exhibition={exhibition}
          description="행사, 부스, 이벤트, 브랜드, 인입, 초안 검수, 태그 검토, 대조 검수, 연결 확인을 행사별 준비표 한 장으로 봐요."
        />
        <D7Summary items={d7Pending(rows, today)} />
      </div>
      {selected ? (
        <FairStrip row={selected} />
      ) : (
        exhibition && <p className="text-sm text-muted-foreground">고른 행사({exhibition.name})는 준비표 범위 밖이에요. 준비표는 안 끝났거나 끝난 지 30일 안인 행사만 보여요.</p>
      )}
      <FairDataTable rows={rows} selectedId={exhibition?.id ?? null} />
      <p className="text-xs leading-relaxed text-muted-foreground">
        칸을 누르면 그 행사를 고른 채 그 일을 하는 화면으로 가요. 배치도는 행사, 부스 수는 부스, 브랜드는 연결 확인, 태그는 태그 검토, 검수
        대기는 초안 검수(대조 검수는 메뉴에서), 인입 파일은 인입이에요. D-7 판정은 홈 행사 카드와 같은 순서(배치도, 행사 등록, 브랜드, 부스)로 정해요.
      </p>
    </div>
  );
}
