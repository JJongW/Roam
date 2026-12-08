// VOC로 안 간 인스타 댓글과 메일 후보를 90일 뒤 지운다(PRD 인터뷰 16, 2026-12-08 Ted: "지우지 않음: 개인 글을 계속 쌓음").
// 규칙은 여기 한 곳이다. Vercel Cron /api/cron/voc-cleanup이 매일 부른다.
// VOC로 올라간 줄(voc_feedback_id 있음)은 지우지 않는다. VOC 줄은 앱 밖 출처를 VOC에서 뺀 지 90일 지난 것만 지운다(되살리기는 90일 안에만).
// 메일 후보(0098 voc_mail)는 현황판 연락처에 없던 메일이다. 방문객 메일이 아니었거나 아직 안 가른 것도 같은 90일을 따른다.
import type { Repository } from "@/lib/repositories/types";

export const VOC_RETENTION_DAYS = 90;
/** 한 번에 지우는 상한(종류마다). 남으면 다음 날 이어서 지운다. */
export const VOC_CLEANUP_LIMIT = 1000;

export function vocCleanupCutoff(now: Date): string {
  return new Date(now.getTime() - VOC_RETENTION_DAYS * 86_400_000).toISOString();
}

export interface CleanupCount {
  matched: number;
  deleted: number;
}

export interface VocCleanupReport {
  cutoff: string;
  /** null이면 표가 없어(마이그레이션 적용 전) 건너뜀. */
  comments: CleanupCount | null;
  mail: CleanupCount | null;
  /** VOC에서 뺀 지 90일 지난 앱 밖 출처 줄. */
  removed: CleanupCount | null;
}

export async function runVocCleanup(
  repo: Pick<Repository, "deleteStaleIgComments" | "deleteStaleVocMail" | "deleteStaleRemovedVoc">,
  opts: { now: Date; apply: boolean; limit?: number },
): Promise<VocCleanupReport> {
  const cutoff = vocCleanupCutoff(opts.now);
  const o = { limit: opts.limit ?? VOC_CLEANUP_LIMIT, apply: opts.apply };
  // 뺀 VOC 줄을 먼저 지운다. 잇기가 풀린(on delete set null) 댓글과 메일이 같은 회차에 지워질 수 있다.
  const r = await repo.deleteStaleRemovedVoc(cutoff, o);
  const c = await repo.deleteStaleIgComments(cutoff, o);
  const m = await repo.deleteStaleVocMail(cutoff, o);
  const n = <T,>(x: T | "not-ready") => (x === "not-ready" ? null : x);
  return { cutoff, comments: n(c), mail: n(m), removed: n(r) };
}

export function vocCleanupSummary(r: VocCleanupReport): string {
  const part = (name: string, x: CleanupCount | null, table: string) =>
    x ? `VOC로 안 간 ${name} ${x.matched}개 중 ${x.deleted}개 지움` : `${name} 표가 없어요(${table} 적용 전)`;
  const removed = r.removed ? `VOC에서 뺀 줄 ${r.removed.matched}개 중 ${r.removed.deleted}개 지움` : "뺀 줄 칸이 없어요(0098 적용 전)";
  return `${part("댓글", r.comments, "0097")}, ${part("메일", r.mail, "0098")}, ${removed}(${r.cutoff.slice(0, 10)} 전 것)`;
}
