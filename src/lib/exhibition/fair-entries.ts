import "server-only";
import { getRepository } from "@/lib/repositories";
import { publicRead } from "@/lib/supabase/public-read";
import type { FairEntry } from "./fair-groups";
import type { MeFair } from "@/lib/me/view";

/**
 * 홈(20-01)과 박람회 전체(20-02)가 읽는 박람회 목록과 열 수 있는지(openable.ts).
 * 못 불러오면 `failed`를 켜고 빈 목록을 준다(화면이 2-01 실패 안내를 띄운다).
 * 올린 행사만 읽는 공개 데이터라 요청을 읽지 않는 범위(publicRead)에서 읽는다 — 두 화면이 캐시에 든다(2026-12-25).
 */
export async function loadFairEntries(): Promise<{
  entries: FairEntry[];
  fairs: MeFair[];
  failed: boolean;
}> {
  try {
    const repo = await getRepository();
    const { data, openIds } = await publicRead(async () => {
      const { data } = await repo.listExhibitions({ limit: 100 });
      return { data, openIds: await repo.openExhibitionIds(data.map((ex) => ex.id)) };
    });
    const entries = data.map((fair) => ({ fair, openable: openIds.has(fair.id) }));
    const fairs = data.map((e) => ({
      id: e.id,
      slug: e.slug,
      name: e.name,
      venue: e.venue,
      startDate: e.startDate,
      endDate: e.endDate,
    }));
    return { entries, fairs, failed: false };
  } catch {
    return { entries: [], fairs: [], failed: true };
  }
}
