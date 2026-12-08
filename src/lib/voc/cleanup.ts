// VOC로 안 간 인스타 댓글을 90일 뒤 지운다(PRD 인터뷰 16, 2026-12-08 Ted: "지우지 않음: 개인 글을 계속 쌓음").
// 규칙은 여기 한 곳이다. Vercel Cron /api/cron/voc-cleanup이 매일 부른다.
// VOC로 올라간 댓글(voc_feedback_id 있음)은 지우지 않는다. VOC 줄은 이 규칙이 건드리지 않는다.
import type { Repository } from "@/lib/repositories/types";

export const VOC_RETENTION_DAYS = 90;
/** 한 번에 지우는 상한. 남으면 다음 날 이어서 지운다. */
export const VOC_CLEANUP_LIMIT = 1000;

export function vocCleanupCutoff(now: Date): string {
  return new Date(now.getTime() - VOC_RETENTION_DAYS * 86_400_000).toISOString();
}

export interface VocCleanupReport {
  notReady: boolean;
  cutoff: string;
  matched: number;
  deleted: number;
}

export async function runVocCleanup(
  repo: Pick<Repository, "deleteStaleIgComments">,
  opts: { now: Date; apply: boolean; limit?: number },
): Promise<VocCleanupReport> {
  const cutoff = vocCleanupCutoff(opts.now);
  const r = await repo.deleteStaleIgComments(cutoff, { limit: opts.limit ?? VOC_CLEANUP_LIMIT, apply: opts.apply });
  if (r === "not-ready") return { notReady: true, cutoff, matched: 0, deleted: 0 };
  return { notReady: false, cutoff, ...r };
}

export function vocCleanupSummary(r: VocCleanupReport): string {
  if (r.notReady) return "인스타 댓글 표가 없어요(0097 적용 전)";
  return `VOC로 안 간 댓글 ${r.matched}개 중 ${r.deleted}개 지움(${r.cutoff.slice(0, 10)} 전에 받은 것)`;
}
