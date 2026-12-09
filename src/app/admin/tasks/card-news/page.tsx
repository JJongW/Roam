import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { periodLabel } from "@/lib/tokki/dates";
import { nextAction, summarizeEpisodes } from "@/lib/card-news/model";
import { CardNewsBoard, type CardNewsFairRow } from "@/components/admin/tasks/card-news-board";
import type { CardNewsEpisode } from "@/lib/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const dynamic = "force-dynamic";

/** 끝난 지 이만큼 지난 박람회는 다 올렸으면 접는다. */
const RECENT_DAYS = 30;

/**
 * 할 일 > 카드뉴스(0084). 박람회마다 카드뉴스가 몇 편이고 어디까지 왔는지 한눈에.
 * 상태는 헤더가 data/card-news/<slug>.json + npm run card-news로, 자동 게시는 ig:publish --episode로 채운다.
 * Ted는 앱으로 직접 올린 편과 브랜드 답만 여기서 누른다.
 */
export default async function AdminCardNewsPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();
  const today = todayISO();
  const since = new Date(Date.parse(today) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { data: fairs } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });

  let episodes: CardNewsEpisode[] = [];
  let loadError = "";
  try {
    episodes = await repo.listCardNewsEpisodes();
  } catch (e) {
    // 0084 적용 전이면 여기로 온다. 빈 목록으로 위장하지 않는다.
    loadError = e instanceof Error ? e.message : String(e);
  }

  const byFair = new Map<string, CardNewsEpisode[]>();
  for (const e of episodes) byFair.set(e.exhibitionId, [...(byFair.get(e.exhibitionId) ?? []), e]);
  const endOf = (f: { startDate: string; endDate: string }) => (f.endDate || f.startDate).slice(0, 10);

  const rows: CardNewsFairRow[] = fairs
    .filter((f) => {
      const eps = byFair.get(f.id);
      if (!eps) return false;
      // 다 올린 지난 박람회는 뺀다. 안 끝난 편이 있으면 오래돼도 보인다.
      return endOf(f) >= since || eps.some((e) => e.status !== "posted" && e.status !== "held");
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((f) => {
      const eps = byFair.get(f.id) ?? [];
      return {
        id: f.id,
        name: f.name,
        period: periodLabel(f.startDate.slice(0, 10), endOf(f)),
        summary: summarizeEpisodes(eps),
        next: nextAction(eps),
        episodes: eps,
      };
    });
  const noEpisodes = fairs
    .filter((f) => endOf(f) >= today && !byFair.has(f.id))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((f) => f.name);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link href="/admin/tasks" className="text-sm font-medium text-primary hover:underline">
          할 일로 돌아가기
        </Link>
        <h1 className="text-2xl font-extrabold">카드뉴스</h1>
        <p className="text-sm text-muted-foreground">
          박람회마다 인스타 카드뉴스가 몇 편이고 어디까지 왔는지 보여요. 편과 브랜드 목록은 헤더가 파일로 맞추고, 자동 게시한 편은 저절로
          올림이 돼요. 앱으로 직접 올린 편과 브랜드 답만 여기서 눌러 주세요.
        </p>
      </header>
      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          카드뉴스 편을 읽지 못했어요. 마이그레이션 0084를 적용했는지 확인해 주세요. ({loadError})
        </p>
      ) : (
        <>
          <CardNewsBoard fairs={rows} />
          {noEpisodes.length > 0 && (
            <p className="text-sm text-muted-foreground">편이 아직 없는 다가오는 박람회: {noEpisodes.join(", ")}</p>
          )}
        </>
      )}
    </div>
  );
}
