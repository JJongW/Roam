// 정답 묶음으로 자동 태깅 다시 재기(순수). 규칙이나 프롬프트를 바꾼 뒤 정답 묶음 브랜드를 드라이런으로 다시 태깅하고
// 사람이 본 결과와 맞춰 본다. 떼어 둔 박람회(holdout)는 따로 보고, 그 박람회가 나빠지면 바꾼 것을 받지 않는다.
// 설계: docs/decisions/2026-12-03_태그-학습-고리.md
import type { BrandTag } from "@/lib/types";
import { effectiveTagId } from "@/lib/tags/review";

export type TruthTagRow = Pick<BrandTag, "exhibitorId" | "tagId" | "source" | "verdict" | "replacementTagId">;

export interface PredictedBrand {
  exhibitionId: string;
  exhibitorId: string;
  /** 자동 태깅이 낸 브랜드 태그 id. */
  tagIds: string[];
}

export interface BrandTruth {
  /** 맞는 태그: 맞음으로 본 자동 태그, 바꾸기로 고른 태그, 사람이 붙인 태그. */
  positives: Set<string>;
  /** 틀린 태그: 아님으로 본 태그. */
  negatives: Set<string>;
  /** 바꾸기 전 태그(정답도 오답도 아니라 따로 센다). */
  replacedOriginals: Set<string>;
}

/** 브랜드마다 정답. 안 본 자동 태그(pending)는 정답에 넣지 않는다. */
export function truthByBrand(rows: TruthTagRow[]): Map<string, BrandTruth> {
  const out = new Map<string, BrandTruth>();
  const get = (id: string) => {
    let t = out.get(id);
    if (!t) out.set(id, (t = { positives: new Set(), negatives: new Set(), replacedOriginals: new Set() }));
    return t;
  };
  for (const r of rows) {
    if (r.verdict === "pending" && r.source === "auto") continue;
    const t = get(r.exhibitorId);
    if (r.verdict === "wrong") {
      t.negatives.add(r.tagId);
      continue;
    }
    if (r.verdict === "replaced") t.replacedOriginals.add(r.tagId);
    // 사람이 붙인 태그는 안 봤어도(pending) 사람이 고른 것이라 정답이다(pending이면 effectiveTagId가 그 태그).
    const eff = effectiveTagId(r);
    if (eff) t.positives.add(eff);
  }
  // 한 브랜드에서 같은 태그가 정답이기도 하고 아님이기도 하면(다른 줄에서 바꾸기로 다시 고름) 정답으로 본다.
  for (const t of out.values()) for (const id of t.positives) t.negatives.delete(id);
  return out;
}

export interface EvalMetrics {
  /** 정답이 있는(사람이 하나라도 본) 브랜드 수. */
  brands: number;
  /** 정답이 없어 재지 않은 브랜드 수. */
  brandsWithoutTruth: number;
  predicted: number;
  /** 낸 태그 중 정답이나 오답으로 알려진 것. */
  known: number;
  truePositive: number;
  /** 아님으로 본 태그를 다시 낸 수. */
  reproposedWrong: number;
  /** 바꾸기 전 태그를 다시 낸 수(정밀도에는 안 넣는다). */
  reproposedReplaced: number;
  /** 알려지지 않은 태그(새로 낸 것). 사람이 아직 안 봤다. */
  unknown: number;
  positives: number;
  /** truePositive / (truePositive + reproposedWrong). 알려진 것이 없으면 null. */
  precision: number | null;
  /** truePositive / positives. 정답이 없으면 null. */
  recall: number | null;
}

export interface EvalReport {
  overall: EvalMetrics;
  byFair: (EvalMetrics & { exhibitionId: string })[];
  /** 떼어 둔 박람회. 없으면 null. */
  holdout: (EvalMetrics & { exhibitionId: string }) | null;
  /** 떼어 둔 박람회를 뺀 나머지. 떼어 둔 박람회가 없으면 null. */
  rest: EvalMetrics | null;
}

function metrics(preds: PredictedBrand[], truth: Map<string, BrandTruth>): EvalMetrics {
  const m: EvalMetrics = {
    brands: 0,
    brandsWithoutTruth: 0,
    predicted: 0,
    known: 0,
    truePositive: 0,
    reproposedWrong: 0,
    reproposedReplaced: 0,
    unknown: 0,
    positives: 0,
    precision: null,
    recall: null,
  };
  for (const p of preds) {
    const t = truth.get(p.exhibitorId);
    if (!t || (t.positives.size === 0 && t.negatives.size === 0)) {
      m.brandsWithoutTruth += 1;
      continue;
    }
    m.brands += 1;
    m.positives += t.positives.size;
    for (const id of new Set(p.tagIds)) {
      m.predicted += 1;
      if (t.positives.has(id)) m.truePositive += 1;
      else if (t.negatives.has(id)) m.reproposedWrong += 1;
      else if (t.replacedOriginals.has(id)) m.reproposedReplaced += 1;
      else m.unknown += 1;
    }
  }
  m.known = m.truePositive + m.reproposedWrong;
  m.precision = m.known ? m.truePositive / m.known : null;
  m.recall = m.positives ? m.truePositive / m.positives : null;
  return m;
}

