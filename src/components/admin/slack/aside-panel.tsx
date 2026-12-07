"use client";

import { useRouter } from "next/navigation";
import type { AsideFeed } from "@/lib/brands/aside-feed";
import { AsideInbox } from "@/components/admin/brands/aside-inbox";

/** 소통 화면의 Aside 요청함. 연락 보드 둘째 탭과 같은 컴포넌트, 같은 표(penguin_draft, penguin_inbound)다. 브랜드를 누르면 연락 보드로 간다. */
export function AsidePanel({ feed, names, exhibitionId }: { feed: AsideFeed | null; names: Record<string, string>; exhibitionId: string }) {
  const router = useRouter();
  return (
    <AsideInbox
      feed={feed}
      nameOf={(pid) => names[pid]}
      onBrand={() => router.push(`/admin/brands/contacts?fair=${encodeURIComponent(exhibitionId)}`)}
    />
  );
}
