"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Building2,
  Store,
  CalendarClock,
  BarChart3,
  Compass,
  Palette,
  History,
  Users,
  AlertTriangle,
  Upload,
  GitCompare,
  Sparkles,
  ScanSearch,
  ClipboardList,
  Tags,
  Send,
  Newspaper,
  Activity,
  ListTodo,
  Tag,
  GalleryHorizontal,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/common/theme-toggle";

const ITEMS = [
  { href: "/admin", label: "개요", icon: LayoutDashboard, exact: true },
  { href: "/admin/exhibitions", label: "행사", icon: Building2 },
  { href: "/admin/booths", label: "부스", icon: Store },
  // 모든 박람회의 브랜드 프로필 + 연결 확인 목록(예전 "브랜드 연결"을 합쳤다, 2026-11-03).
  { href: "/admin/brands", label: "브랜드", icon: Tags },
  // 사진 허락 연락 현황(2026-11-17). 보내기는 사람이 한다 — 보드는 현황과 기록만.
  { href: "/admin/brands/contacts", label: "브랜드 연락", icon: Send },
  { href: "/admin/intake", label: "인입", icon: Upload },
  { href: "/admin/enrichment", label: "초안 검수", icon: Sparkles },
  // 자동 태깅이 단 태그 확인(0083, B안 2026-12-02). 옆 숫자는 안 본 태그가 남은 곳 수.
  { href: "/admin/tags/review", label: "태그 검토", icon: Tag },
  { href: "/admin/articles", label: "아티클", icon: Newspaper },
  // 운영 할 일(달력토끼, 0079). 박람회 날짜로 만든 추천과 직접 더한 할 일.
  { href: "/admin/tasks", label: "할 일", icon: ListTodo },
  // 인스타 카드뉴스 편 현황(0084). 할 일의 하위 화면이다.
  { href: "/admin/tasks/card-news", label: "카드뉴스", icon: GalleryHorizontal },
  { href: "/admin/verify", label: "대조 검수", icon: ScanSearch, exact: true },
  { href: "/admin/changes", label: "변경 이력", icon: GitCompare },
  { href: "/admin/events", label: "이벤트", icon: CalendarClock },
  { href: "/admin/analytics", label: "분석", icon: BarChart3 },
  // iOS가 보내는 이름 붙은 이벤트가 들어오는지(0066). "이벤트"는 부스 프로그램 관리라 거기엔 안 보인다.
  { href: "/admin/app-events", label: "앱 이벤트", icon: Activity },
  { href: "/admin/survey", label: "설문", icon: ClipboardList },
  { href: "/admin/timeline", label: "타임라인", icon: History },
  { href: "/admin/accounts", label: "계정", icon: Users },
  { href: "/admin/errors", label: "오류/이슈", icon: AlertTriangle },
  { href: "/admin/design-system", label: "디자인 시스템", icon: Palette },
];

function useActive() {
  const pathname = usePathname();
  const matches = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  // 더 긴 메뉴가 맞으면 짧은 쪽은 끈다(/admin/brands/contacts에서 "브랜드"까지 켜지지 않게).
  return (href: string, exact?: boolean) =>
    exact
      ? pathname === href
      : matches(href) && !ITEMS.some((it) => it.href.length > href.length && it.href.startsWith(href) && matches(it.href));
}

/** 메뉴 옆 숫자(주소 → 수). 레이아웃이 센다. 못 세면 비운다. */
export type AdminNavCounts = Partial<Record<string, number>>;

function CountBadge({ n, active }: { n: number | undefined; active: boolean }) {
  if (!n) return null;
  return (
    <span className={cn("ml-auto font-mono text-xs tabular-nums", active ? "text-primary-foreground" : "text-muted-foreground")}>
      {n}
    </span>
  );
}

export function AdminSidebar({ counts = {} }: { counts?: AdminNavCounts }) {
  const isActive = useActive();
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-card px-3 py-5 md:flex">
      <Link
        href="/admin"
        className="mb-6 flex items-center gap-2 px-2 text-lg font-extrabold"
      >
        <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Compass className="size-4.5" />
        </span>
        Roam{" "}
        <span className="text-sm font-semibold text-muted-foreground">
          Admin
        </span>
      </Link>
      <nav className="flex flex-1 flex-col gap-1">
        {ITEMS.map((it) => {
          const active = isActive(it.href, it.exact);
          return (
            <Link
              key={it.href}
              href={it.href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors",
                active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary",
              )}
              aria-current={active ? "page" : undefined}
            >
              <it.icon className="size-5" />
              {it.label}
              <CountBadge n={counts[it.href]} active={active} />
            </Link>
          );
        })}
      </nav>
      <div className="flex items-center justify-between px-2">
        <Link
          href="/"
          className="text-xs text-muted-foreground hover:underline"
        >
          방문자 화면 →
        </Link>
        <ThemeToggle />
      </div>
    </aside>
  );
}

export function AdminTopNav({ counts = {} }: { counts?: AdminNavCounts }) {
  const isActive = useActive();
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-xl md:hidden">
      <div className="flex h-14 items-center justify-between px-4 pt-safe">
        <Link
          href="/admin"
          className="flex items-center gap-1.5 font-extrabold"
        >
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Compass className="size-4" />
          </span>
          Roam Admin
        </Link>
        <ThemeToggle />
      </div>
      <nav className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-2">
        {ITEMS.map((it) => {
          const active = isActive(it.href, it.exact);
          return (
            <Link
              key={it.href}
              href={it.href}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold",
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-foreground",
              )}
            >
              <it.icon className="size-4" />
              {it.label}
              <CountBadge n={counts[it.href]} active={active} />
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
