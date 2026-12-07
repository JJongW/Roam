import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * 설정 안 작은 메뉴(2026-12-07 시안 A). 기존 화면(앱 사용자 계정, 변경 이력, 타임라인, 디자인 시스템)은 주소 그대로 두고 이 메뉴로 묶는다.
 */
export const SETTINGS_NAV: { group: string; items: { href: string; label: string }[] }[] = [
  {
    group: "사람",
    items: [
      { href: "/admin/settings", label: "관리자와 권한" },
      { href: "/admin/settings#approver", label: "승인자 슬랙 연결" },
      { href: "/admin/accounts", label: "앱 사용자 계정" },
    ],
  },
  {
    group: "기록",
    items: [
      { href: "/admin/changes", label: "변경 이력" },
      { href: "/admin/timeline", label: "타임라인" },
    ],
  },
  { group: "값", items: [{ href: "/admin/design-system", label: "디자인 시스템" }] },
];

export function SettingsNav({ current }: { current: string }) {
  return (
    <nav aria-label="설정 메뉴" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-card px-4 py-2.5">
      <b className="text-sm">설정</b>
      {SETTINGS_NAV.map((g) => (
        <span key={g.group} className="flex flex-wrap items-center gap-1.5">
          <small className="text-[11px] text-muted-foreground">{g.group}</small>
          {g.items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              aria-current={it.href === current ? "page" : undefined}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-semibold",
                it.href === current ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary",
              )}
            >
              {it.label}
            </Link>
          ))}
        </span>
      ))}
    </nav>
  );
}
