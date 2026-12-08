// 결정으로 넘어온 것(0096, 2026-12-08 PRD 인터뷰 12, 17). 순수: 모양, 입력 검사, 출처 링크, 나누기.
// 넘기기는 사람이 한다(VOC 의견, 지표 경고의 "결정으로 넘기기"). 닫기는 승인자만(Ted가 답을 적으면 정함, 안 함도 닫힘).
// 정한 것을 docs/decisions 문서로 옮기는 건 헤더가 손으로 하고, 여기엔 "문서로 옮김" 표시만 남긴다.
import { z } from "zod";

export type DecisionSourceKind = "voc" | "metric_alert" | "other";
export type DecisionStatus = "open" | "decided" | "dropped";

export interface DecisionItem {
  id: string;
  title: string;
  body: string | null;
  sourceKind: DecisionSourceKind;
  sourceRef: string | null;
  sourceHref: string | null;
  movedBy: string | null;
  createdAt: string;
  status: DecisionStatus;
  answer: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  documentedAt: string | null;
  documentedBy: string | null;
  docPath: string | null;
}

export const SOURCE_LABEL: Record<DecisionSourceKind, string> = { voc: "VOC", metric_alert: "지표 경고", other: "기타" };
export const STATUS_LABEL: Record<DecisionStatus, string> = { open: "열림", decided: "정함", dropped: "안 함" };

export const TITLE_MAX = 200;
export const BODY_MAX = 4000;
export const ANSWER_MAX = 4000;

const METRIC_REF = /^[^:\s]{1,120}:[a-z-]{1,40}:\d{4}-\d{2}-\d{2}$/;

/** 결정으로 넘기기 입력. 링크는 받지 않고 서버가 출처로 만든다(아무 주소나 화면에 걸리지 않게). */
export const moveToDecisionSchema = z
  .object({
    sourceKind: z.enum(["voc", "metric_alert", "other"]),
    sourceRef: z.string().trim().min(1).max(200).optional(),
    title: z.string().trim().min(1).max(TITLE_MAX),
    body: z.string().trim().max(BODY_MAX).optional(),
  })
  .refine((x) => x.sourceKind === "other" || !!x.sourceRef, { message: "VOC와 지표 경고는 출처 열쇠가 있어야 해요", path: ["sourceRef"] })
  .refine((x) => x.sourceKind !== "voc" || /^[0-9a-f-]{36}$/i.test(x.sourceRef ?? ""), { message: "VOC 출처는 의견 id예요", path: ["sourceRef"] })
  .refine((x) => x.sourceKind !== "metric_alert" || METRIC_REF.test(x.sourceRef ?? ""), {
    message: "지표 경고 출처는 <행사 id>:<종류>:<날짜>예요",
    path: ["sourceRef"],
  });
export type MoveToDecisionInput = z.infer<typeof moveToDecisionSchema>;

/** 닫기(승인자). 정함은 답 글이 꼭 있고, 안 함은 글이 없어도 된다. */
export const answerDecisionSchema = z
  .object({
    result: z.enum(["decided", "dropped"]),
    answer: z.string().trim().max(ANSWER_MAX).optional(),
  })
  .refine((x) => x.result === "dropped" || !!x.answer, { message: "정함은 답을 적어야 해요", path: ["answer"] });
export type AnswerDecisionInput = z.infer<typeof answerDecisionSchema>;

/** 헤더의 "문서로 옮김" 표시. 지울 수도 있다(잘못 눌렀을 때). */
export const documentedSchema = z.object({
  documented: z.boolean(),
  docPath: z.string().trim().max(300).optional(),
});

/** 지표 경고의 출처 열쇠. 같은 경고(행사, 종류, KST 날)를 하루 한 번 보는 지표부엉이 기준과 같다. */
export const metricAlertRef = (w: { fairId: string; kind: string }, day: string) => `${w.fairId}:${w.kind}:${day}`;

/** 출처 → 관리자 안 링크. 서버가 이것만 쓴다. */
export function sourceHref(kind: DecisionSourceKind, ref: string | null | undefined): string | null {
  if (!ref) return null;
  if (kind === "voc") return `/admin/voc?id=${encodeURIComponent(ref)}`;
  if (kind === "metric_alert") {
    const fairId = ref.split(":")[0];
    return `/admin/metrics?fair=${encodeURIComponent(fairId)}`;
  }
  return null;
}

/** 열린 것(최근 먼저)과 닫힌 것(닫은 때 최근 먼저). */
export function splitDecisions(items: DecisionItem[]): { open: DecisionItem[]; closed: DecisionItem[] } {
  const open = items.filter((d) => d.status === "open").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const closed = items
    .filter((d) => d.status !== "open")
    .sort((a, b) => (b.answeredAt ?? b.createdAt).localeCompare(a.answeredAt ?? a.createdAt));
  return { open, closed };
}

/** "12-08 21:40"(KST). */
export function decisionTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
  return `${d.slice(5, 10)} ${d.slice(11, 16)}`;
}

/** VOC 의견 원문 → 넘길 제목(앞 60자). 원문은 본문에 그대로 둔다. */
export function titleFromText(text: string, max = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one || "제목 없음";
}
