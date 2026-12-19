import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { linkDecisionBatchSchema } from "@/lib/schemas";
import { brandLinkRows } from "@/lib/admin/queues";
import { mergeChains } from "@/lib/brands/links";
import { expiresFairMapBooths } from "@/lib/exhibition/map-booths";

/**
 * 연결 확인 목록 일괄 처리. 연결(approved) = 그 출전의 브랜드를 대상 브랜드에 합친다.
 * 연결 안 함(rejected) = 짝을 기억해 다음 백필이 다시 묻지 않는다.
 *
 * 순서대로 하나씩 한다 — 합치기는 다른 후보의 대상을 지울 수 있어서(앞의 승인이 뒤
 * 후보를 superseded로 만든다) 병렬로 돌리면 이미 사라진 브랜드에 합치려 든다.
 * 한 줄이 실패해도 나머지는 계속하고, 줄마다 결과를 돌려준다.
 *
 * 같이 이으면 브랜드 셋 이상이 합쳐지는 짝을 한 번에 이으려 하면 하나도 하지 않는다(mergeChains, 화면과 같은 기준).
 */
// 쓰기에 성공하면 방문객 지도 부스 캐시를 바로 지운다(lib/exhibition/map-booths.ts).
export const POST = expiresFairMapBooths(handlePOST);
async function handlePOST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("destructive");
    if (denied) return denied;
    const parsed = await parseBody(req, linkDecisionBatchSchema);
    if (!parsed.ok) return parsed.res;
    const { ids, decision } = parsed.data;
    const repo = await getRepository();
    if (decision === "approved") {
      const picked = new Set(ids);
      const chains = mergeChains((await brandLinkRows(repo)).filter((r) => picked.has(r.id)));
      if (chains.length)
        return fail("VALIDATION", "같이 이으면 브랜드 셋 이상이 하나로 합쳐지는 짝이 섞여 있어요. 하나씩 따로 이어 주세요");
    }
    const actor = await getAdminActor();
    const results: { id: string; status: string | null; error?: string }[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        const c = await repo.decideExhibitorLinkCandidate(id, decision, actor);
        results.push({ id, status: c?.status ?? null, ...(c ? {} : { error: "후보를 찾을 수 없어요" }) });
      } catch (e) {
        results.push({ id, status: null, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const done = results.filter((r) => r.status === decision).length;
    return ok({ results, done, skipped: results.length - done });
  });
}
