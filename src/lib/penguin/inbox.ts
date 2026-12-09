import "server-only";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition } from "@/lib/types";
import { loadContactBoard } from "@/lib/brands/board-load";
import { CONTACT_LOOKBACK_DAYS } from "@/lib/admin/today-load";
import { pickUnanswered, type BoardEntry, type UnansweredItem } from "./pick";

/**
 * 현황판(/admin/brands/contacts)과 같은 함수(loadContactBoard)로 박람회마다 줄을 읽는다.
 * 범위도 관리자 홈 "브랜드 연락 할 일"과 같다: 끝난 지 30일 안 박람회까지(CONTACT_LOOKBACK_DAYS).
 */
export async function loadBoardEntries(repo: Repository, today: string): Promise<BoardEntry[]> {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - CONTACT_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const fairs: Exhibition[] = (await repo.listExhibitions({ limit: 500, includeUnpublished: true })).data.filter((e) => e.endDate >= from);
  const perFair = await Promise.all(
    fairs.map(async (e) => {
      const { rows } = await loadContactBoard(repo, e, today);
      return rows.map((row) => ({ exhibition: { id: e.id, name: e.name, startDate: e.startDate }, row }));
    }),
  );
  return perFair.flat();
}

export async function loadUnanswered(repo: Repository, today: string): Promise<UnansweredItem[]> {
  return pickUnanswered(await loadBoardEntries(repo, today));
}
