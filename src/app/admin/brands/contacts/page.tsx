import { cookies } from "next/headers";
import { getRepository } from "@/lib/repositories";
import { loadContactBoard } from "@/lib/brands/board-load";
import { resolveAdminExhibition, todayISO } from "@/lib/exhibition/current";
import { ADMIN_EXHIBITION_COOKIE } from "@/lib/constants";
import { ContactBoard } from "@/components/admin/brands/contact-board";
import { EmptyState } from "@/components/common/states";
import { getPenguinStore } from "@/lib/penguin/store";
import type { AsideFeed } from "@/lib/brands/aside-feed";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "브랜드 연락 현황" };

type Props = { searchParams: Promise<{ fair?: string }> };

/**
 * 브랜드 연락 현황 — 박람회 하나의 모든 브랜드가 사진 허락 연락에서 어디쯤인지 한눈에 보고
 * 한 번 눌러 고친다(2026-11-17 Ted: "현황 체크를 쉽게 할 수 있어야"). 보내기는 사람이 한다.
 * 박람회는 `?fair=`로 고르고, 없으면 관리자 위쪽에서 고른 박람회(쿠키)를 쓴다. 위쪽 고르기가 둘 다 맞춘다.
 * 2026-12-07 Ted(시안 A): 보드가 첫 화면, 브랜드를 누르면 오른쪽에 그 브랜드의 모든 기록. 둘째 탭 Aside 요청함은
 * 우편펭귄 표(penguin_draft, penguin_inbound)를 읽어 to-aside.md와 revisions.md를 대신한다.
 */
export default async function BrandContactsPage({ searchParams }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { fair } = await searchParams;
  const repo = await getRepository();
  const today = todayISO();
  const exhibitions = [...(await repo.listExhibitions({ limit: 500, includeUnpublished: true })).data].sort((a, b) =>
    b.startDate.localeCompare(a.startDate),
  );
  const cookieId = (await cookies()).get(ADMIN_EXHIBITION_COOKIE)?.value;
  const exhibition =
    exhibitions.find((e) => e.id === fair || e.slug === fair) ?? resolveAdminExhibition(exhibitions, cookieId, today);
  if (!exhibition) return <EmptyState title="박람회가 없어요" description="행사 메뉴에서 박람회를 먼저 만들어 주세요." bordered />;
  const [{ rows, mode, unlinkedBooths }, aside] = await Promise.all([
    loadContactBoard(repo, exhibition, today),
    getPenguinStore()
      .listByExhibition(exhibition.id)
      .catch((): AsideFeed | null => null),
  ]);
  return (
    <ContactBoard
      key={exhibition.id}
      exhibition={{ id: exhibition.id, slug: exhibition.slug, name: exhibition.name }}
      initialRows={rows}
      mode={mode}
      unlinkedBooths={unlinkedBooths}
      today={today}
      aside={aside}
    />
  );
}
