import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { participationMoveSchema } from "@/lib/schemas";
import { describeMove, planParticipationMove } from "@/lib/exhibitor/move";
import { flatName } from "@/lib/exhibitor/identity";
import { expiresFairMapBooths } from "@/lib/exhibition/map-booths";

/**
 * 참가 옮기기 — 잘못 붙은 참가(또는 그 부스 일부)를 다른 브랜드로 옮긴다(lib/exhibitor/move.ts).
 * 연결 확인의 "잇기"는 두 브랜드를 통째로 합치기만 해서, 엉뚱한 브랜드에 붙은 참가를 떼어 낼 길이 없었다(2026-12-16).
 *
 * GET  ?participantId=&q=  이 참가(브랜드, 행사, 부스)와 이름으로 찾은 브랜드 목록. 읽기만.
 * POST { participantId, target, boothIds?, apply }  계획과 확인 문장. apply가 true일 때만 쓴다.
 * 쓰기는 서버가 방금 읽은 그래프로 계획을 다시 세워서 한다 — 화면이 본 미리보기와 그사이 바뀌었으면 저장소가 막는다.
 */
export async function GET(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const url = new URL(req.url);
    const participantId = url.searchParams.get("participantId")?.trim();
    if (!participantId) return fail("VALIDATION", "참가를 골라 주세요");
    const q = flatName(url.searchParams.get("q") ?? "");
    const repo = await getRepository();
    const graph = await repo.loadExhibitorGraph();
    const p = graph.participants.find((x) => x.id === participantId);
    if (!p) return fail("NOT_FOUND", "참가를 찾을 수 없어요");
    const boothIds = new Set(graph.assignments.filter((a) => a.participantId === p.id).map((a) => a.boothId));
    const booths = boothIds.size
      ? (await repo.listBoothsByExhibitionId(p.exhibitionId))
          .filter((b) => boothIds.has(b.id))
          .map((b) => ({ id: b.id, code: b.code ?? null, name: b.name, instagramUrl: b.instagramUrl ?? null, websiteUrl: b.websiteUrl ?? null }))
      : [];
    const brands =
      q.length >= 1
        ? graph.exhibitors
            .filter((e) => e.id !== p.exhibitorId && [e.canonicalName, ...(e.aliases ?? [])].some((n) => flatName(n).includes(q)))
            .slice(0, 15)
            .map((e) => {
              const same = graph.participants.find((x) => x.exhibitorId === e.id && x.exhibitionId === p.exhibitionId);
              return {
                exhibitorId: e.id,
                name: e.canonicalName,
                instagramUrl: e.instagramUrl ?? null,
                appearances: graph.participants.filter((x) => x.exhibitorId === e.id).length,
                sameFair: same
                  ? { participantId: same.id, displayName: same.displayName, booths: graph.assignments.filter((a) => a.participantId === same.id).length }
                  : null,
              };
            })
        : [];
    const from = graph.exhibitors.find((e) => e.id === p.exhibitorId);
    return ok({
      participant: { id: p.id, displayName: p.displayName, exhibitionId: p.exhibitionId },
      from: { exhibitorId: p.exhibitorId, name: from?.canonicalName ?? p.exhibitorId },
      booths,
      brands,
    });
  });
}

// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const POST = expiresFairMapBooths(handlePOST);
async function handlePOST(req: Request) {
  return withErrorBoundary(req, async () => {
    const parsed = await parseBody(req, participationMoveSchema);
    if (!parsed.ok) return parsed.res;
    const { participantId, target, boothIds, apply } = parsed.data;
    // 미리보기는 읽기, 옮기기는 브랜드 합치기(연결 확인 잇기)와 같은 권한.
    const denied = await requireAdmin("read");
    if (denied) return denied;
    if (apply) {
      const blocked = await requireAdmin("destructive");
      if (blocked) return blocked;
    }
    const repo = await getRepository();
    const graph = await repo.loadExhibitorGraph();
    const p = graph.participants.find((x) => x.id === participantId);
    if (!p) return fail("NOT_FOUND", "참가를 찾을 수 없어요");
    const booths = new Map((await repo.listBoothsByExhibitionId(p.exhibitionId)).map((b) => [b.id, b]));
    const label = (id: string) => {
      const b = booths.get(id);
      return b ? [b.code, b.name].filter(Boolean).join(" ") : id;
    };
    const res = planParticipationMove({ graph, participantId, target, boothIds, boothName: (id) => booths.get(id)?.name });
    if (!res.ok) return fail("VALIDATION", res.message);
    const lines = describeMove(res.plan, label);
    if (!apply) return ok({ plan: res.plan, lines, applied: null });
    const applied = await repo.moveParticipation(res.plan, { source: "admin", actor: await getAdminActor() });
    return ok({ plan: res.plan, lines, applied });
  });
}
