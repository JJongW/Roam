import type { LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/common/states";

/**
 * 메뉴 B(2026-12-07)에 새로 생긴 묶음 중 아직 화면이 없는 곳. 무엇이 들어올지 한 줄만 적는다.
 * 기능은 Plan 단계별 인터뷰로 정한 뒤 만든다(Roam-design docs/product/2026-12-07_admin-개편-Plan.md).
 */
export function AdminComingSoon({ title, icon, upcoming }: { title: string; icon: LucideIcon; upcoming: string }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">{title}</h1>
      <EmptyState icon={icon} title="준비 중이에요" description={upcoming} bordered />
    </div>
  );
}
