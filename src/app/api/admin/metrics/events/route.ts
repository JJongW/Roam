import { fail, requireAdmin } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { listExhibitionsCached } from "@/lib/repositories/cached";
import { todayISO } from "@/lib/exhibition/current";
import { fairEvents } from "@/lib/admin/metrics-load";
import { eventsCsv } from "@/lib/admin/metrics-csv";

/**
 * 지표 화면의 "원본 기록 내려받기"(시안 A 요약 → 표 → 원본). 읽기만 한다.
 * 그 행사의 앱 이벤트(개막 7일 전부터 끝난 뒤 3일까지, 오늘까지)를 지표 화면이 세는 칸 그대로 내보낸다.
 * 계정 id는 내보내지 않는다. 기기는 anon_id(설치 단위 임의 값)만.
 */
export async function GET(req: Request) {
  const denied = await requireAdmin("read");
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("exhibitionId");
  if (!id) return fail("VALIDATION", "exhibitionId가 필요해요");
  const { data: exhibitions } = await listExhibitionsCached("admin");
  const fair = exhibitions.find((e) => e.id === id);
  if (!fair) return fail("NOT_FOUND", "행사를 찾을 수 없어요");
  const repo = await getRepository();
  const [events, booths] = await Promise.all([fairEvents(repo, fair, todayISO()), repo.listBoothsByExhibitionId(fair.id).catch(() => [])]);
  if (!events) return fail("INTERNAL", "앱 기록을 읽지 못했어요");
  const names = new Map(booths.map((b) => [b.id, b.name]));
  return new Response(eventsCsv(events, names), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${fair.slug}-app-events.csv`)}`,
      "Cache-Control": "no-store",
    },
  });
}
