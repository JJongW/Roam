"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ApiClientError } from "@/lib/api/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isFairScopedPath } from "@/lib/admin/nav";
import { selectAdminExhibition } from "./select-exhibition";

export interface FairOption {
  id: string;
  slug: string;
  name: string;
  startDate: string;
}

/**
 * 관리자 위쪽 행사 고르기(2026-12-07 Ted, 메뉴 B "어느 화면이든 위에 행사 고르기").
 * 고른 값은 연락 보드와 같은 쿠키(ADMIN_EXHIBITION_COOKIE) 하나에 둔다. 그래서 어느 화면에서 골라도
 * 박람회 하나를 보는 화면은 모두 같은 행사를 본다. 주소에 `?fair=`가 있으면(연락 보드) 그 값이 먼저다.
 *
 * 박람회 하나를 보지 않는 화면(홈, 브랜드, 계정 등)에선 "전체"로 보인다. 그 화면은 행사로 거르지 않기 때문이다
 * (2026-11-19 Ted: 홈에 선택기가 떠 있으면 거르는 것처럼 읽힌다). 거기서 골라도 쿠키만 바뀐다.
 */
export function AdminFairBar({ fairs, selectedId }: { fairs: FairOption[]; selectedId: string | undefined }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  if (fairs.length === 0) return null;

  const scoped = isFairScopedPath(pathname);
  const fromUrl = params.get("fair");
  const urlFair = fromUrl ? fairs.find((f) => f.id === fromUrl || f.slug === fromUrl) : undefined;
  const current = scoped ? (urlFair?.id ?? selectedId) : undefined;
  const sorted = [...fairs].sort((a, b) => b.startDate.localeCompare(a.startDate));

  async function onChange(id: string) {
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

  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-sm font-semibold text-muted-foreground">행사</span>
      <Select value={current ?? ""} onValueChange={onChange} disabled={pending}>
        <SelectTrigger aria-label="볼 행사 고르기" className="h-9 w-56 max-w-full">
          <SelectValue placeholder="전체" />
        </SelectTrigger>
        <SelectContent>
          {sorted.map((f) => (
            <SelectItem key={f.id} value={f.id}>
              {f.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!scoped && <span className="hidden text-xs text-muted-foreground lg:inline">이 화면은 모든 행사를 보여 줘요</span>}
    </div>
  );
}
