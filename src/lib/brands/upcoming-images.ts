// 다가오는 참가의 부스 사진은 열린 박람회 것만(2026-12-08 Ted). #301이 `listUpcomingParticipations`의 부스에 images를 더하면서
// 로그인 응답(`/api/me/reentry`, `/api/me/brand-hearts`)에도 아직 진행 예정(지도에 부스 없음)인 박람회의 부스 사진이 실렸다.
// 공개 API(`lib/brands/next-fair.ts`)와 같은 기준 `repo.openExhibitionIds`로 거른다. 참가와 부스 번호는 예전처럼 그대로 둔다.
import type { Repository } from "@/lib/repositories/types";
import type { UpcomingParticipation } from "@/lib/types";

/** 열리지 않은 박람회 참가의 booth.images를 뺀다(키째). 사진이 실린 참가가 없으면 저장소를 묻지 않는다. */
export async function withOpenFairBoothImages(
  repo: Pick<Repository, "openExhibitionIds">,
  list: UpcomingParticipation[],
): Promise<UpcomingParticipation[]> {
  const ids = [...new Set(list.filter((u) => u.booth?.images).map((u) => u.exhibition.id))];
  if (ids.length === 0) return list;
  const open = await repo.openExhibitionIds(ids);
  return list.map((u) => {
    if (!u.booth?.images || open.has(u.exhibition.id)) return u;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { images, ...booth } = u.booth;
    return { ...u, booth };
  });
}