/**
 * 낸 태그를 정답과 맞춘다. 박람회마다, 전체, 그리고 떼어 둔 박람회와 나머지를 따로 낸다.
 * 같은 브랜드가 두 박람회에 있으면 박람회마다 따로 낸 결과를 따로 센다(predicted에 박람회가 붙어 있다).
 */
export function evaluateAgainstGold(predicted: PredictedBrand[], truthRows: TruthTagRow[], opts: { holdoutExhibitionId?: string | null } = {}): EvalReport {
  const truth = truthByBrand(truthRows);
  const fairs = [...new Set(predicted.map((p) => p.exhibitionId))].sort();
  const byFair = fairs.map((f) => ({ exhibitionId: f, ...metrics(predicted.filter((p) => p.exhibitionId === f), truth) }));
  const h = opts.holdoutExhibitionId ?? null;
  return {
    overall: metrics(predicted, truth),
    byFair,
    holdout: h ? { exhibitionId: h, ...metrics(predicted.filter((p) => p.exhibitionId === h), truth) } : null,
    rest: h ? metrics(predicted.filter((p) => p.exhibitionId !== h), truth) : null,
  };
}

export interface ChangeJudgement {
  /** 떼어 둔 박람회가 나빠지지 않았으면 true. */
  accept: boolean;
  reasons: string[];
}

/**
 * 규칙이나 프롬프트를 바꾼 것을 받을지(떼어 둔 박람회 규칙). 떼어 둔 박람회의 정밀도나 재현율이 떨어지거나,
 * 아님으로 본 태그를 더 많이 다시 내면 받지 않는다. 한 박람회만 좋아지는 바꿈은 그 박람회 어댑터로 옮긴다.
 * tolerance는 브랜드 20곳 표본의 흔들림을 봐주는 폭이다(기본 0, 가설).
 */
export function judgeChange(before: EvalReport, after: EvalReport, holdoutExhibitionId: string, tolerance = 0): ChangeJudgement {
  const pick = (r: EvalReport) => r.byFair.find((f) => f.exhibitionId === holdoutExhibitionId) ?? null;
  const b = pick(before);
  const a = pick(after);
  if (!b || !a) return { accept: false, reasons: [`떼어 둔 박람회 ${holdoutExhibitionId}의 결과가 두 쪽에 다 있어야 해요`] };
  const reasons: string[] = [];
  const drop = (name: string, x: number | null, y: number | null) => {
    if (x != null && y != null && y < x - tolerance) reasons.push(`${name}이 ${(x * 100).toFixed(1)}%에서 ${(y * 100).toFixed(1)}%로 떨어졌어요`);
    if (x != null && y == null) reasons.push(`${name}을 잴 수 없게 됐어요`);
  };
  drop("정밀도", b.precision, a.precision);
  drop("재현율", b.recall, a.recall);
  if (a.reproposedWrong > b.reproposedWrong) reasons.push(`아님으로 본 태그를 ${b.reproposedWrong}개에서 ${a.reproposedWrong}개로 더 다시 냈어요`);
  return { accept: reasons.length === 0, reasons };
}

const pct = (x: number | null) => (x == null ? "-" : `${(x * 100).toFixed(0)}%`);

function line(title: string, m: EvalMetrics): string {
  return `  ${title.padEnd(28)} 브랜드 ${m.brands}곳(정답 없음 ${m.brandsWithoutTruth})  정밀도 ${pct(m.precision).padStart(4)}  재현율 ${pct(m.recall).padStart(4)}  아님 다시 냄 ${m.reproposedWrong}  바꾼 태그 다시 냄 ${m.reproposedReplaced}  새로 낸 것 ${m.unknown}/${m.predicted}`;
}

export function formatEvalReport(r: EvalReport): string {
  const out = ["■ 정답 묶음 평가", line("전체", r.overall), ...r.byFair.map((f) => line(f.exhibitionId, f))];
  if (r.holdout && r.rest) out.push("", "■ 떼어 둔 박람회", line(`떼어 둠 ${r.holdout.exhibitionId}`, r.holdout), line("나머지", r.rest));
  out.push("", "정밀도 = 맞은 태그 / (맞은 태그 + 아님으로 본 태그 다시 냄). 새로 낸 것은 사람이 아직 안 봐서 정밀도에 넣지 않아요.");
  return out.join("\n");
}
