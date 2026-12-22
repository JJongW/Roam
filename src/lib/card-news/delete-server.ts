// 카드뉴스 편 지우기의 실행(2026-12-22). 지우기 API와 npm run card-news --delete가 같이 쓴다. 판정은 delete.ts.
import type { Repository } from "@/lib/repositories/types";
import type { CardNewsEpisode } from "@/lib/types";
import type { CardNewsApprovalStore } from "./approval-store";
import type { CardNewsCheckStore } from "./check-log-store";
import { CARD_NEWS_EPISODE_ENTITY, DELETED_FIELD } from "./admin-edits";
import { deleteBlock, deletedSnapshot, type DeleteImpact } from "./delete";

export interface DeleteStores {
  approvals: CardNewsApprovalStore;
  checks: CardNewsCheckStore;
}

/** 같이 지워질 것을 센다(읽기만). 검사(0092), 미리보기와 승인(0086) 표를 못 읽으면 그 칸은 null(모름)이다. */
export async function loadDeleteImpact(ep: CardNewsEpisode, s: DeleteStores): Promise<{ impact: DeleteImpact; previewPaths: string[] }> {
  const safe = async <T>(f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const [checks, approvals, previews] = await Promise.all([
    safe(async () => (await s.checks.list([ep.id])).length),
    safe(() => s.approvals.countApprovals(ep.id)),
    safe(() => s.approvals.listPreviews([ep.id])),
  ]);
  const preview = previews?.[0];
  return {
    impact: { brands: ep.brands.length, checks, approvals, previewSlides: previews === null ? null : (preview?.slideUrls.length ?? 0) },
    previewPaths: preview?.slideUrls ?? [],
  };
}

export type DeleteResult =
  | { ok: true; impact: DeleteImpact; filesRemoved: number; fileWarning: string | null }
  | { ok: false; reason: string };

/**
 * 편을 지운다. 올라간 편은 거절한다(한 번 더 확인은 부르는 쪽이 이미 받았다고 본다).
 * 순서: 감사 줄(change_log) → 편 줄(FK cascade로 브랜드, 검사, 미리보기, 승인 줄까지) → 비공개 저장소 미리보기 파일.
 * 파일은 편 줄이 지워진 뒤에 지운다. 파일 지우기가 실패해도 편은 이미 없으니 경고로 돌려주고, 남은 파일은
 * storage-cleanup이 편을 모르는 사진으로 30일 뒤 치운다.
 */
export async function deleteCardNewsEpisode(
  repo: Repository,
  ep: CardNewsEpisode,
  s: DeleteStores,
  who: { actor: string | null; source: "admin" | "cli" },
): Promise<DeleteResult> {
  const block = deleteBlock(ep);
  if (block) return { ok: false, reason: block };
  const { impact, previewPaths } = await loadDeleteImpact(ep, s);
  await repo.recordChange({
    entity: CARD_NEWS_EPISODE_ENTITY,
    entityId: ep.id,
    scopeId: ep.exhibitionId,
    source: who.source,
    actor: who.actor,
    fieldDiffs: { [DELETED_FIELD]: { before: deletedSnapshot(ep, impact), after: null } },
    reason: "카드뉴스 편 지우기",
  });
  const gone = await repo.deleteCardNewsEpisode(ep.id);
  if (!gone) return { ok: false, reason: "편이 이미 없어요" };
  let filesRemoved = 0;
  let fileWarning: string | null = null;
  if (previewPaths.length) {
    try {
      filesRemoved = await s.approvals.removePreviewFiles(previewPaths);
    } catch (e) {
      fileWarning = `미리보기 파일을 지우지 못했어요(storage-cleanup이 30일 뒤 치워요): ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { ok: true, impact, filesRemoved, fileWarning };
}
