import { Lock } from "lucide-react";
import { EmptyState } from "@/components/common/states";

/**
 * 역할 표(0089)로 막힌 관리자 화면(2026-12-08 PRD 인터뷰 13). 서버가 판정한 말을 그대로 보여 준다
 * (lib/admin/access.ts deniedMessage). 화면을 숨기기만 하지 않고, 그 화면의 데이터도 읽지 않은 채 이것만 그린다.
 * 페이지에서: `const gate = await checkAdminAccess(need); if (!gate.ok) return <AdminBlocked message={gate.message} />`.
 */
export function AdminBlocked({ message }: { message: string }) {
  return <EmptyState icon={Lock} title="볼 수 없는 화면이에요" description={message} bordered />;
}

/** 역할 표를 못 읽어 예전 규칙(ADMIN_EMAILS)으로 돌아갔다는 한 줄. 관리자 화면 맨 위(레이아웃)에 한 번만. */
export function AdminAccessNotice({ text }: { text: string }) {
  return (
    <p role="status" className="border-b border-border bg-warning/10 px-[var(--spacing-global-gutter)] py-2 text-xs text-warning md:px-8">
      {text}
    </p>
  );
}
