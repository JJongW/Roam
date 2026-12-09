"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Search } from "lucide-react";
import { toast } from "sonner";
import { ApiClientError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { isFairScopedPath } from "@/lib/admin/nav";
import { buildFairPickerList, fairDateRange } from "@/lib/admin/fair-bar-order";
import { todayISO } from "@/lib/exhibition/current";
import { selectAdminExhibition } from "./select-exhibition";

export interface FairOption {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  /** 0101 이후 서비스에 안 올린 행사. 상태를 모르면 false. */
  unpublished?: boolean;
}

/**
 * 관리자 위쪽 행사 고르기(2026-12-07 Ted, 메뉴 B "어느 화면이든 위에 행사 고르기").
 * 고른 값은 연락 보드와 같은 쿠키(ADMIN_EXHIBITION_COOKIE) 하나에 둔다. 그래서 어느 화면에서 골라도
 * 박람회 하나를 보는 화면은 모두 같은 행사를 본다. 주소에 `?fair=`가 있으면(연락 보드) 그 값이 먼저다.
 *
 * 박람회 하나를 보지 않는 화면(홈, 브랜드, 계정 등)에선 "전체"로 보인다. 그 화면은 행사로 거르지 않기 때문이다
 * (2026-11-19 Ted: 홈에 선택기가 떠 있으면 거르는 것처럼 읽힌다). 거기서 골라도 쿠키만 바뀐다.
 *
 * 2026-12-09 Ted: 박람회가 쌓이면 긴 목록은 안 된다. 그래서 검색형이다. 거르기와 묶기는 `fair-bar-order.ts`.
 * 새 의존성 없이 버튼 + 펼침 패널 + 입력칸(ARIA combobox, listbox)으로 만든다.
 */
export function AdminFairBar({ fairs, selectedId }: { fairs: FairOption[]; selectedId: string | undefined }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const baseId = useId();

  const scoped = isFairScopedPath(pathname);
  const fromUrl = params.get("fair");
  const urlFair = fromUrl ? fairs.find((f) => f.id === fromUrl || f.slug === fromUrl) : undefined;
  const current = scoped ? (urlFair?.id ?? selectedId) : undefined;
  const currentFair = current ? fairs.find((f) => f.id === current) : undefined;

  const list = useMemo(
    () => buildFairPickerList(fairs, { today: todayISO(), query, selectedId: current }),
    [fairs, query, current],
  );
  const flat = useMemo(() => list.groups.flatMap((g) => g.fairs), [list]);

  // 펼치면 검색칸에 바로 입력할 수 있게 한다. 바깥을 누르면 닫는다.
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // 키보드로 옮긴 줄이 창 밖이면 보이게 굴린다.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (fairs.length === 0) return null;

  function openPanel() {
    setQuery("");
    const i = list.groups.flatMap((g) => g.fairs).findIndex((f) => f.id === current);
    setActive(Math.max(i, 0));
    setOpen(true);
  }

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function onChange(id: string) {
    setOpen(false);
    if (id === current) return;
    setPending(true);
    try {
      await selectAdminExhibition(id);
      // ?fair=가 있는 화면은 주소도 같이 바꾼다. 아니면 그 자리에서 다시 읽는다.
      if (fromUrl) {
        const next = new URLSearchParams(params.toString());
        next.set("fair", id);
        window.location.assign(`${pathname}?${next.toString()}`);
      } else {
        window.location.reload();
      }
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "행사를 바꾸지 못했어요");
      setPending(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flat.length) setActive((i) => (i + 1) % flat.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flat.length) setActive((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const f = flat[active];
      if (f) void onChange(f.id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-opt-${i}`;
  // 묶음마다 앞 묶음까지의 줄 수(키보드 이동은 펼친 목록 하나의 순번으로 한다).
  const offsets = list.groups.map((_, gi) => list.groups.slice(0, gi).reduce((n, g) => n + g.fairs.length, 0));

  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-sm font-semibold text-muted-foreground">행사</span>
      {/* Tab 등으로 포커스가 패널 밖으로 나가면 닫는다. 바깥 누르기는 pointerdown에서 닫는다(relatedTarget이 비는 경우). */}
      <div
        ref={rootRef}
        className="relative w-56 max-w-full"
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (open && next && !rootRef.current?.contains(next)) setOpen(false);
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          aria-label="볼 행사 고르기"
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={pending}
          onClick={() => (open ? setOpen(false) : openPanel())}
          onKeyDown={(e) => {
            if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              openPanel();
            }
          }}
          className="flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-background px-3.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className={cn("truncate", !currentFair && "text-muted-foreground")}>{currentFair?.name ?? "전체"}</span>
          <ChevronDown className="size-4 shrink-0 opacity-60" />
        </button>

        {open && (
          <div className="absolute left-0 top-full z-50 mt-1 flex w-80 max-w-[calc(100vw-5rem)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-pop)]">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={flat[active] ? optionId(active) : undefined}
                aria-label="행사 이름 찾기"
                placeholder="행사 이름 찾기"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                className="h-11 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
              />
            </div>
            <ul ref={listRef} id={listId} tabIndex={-1} role="listbox" aria-label="행사" className="max-h-80 overflow-y-auto overscroll-contain p-1.5">
              {list.groups.map((g, gi) => (
                <li key={g.key} role="presentation">
                  <div className="px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground">{g.label}</div>
                  <ul role="group" aria-label={g.label}>
                    {g.fairs.map((f, fi) => {
                      const i = offsets[gi] + fi;
                      const selected = f.id === current;
                      return (
                        <li
                          key={f.id}
                          id={optionId(i)}
                          data-index={i}
                          role="option"
                          aria-selected={selected}
                          onPointerMove={() => setActive(i)}
                          onClick={() => void onChange(f.id)}
                          className={cn(
                            "relative flex w-full cursor-pointer select-none items-center gap-2 rounded-lg py-2 pl-8 pr-2 text-sm",
                            i === active && "bg-secondary",
                          )}
                        >
                          <span className="absolute left-2 flex size-4 items-center justify-center">
                            {selected && <Check className="size-4" />}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{f.name}</span>
                          {f.unpublished && (
                            <span className="shrink-0 rounded-full border border-border px-1.5 text-xs text-muted-foreground">
                              안 보임
                            </span>
                          )}
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {fairDateRange(f.startDate, f.endDate)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
              {flat.length === 0 && (
                <li role="presentation" className="px-2 py-3 text-sm text-muted-foreground">
                  찾는 행사가 없어요
                </li>
              )}
              {list.hiddenEndedCount > 0 && (
                <li role="presentation" className="px-2 pb-1 pt-2 text-xs text-muted-foreground">
                  끝난 행사 {list.hiddenEndedCount}곳은 찾기로 볼 수 있어요
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
      {!scoped && <span className="hidden text-xs text-muted-foreground lg:inline">이 화면은 모든 행사를 보여 줘요</span>}
    </div>
  );
}
