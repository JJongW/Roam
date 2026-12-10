// 관람 안내 저장과 기록 한 곳(0102, 2026-12-10). 관리자 화면(PUT /api/admin/exhibitions/[id]/visitor-info)과
// 데이터 파일 스크립트(npm run visitor-info -- --apply)가 같이 부른다. 바뀌면 change_log(entity exhibition)에 한 줄.
import type { Repository } from "@/lib/repositories/types";
import {
  normalizeVisitorInfo,
  sameVisitorInfo,
  VISITOR_INFO_PENDING,
  VisitorInfoNotReadyError,
  type ExhibitionVisitorInfo,
} from "@/lib/exhibition/visitor-info";

export type SaveVisitorInfoResult =
  | { ok: true; changed: boolean; visitorInfo: ExhibitionVisitorInfo | null }
  | { ok: false; status: 404 | 503; reason: string };

export async function saveVisitorInfo(
  repo: Pick<Repository, "setExhibitionVisitorInfo" | "recordChange">,
  input: { id: string; info: ExhibitionVisitorInfo | null; actor: string | null; source: string; reason?: string },
): Promise<SaveVisitorInfoResult> {
  const info = input.info ? normalizeVisitorInfo(input.info) : null;
  let r: Awaited<ReturnType<Repository["setExhibitionVisitorInfo"]>>;
  try {
    r = await repo.setExhibitionVisitorInfo(input.id, info);
  } catch (e) {
    if (e instanceof VisitorInfoNotReadyError || (e instanceof Error && e.name === "VisitorInfoNotReadyError"))
      return { ok: false, status: 503, reason: `${VISITOR_INFO_PENDING}이라 아직 관람 안내를 저장할 수 없어요` };
    throw e;
  }
  if (!r) return { ok: false, status: 404, reason: "행사를 찾을 수 없어요" };
  const changed = !sameVisitorInfo(r.before, r.after) || r.before?.checkedAt !== r.after?.checkedAt;
  if (changed) {
    await repo.recordChange({
      entity: "exhibition",
      entityId: input.id,
      scopeId: input.id,
      source: input.source,
      actor: input.actor,
      fieldDiffs: { visitorInfo: { before: r.before, after: r.after } },
      reason: input.reason ?? "관람 안내 고침",
    });
  }
  return { ok: true, changed, visitorInfo: r.after };
}
