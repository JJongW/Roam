// VOC 빈칸 채우기 한 회차(맥 worker/voc.ts가 부른다). 저장소와 claude는 인자로 받는다.
//
// 인스타 댓글: AI가 아직 안 읽은 댓글을 VOC_BATCH개씩 묻고, 질문이나 불편이면 원문 그대로 VOC로 옮긴다(source instagram,
// added_by "ai"). 사람이 먼저 VOC로 올린 댓글은 결과만 남기고 다시 옮기지 않는다. 답에 빠진 댓글은 다음 회차에 다시 묻는다.
// apply가 아니면(드라이런) 묻기만 하고 아무것도 쓰지 않는다.
import type { Repository } from "@/lib/repositories/types";
import { COMMENT_KIND_LABEL, VOC_BATCH, commentPrompt, parseCommentAnswer, type CommentKind } from "./ai";

export type Ask = (prompt: string) => Promise<string>;
export type Log = (msg: string, extra?: Record<string, unknown>) => void;

export interface VocRunDeps {
  repo: Pick<Repository, "listIgComments" | "addVocItem" | "linkIgCommentToVoc" | "setIgCommentVerdict">;
  ask: Ask;
  apply: boolean;
  log: Log;
  /** 한 회차에 읽는 댓글 수 상한. */
  limit?: number;
}

export interface StepReport {
  /** 표가 없어(마이그레이션 적용 전) 건너뜀. */
  notReady: boolean;
  checked: number;
  toVoc: number;
  /** claude가 실패했거나 답을 못 읽은 묶음 수. */
  failedBatches: number;
}

export const COMMENTS_PER_RUN = 100;

const chunks = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);

export async function classifyComments(deps: VocRunDeps): Promise<StepReport> {
  const report: StepReport = { notReady: false, checked: 0, toVoc: 0, failedBatches: 0 };
  const rows = await deps.repo.listIgComments({ filter: "unchecked", limit: deps.limit ?? COMMENTS_PER_RUN });
  if (rows === "not-ready") {
    deps.log("인스타 댓글 표가 없어요(0096 적용 전). 건너뛰어요");
    return { ...report, notReady: true };
  }
  for (const batch of chunks(rows, VOC_BATCH)) {
    const asked = batch.map((_, i) => i + 1);
    let kinds: Map<number, CommentKind>;
    try {
      kinds = parseCommentAnswer(await deps.ask(commentPrompt(batch.map((c, i) => ({ n: i + 1, text: c.text })))), asked);
    } catch (e) {
      report.failedBatches++;
      deps.log("댓글 묶음을 고르지 못했어요(다음 회차에 다시)", { size: batch.length, error: firstLine(e) });
      continue;
    }
    for (const [i, c] of batch.entries()) {
      const kind = kinds.get(i + 1);
      if (!kind) continue;
      report.checked++;
      const voc = kind !== "none";
      if (voc) report.toVoc++;
      // 로그에는 댓글 id와 결과만(본문과 계정은 쓰지 않는다).
      deps.log(deps.apply ? "댓글 고름" : "댓글 고름(드라이런, 저장 안 함)", { commentId: c.commentId, kind });
      if (!deps.apply) continue;
      if (voc && !c.vocFeedbackId) {
        const added = await deps.repo.addVocItem({
          source: "instagram",
          text: c.text,
          sourceRef: c.commentId,
          addedBy: "ai",
          author: c.fromUsername ? `@${c.fromUsername}` : null,
        });
        if (added === "not-ready") {
          deps.log("VOC 출처 칸이 없어요(0096 적용 전). 건너뛰어요");
          return { ...report, notReady: true };
        }
        await deps.repo.linkIgCommentToVoc(c.commentId, added.feedback.id, "ai");
      }
      await deps.repo.setIgCommentVerdict(c.commentId, { verdict: voc ? "voc" : "skip", reason: COMMENT_KIND_LABEL[kind] });
    }
  }
  return report;
}
