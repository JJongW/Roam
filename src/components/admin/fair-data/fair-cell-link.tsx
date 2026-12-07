"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ApiClientError } from "@/lib/api/client";
import { selectAdminExhibition } from "@/components/admin/select-exhibition";
import { cn } from "@/lib/utils";

/**
 * 준비표 칸 하나. 누르면 그 행사를 위쪽 행사 고르기(쿠키)에 맞춘 뒤 작업 화면으로 간다.
 * 작업 화면(부스, 태그 검토, 초안 검수 등)은 고른 행사를 쿠키로 읽기 때문이다.
 */
export function FairCellLink({
  exhibitionId,
  href,
  className,
  children,
}: {
  exhibitionId: string | null;
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, setPending] = useState(false);
  async function go(e: React.MouseEvent<HTMLAnchorElement>) {
    if (!exhibitionId || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    setPending(true);
    try {
      await selectAdminExhibition(exhibitionId);
      window.location.assign(href);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.error.message : "행사를 고르지 못했어요");
      setPending(false);
    }
  }
  return (
    <a href={href} onClick={go} aria-busy={pending} className={cn("block rounded-lg px-2 py-1.5 hover:bg-secondary", pending && "opacity-60", className)}>
      {children}
    </a>
  );
}
