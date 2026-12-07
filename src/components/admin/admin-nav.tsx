"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Compass } from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { ADMIN_NAV, ADMIN_NAV_ITEMS, ADMIN_NAV_SECTIONS, activeNavHref, type AdminNavGroup, type AdminNavItem } from "@/lib/admin/nav";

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

function groupCount(g: AdminNavGroup, counts: AdminNavCounts): number {
  return g.items.reduce((s, it) => s + (counts[it.href] ?? 0), 0);
}

function ItemLink({
  item,
  label,
  active,
  count,
  nested,
}: {
  item: AdminNavItem;
  label: string;
  active: boolean;
  count: number | undefined;
  nested?: boolean;
}) {
  return (
    <Link
      href={item.href}
      className={cn(
        "flex items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors",
        nested ? "py-2 pl-11" : "py-2.5",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary",
      )}
      aria-current={active ? "page" : undefined}
    >
      {!nested && <item.icon className="size-5" />}
      {label}
      <CountBadge n={count} active={active} />
    </Link>
  );
}

/**
 * 묶음 하나. 항목이 하나뿐이면 묶음 이름이 곧 링크다. 여럿이면 접고 펴는 머리와 하위 항목이다.
 * 지금 화면이 든 묶음은 펴서 시작하고, 접힌 묶음은 하위 숫자 합을 머리에 붙인다.
 */
function NavGroup({ group, active, counts }: { group: AdminNavGroup; active: string | null; counts: AdminNavCounts }) {
  const containsActive = group.items.some((it) => it.href === active);
  const [open, setOpen] = useState(containsActive);
  if (group.items.length === 1) {
    const it = group.items[0];
    return <ItemLink item={{ ...it, icon: group.icon }} label={group.label} active={it.href === active} count={counts[it.href]} />;
  }
  const expanded = open || containsActive;
  const total = groupCount(group, counts);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-secondary",
          containsActive ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <group.icon className="size-5" />
        {group.label}
        <span className="ml-auto flex items-center gap-2">
          {!expanded && total > 0 && <span className="font-mono text-xs tabular-nums">{total}</span>}
          <ChevronDown className={cn("size-4 transition-transform", !expanded && "-rotate-90")} aria-hidden />
        </span>
      </button>
      {expanded && (
        <div className="mt-0.5 flex flex-col gap-0.5">
          {group.items.map((it) => (
            <ItemLink key={it.href} item={it} label={it.label} active={it.href === active} count={counts[it.href]} nested />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 메뉴 맨 아래 내 자리(홈 v2). 관리자 쿠키의 Google 이메일을 보인다. 역할(승인자 등)은 아직 담는 데이터가 없어
 * 관리자 게이트를 통과했다는 사실만 "관리자"로 적는다. 게이트가 꺼진 로컬 개발에선 이메일이 없다.
 */
function MeSlot({ me }: { me: string | null }) {
  const name = me ?? "로컬 개발";
  return (
    <div className="mt-3 flex items-center gap-2.5 border-t border-border px-2 pt-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary" aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0">
        <b className="block truncate text-sm" title={name}>
          {name}
        </b>
        <small className="block text-xs text-muted-foreground">관리자</small>
      </div>
    </div>
  );
}

export function AdminSidebar({ counts = {}, me = null }: { counts?: AdminNavCounts; me?: string | null }) {
  const active = activeNavHref(usePathname());
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-card px-3 py-5 md:flex">
      <Link href="/admin" className="mb-6 flex items-center gap-2 px-2 text-lg font-extrabold">
        <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Compass className="size-4.5" />
        </span>
        Roam <span className="text-sm font-semibold text-muted-foreground">Admin</span>
      </Link>
      <nav className="no-scrollbar -mx-1 flex flex-1 flex-col overflow-y-auto px-1">
        {ADMIN_NAV_SECTIONS.map((sec) => (
          <div key={sec.label ?? "top"} className="flex flex-col gap-1 pb-3">
            {sec.label && <p className="select-none px-3 pb-0.5 pt-1 text-xs font-semibold text-muted-foreground">{sec.label}</p>}
            {sec.groups.map((key) => {
              const g = ADMIN_NAV.find((x) => x.key === key);
              return g ? <NavGroup key={g.key} group={g} active={active} counts={counts} /> : null;
            })}
          </div>
        ))}
      </nav>
      <MeSlot me={me} />
      <div className="flex items-center justify-between px-2 pt-3">
        <Link href="/" className="text-xs text-muted-foreground hover:underline">
          방문자 화면 →
        </Link>
        <ThemeToggle />
      </div>
    </aside>
  );
}

export function AdminTopNav({ counts = {} }: { counts?: AdminNavCounts }) {
  const active = activeNavHref(usePathname());
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-xl md:hidden">
      <div className="flex h-14 items-center justify-between px-4 pt-safe">
        <Link href="/admin" className="flex items-center gap-1.5 font-extrabold">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Compass className="size-4" />
          </span>
          Roam Admin
        </Link>
        <ThemeToggle />
      </div>
      <nav className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-2">
        {ADMIN_NAV_ITEMS.map((it) => {
          const on = it.href === active;
          return (
            <Link
              key={it.href}
              href={it.href}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold",
                on ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground",
              )}
            >
              <it.icon className="size-4" />
              {it.label}
              <CountBadge n={counts[it.href]} active={on} />
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
