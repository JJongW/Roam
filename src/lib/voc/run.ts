// VOC 빈칸 채우기 한 회차(맥 worker/voc.ts가 부른다). 저장소와 claude는 인자로 받는다.
//
// 인스타 댓글: AI가 아직 안 읽은 댓글을 VOC_BATCH개씩 묻고, 질문이나 불편이면 원문 그대로 VOC로 옮긴다(source instagram,
// added_by "ai"). 사람이 먼저 VOC로 올린 댓글은 결과만 남기고 다시 옮기지 않는다. 답에 빠진 댓글은 다음 회차에 다시 묻는다.
// apply가 아니면(드라이런) 묻기만 하고 아무것도 쓰지 않는다.
import type { Repository } from "@/lib/repositories/types";
import type { PenguinInbound } from "@/lib/penguin/store";
import {
  COMMENT_KIND_LABEL,
  VOC_BATCH,
  brandReplyPrompt,
  commentPrompt,
  findQuote,
  mailPrompt,
  parseBrandReplyAnswer,
  parseCommentAnswer,
  parseMailAnswer,
  parseTopicAnswer,
  topicPrompt,
  type CommentKind,
  type MailKind,
} from "./ai";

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
    deps.log("인스타 댓글 표가 없어요(0097 적용 전). 건너뛰어요");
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
          deps.log("VOC 출처 칸이 없어요(0097 적용 전). 건너뛰어요");
          return { ...report, notReady: true };
        }
        await deps.repo.linkIgCommentToVoc(c.commentId, added.feedback.id, "ai");
      }
      await deps.repo.setIgCommentVerdict(c.commentId, { verdict: voc ? "voc" : "skip", reason: COMMENT_KIND_LABEL[kind] });
    }
  }
  return report;
}

// ---------------------------------------------------------------------------
// 브랜드 답장(0098, PRD 인터뷰 9와 16): 우편펭귄 받은 글에서 서비스 칭찬이나 불편 문장만 원문 그대로 VOC로(source brand_reply).
// 허락과 사진 얘기는 옮기지 않는다. 모델이 골라 온 문장은 원문에서 찾은 것만 받는다(findQuote).
// ---------------------------------------------------------------------------

export interface InboundSource {
  listInboundForVoc(limit: number, sinceIso: string): Promise<PenguinInbound[] | "not-ready">;
  markInboundVoc(id: string, verdict: "service" | "other"): Promise<void>;
}

export interface ReplyRunDeps extends Omit<VocRunDeps, "repo"> {
  repo: Pick<Repository, "addVocItem">;
  inbound: InboundSource;
  /** 출전 id → 브랜드 이름(현황판). 모르면 null이고 보낸 곳을 쓴다. */
  brandName: (participantId: string) => string | null;
  /** 행사 id → slug. 모르면 null("행사 없음"). */
  fairSlug: (exhibitionId: string) => string | null;
  /** 시험용. 없으면 지금. */
  now?: Date;
}

export const REPLIES_PER_RUN = 40;
/** 이보다 오래된 답장은 VOC로 읽지 않는다(0098 적용 뒤 지난 답장이 한꺼번에 들어오지 않게). */
export const REPLY_LOOKBACK_DAYS = 30;
/** 답장은 길어 한 번에 적게 묻는다. */
export const REPLY_BATCH = 8;

