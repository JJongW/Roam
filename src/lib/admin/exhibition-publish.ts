// 행사를 서비스에 올리고 내리기(0101, 2026-12-09 Ted: "적어도 admin에만 떠있고 내가 올릴지 말지를 결정하게끔").
// 저장과 기록 한 곳. 누를 수 있는지(승인자)는 라우트가 먼저 본다. 바뀌면 change_log(entity exhibition)에 한 줄 남긴다.
import type { Repository } from "@/lib/repositories/types";
import type { ExhibitionPublishState } from "@/lib/types";
import { PUBLISH_ACTION, PublishGateNotReadyError, PUBLISH_GATE_PENDING } from "@/lib/exhibition/publish";

export type PublishResult =
  | { ok: true; changed: boolean; state: ExhibitionPublishState }
  | { ok: false; status: 404 | 503; reason: string };

export async function setExhibitionPublished(
  repo: Pick<Repository, "setExhibitionPublished" | "recordChange">,
  input: { id: string; published: boolean; actor: string },
): Promise<PublishResult> {
  let r: Awaited<ReturnType<Repository["setExhibitionPublished"]>>;
  try {
    r = await repo.setExhibitionPublished(input.id, input.published, input.actor);
  } catch (e) {
    if (e instanceof PublishGateNotReadyError || (e instanceof Error && e.name === "PublishGateNotReadyError"))
      return { ok: false, status: 503, reason: `${PUBLISH_GATE_PENDING}이라 아직 올리고 내릴 수 없어요` };
    throw e;
  }
  if (!r) return { ok: false, status: 404, reason: "행사를 찾을 수 없어요" };
  const changed = r.before.publishedAt !== r.after.publishedAt;
  if (changed) {
    await repo.recordChange({
      entity: "exhibition",
      entityId: input.id,
      scopeId: input.id,
      source: "admin",
      actor: input.actor,
      fieldDiffs: {
        publishedAt: { before: r.before.publishedAt, after: r.after.publishedAt },
        publishedBy: { before: r.before.publishedBy, after: r.after.publishedBy },
      },
      reason: input.published ? PUBLISH_ACTION : "서비스에서 내리기",
    });
  }
  return { ok: true, changed, state: r.after };
}
