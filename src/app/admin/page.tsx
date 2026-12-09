import { getRepository } from "@/lib/repositories";
import { listExhibitionsCached } from "@/lib/repositories/cached";
import { todayISO } from "@/lib/exhibition/current";
import { FLOORPLANS } from "@/lib/floorplans";
import { loadAdminHome } from "@/lib/admin/home-load";
import { loadHomeMetricWarnings } from "@/lib/admin/metrics-load";
import { loadHomeDevWarnings } from "@/lib/admin/dev-progress-load";
import { checkAdminAccess } from "@/lib/admin/access-server";
import { ApprovalQueue, HomeHeader, UpcomingFairCards, WarningLine } from "@/components/admin/home/admin-home";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "홈" };

/**
 * 관리자 홈(2026-12-07 Ted 결정). 순서는 시안 A(경고 줄 → 다가오는 행사 진행 → 승인 대기),
 * 생김새는 홈 v2(Roam-design docs/decisions/assets/2026-12-07_admin-홈-v2.html)와 행사 카드 세로 타임라인(변형 2).
 * 버린 안 B(승인 대기 먼저)의 단점: 첫 화면이 할 일 목록처럼 보여 "행사별 진행 현황이 첫 화면"과 어긋난다.
 * 버린 변형 1(가로 단계 줄)의 단점: 칸이 좁아 이유를 카드 아래로 따로 빼야 한다.
 * 숫자는 실제 기록만 보인다. 판정할 데이터가 없으면 "기록 없음"으로 둔다(시안의 예시 숫자를 베끼지 않는다).
 * 옛 홈(지표, 처리할 것, 다가오는 박람회 준비, 행사 포트폴리오)은 지표 > 전체 개요(/admin/overview)로 옮겼다.
 */
export default async function AdminHomePage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();
  const today = todayISO();
  const { data: exhibitions } = await listExhibitionsCached("admin");
  const [home, metricWarnings, devWarnings] = await Promise.all([
    loadAdminHome(repo, { exhibitions, today, floorplanSlugs: new Set(Object.keys(FLOORPLANS)) }),
    // 나빠짐: 지표 화면과 같은 판정(기간 중이거나 끝난 지 3일 안의 행사).
    loadHomeMetricWarnings(repo, exhibitions, today),
    // 급한 개발 경고(2026-12-08 인터뷰 15): 운영 배포 실패, 실행본 뒤처짐, 마이그레이션 미적용. 슬랙은 안 보낸다.
    // 승인자 역할에게만(개발 진행 화면과 같은 문, lib/admin/access.ts).
    checkAdminAccess({ role: "approver" }).then((r) => loadHomeDevWarnings(repo, r.ok)),
  ]);

  return (
    // data-admin-wide: 레이아웃이 넓게 쓴다(layout.tsx).
    <div data-admin-wide className="grid gap-7">
      <HomeHeader week={home.week} />
      <WarningLine warnings={home.warnings} approvals={home.approvals} metrics={metricWarnings} dev={devWarnings} />
      <UpcomingFairCards fairs={home.fairs} cardNewsError={home.cardNewsError} />
      <ApprovalQueue approvals={home.approvals} others={home.others} />
    </div>
  );
}