export async function copyBrandReplies(deps: ReplyRunDeps): Promise<StepReport> {
  const report: StepReport = { notReady: false, checked: 0, toVoc: 0, failedBatches: 0 };
  const since = new Date((deps.now ?? new Date()).getTime() - REPLY_LOOKBACK_DAYS * 86_400_000).toISOString();
  const rows = await deps.inbound.listInboundForVoc(deps.limit ?? REPLIES_PER_RUN, since);
  if (rows === "not-ready") {
    deps.log("받은 글 VOC 칸이 없어요(0098 적용 전). 건너뛰어요");
    return { ...report, notReady: true };
  }
  for (const batch of chunks(rows, REPLY_BATCH)) {
    const asked = batch.map((_, i) => i + 1);
    let quotes: Map<number, string[]>;
    try {
      quotes = parseBrandReplyAnswer(await deps.ask(brandReplyPrompt(batch.map((r, i) => ({ n: i + 1, body: r.body })))), asked);
    } catch (e) {
      report.failedBatches++;
      deps.log("답장 묶음을 읽지 못했어요(다음 회차에 다시)", { size: batch.length, error: firstLine(e) });
      continue;
    }
    for (const [i, r] of batch.entries()) {
      const qs = quotes.get(i + 1);
      if (!qs) continue;
      report.checked++;
      const found = [...new Set(qs.map((q) => findQuote(r.body, q)).filter((q): q is string => !!q))];
      const service = found.length > 0;
      if (service) report.toVoc++;
      deps.log(deps.apply ? "답장 읽음" : "답장 읽음(드라이런, 저장 안 함)", { inboundId: r.id, quotes: found.length, dropped: qs.length - found.length });
      if (!deps.apply) continue;
      if (service) {
        const added = await deps.repo.addVocItem({
          source: "brand_reply",
          text: found.join("\n\n"),
          sourceRef: r.id,
          addedBy: "ai",
          author: deps.brandName(r.participantId) ?? r.sender,
          exhibitionSlug: deps.fairSlug(r.exhibitionId),
        });
        if (added === "not-ready") {
          deps.log("VOC 출처 칸이 없어요(0098 적용 전). 건너뛰어요");
          return { ...report, notReady: true };
        }
      }
      await deps.inbound.markInboundVoc(r.id, service ? "service" : "other");
    }
  }
  return report;
}

// ---------------------------------------------------------------------------
// 방문객 메일(0098, PRD 인터뷰 16): 현황판 연락처에 없는 메일을 AI가 가르고, 방문객 메일만 원문 그대로 VOC로(source mail).
// ---------------------------------------------------------------------------

export interface MailRunDeps extends Omit<VocRunDeps, "repo"> {
  repo: Pick<Repository, "listUncheckedVocMail" | "setVocMailVerdict" | "linkVocMailToVoc" | "addVocItem">;
}

export const MAILS_PER_RUN = 40;
export const MAIL_BATCH = 8;
/** VOC 원문 상한(0097 voc_feedback text check). 넘으면 앞부분만 옮기고 끝에 표시한다. */
export const VOC_TEXT_MAX = 10_000;

export function mailVocText(subject: string | null, body: string): string {
  const full = subject?.trim() ? `${subject.trim()}\n\n${body}` : body;
  const chars = [...full];
  return chars.length > VOC_TEXT_MAX ? chars.slice(0, VOC_TEXT_MAX - 20).join("") + "\n(뒷부분은 메일에 있어요)" : full;
}

export async function sortVisitorMail(deps: MailRunDeps): Promise<StepReport> {
  const report: StepReport = { notReady: false, checked: 0, toVoc: 0, failedBatches: 0 };
  const rows = await deps.repo.listUncheckedVocMail(deps.limit ?? MAILS_PER_RUN);
  if (rows === "not-ready") {
    deps.log("메일 후보 표가 없어요(0098 적용 전). 건너뛰어요");
    return { ...report, notReady: true };
  }
  for (const batch of chunks(rows, MAIL_BATCH)) {
    const asked = batch.map((_, i) => i + 1);
    let kinds: Map<number, MailKind>;
    try {
      kinds = parseMailAnswer(
        await deps.ask(
          mailPrompt(batch.map((m, i) => ({ n: i + 1, senderDomain: m.sender.split("@")[1] ?? "", subject: m.subject, body: m.body }))),
        ),
        asked,
      );
    } catch (e) {
      report.failedBatches++;
      deps.log("메일 묶음을 가르지 못했어요(다음 회차에 다시)", { size: batch.length, error: firstLine(e) });
      continue;
    }
    for (const [i, m] of batch.entries()) {
      const kind = kinds.get(i + 1);
      if (!kind) continue;
      report.checked++;
      if (kind === "visitor") report.toVoc++;
      deps.log(deps.apply ? "메일 가름" : "메일 가름(드라이런, 저장 안 함)", { mailId: m.id, kind });
      if (!deps.apply) continue;
      if (kind === "visitor" && !m.vocFeedbackId) {
        const added = await deps.repo.addVocItem({
          source: "mail",
          text: mailVocText(m.subject, m.body),
          sourceRef: m.id,
          addedBy: "ai",
          author: m.sender,
        });
        if (added === "not-ready") {
          deps.log("VOC 출처 칸이 없어요(0098 적용 전). 건너뛰어요");
          return { ...report, notReady: true };
        }
        await deps.repo.linkVocMailToVoc(m.id, added.feedback.id);
      }
      await deps.repo.setVocMailVerdict(m.id, kind);
    }
  }
  return report;
}

// ---------------------------------------------------------------------------
// AI 주제 붙이기(PRD 인터뷰 9). 주제가 빈 VOC 줄에만 넣는다. 주제를 못 다듬으면(전시, 길이) 읽음 표시만 하고 비워 둔다.
// ---------------------------------------------------------------------------

export interface TopicRunDeps extends Omit<VocRunDeps, "repo"> {
  repo: Pick<Repository, "listVocForTopic" | "setVocTopic" | "listVocFeedback">;
}

export const TOPICS_PER_RUN = 100;
/** 프롬프트에 넣는 이미 쓰는 주제 수(많이 쓴 것부터). */
export const KNOWN_TOPICS = 40;

export async function labelTopics(deps: TopicRunDeps): Promise<StepReport> {
  const report: StepReport = { notReady: false, checked: 0, toVoc: 0, failedBatches: 0 };
  const rows = await deps.repo.listVocForTopic(deps.limit ?? TOPICS_PER_RUN);
  if (rows === "not-ready") {
    deps.log("주제 칸이 없어요(0098 적용 전). 건너뛰어요");
    return { ...report, notReady: true };
  }
  if (rows.length === 0) return report;
  const recent = await deps.repo.listVocFeedback({ limit: 500 });
  const counts = new Map<string, number>();
  for (const f of recent === "not-ready" ? [] : recent) if (f.tags[0]) counts.set(f.tags[0], (counts.get(f.tags[0]) ?? 0) + 1);
  const known = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, KNOWN_TOPICS).map(([t]) => t);
  for (const batch of chunks(rows, VOC_BATCH)) {
    const asked = batch.map((_, i) => i + 1);
    let topics: Map<number, string | null>;
    try {
      topics = parseTopicAnswer(await deps.ask(topicPrompt(batch.map((f, i) => ({ n: i + 1, source: f.source, text: f.text })), known)), asked);
    } catch (e) {
      report.failedBatches++;
      deps.log("주제 묶음을 붙이지 못했어요(다음 회차에 다시)", { size: batch.length, error: firstLine(e) });
      continue;
    }
    for (const [i, f] of batch.entries()) {
      if (!topics.has(i + 1)) continue;
      const topic = topics.get(i + 1) ?? null;
      report.checked++;
      // 주제를 붙인 수를 toVoc 칸에 센다(요약 줄에서 "붙임"으로 읽는다).
      if (topic && f.tags.length === 0) report.toVoc++;
      deps.log(deps.apply ? "주제 붙임" : "주제 붙임(드라이런, 저장 안 함)", { vocId: f.id, topic });
      if (!deps.apply) continue;
      await deps.repo.setVocTopic(f.id, f.tags.length === 0 ? topic : null);
      if (topic && !known.includes(topic)) known.push(topic);
    }
  }
  return report;
}
