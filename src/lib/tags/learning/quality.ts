// 자동 태깅 품질 재기(순수). 사람이 본 자동 태그(맞음, 아님, 바꾸기)로 정밀도를 박람회별, 갈래별, 근거별, 확신 구간별, 태그별로 센다.
// 확신 구간표는 "확신 0.7이라고 낸 태그가 실제로 70% 맞나"를 보는 보정표다. 문턱(LOW_CONFIDENCE)을 바꿀지는 이 표를 보고 사람이 정한다.
// 놓친 태그는 직접 셀 수 없어서 사람이 붙인 태그와 바꾸기로 고른 태그를 대신 센다(놓친 태그 대리값).
// 설계: docs/decisions/2026-12-03_태그-학습-고리.md
import type { BrandTag, TagEvidence, TaxonomyTag } from "@/lib/types";
import { tagLabel } from "@/lib/tags/review";

export type QualityTagRow = Pick<BrandTag, "exhibitorId" | "tagId" | "source" | "verdict" | "confidence" | "evidence" | "replacementTagId">;
export type QualityTagInfo = Pick<TaxonomyTag, "id" | "axis" | "facet" | "nameKo" | "nameEn">;

export interface QualityInput {
  brandTags: QualityTagRow[];
  /** 태그 갈래와 이름. 없는 태그는 갈래 "?"로 센다. */
  tags: QualityTagInfo[];
  /** 브랜드가 참가한 박람회. 브랜드 태그는 박람회가 아니라 브랜드에 붙어서, 여러 박람회에 나온 브랜드는 박람회마다 센다. */
  participations: { exhibitorId: string; exhibitionId: string }[];
  /** 이 박람회 브랜드만 센다. 비우면 전부. */
  exhibitionIds?: string[];
  /** 태그별 표에 넣을 최소 검토 수. 기본 3. */
  minTagReviews?: number;
}

export interface QualityStat {
  key: string;
  /** 본 자동 태그 수(맞음 + 아님 + 바꾸기). */
  reviewed: number;
  correct: number;
  wrong: number;
  replaced: number;
  /** correct / reviewed. 본 것이 없으면 null. */
  precision: number | null;
  /** 본 자동 태그의 확신 평균. 확신이 없으면 null. */
  meanConfidence: number | null;
}

export interface CalibrationRow extends QualityStat {
  /** 구간 [min, max). 마지막 구간은 1을 포함한다. 확신 없는 줄은 min, max가 null. */
  min: number | null;
  max: number | null;
}

export interface MissedProxy {
  /** 사람이 직접 붙인 태그 수(source human, 아님 판단 제외). */
  humanAdded: number;
  /** 바꾸기로 사람이 고른 태그 수. */
  replacementTargets: number;
  /** 둘 중 하나라도 있는 브랜드 수. */
  brands: number;
  /** 자주 놓친 태그(많은 순, 20개까지). */
  topTags: { tagId: string; label: string; count: number }[];
  perBrand: { exhibitorId: string; humanAdded: string[]; replacementTargets: string[] }[];
}

export interface QualityBlock {
  /** 자동 태그 전체(안 본 것 포함). */
  autoTags: number;
  pending: number;
  /** 정밀도 = 맞음 / (맞음 + 아님 + 바꾸기). */
  total: QualityStat;
  /** 갈래별: what, form/style, form/material ... */
  byFacet: QualityStat[];
  /** 근거 종류별(quote, photo, organizer_category). 근거가 둘 이상인 태그는 종류마다 센다. */
  byEvidence: QualityStat[];
  calibration: CalibrationRow[];
  /** 검토 수가 minTagReviews 이상인 태그만. 정밀도 낮은 순. */
  byTag: (QualityStat & { label: string })[];
  missed: MissedProxy;
}

export interface QualityReport {
  overall: QualityBlock;
  /** 박람회별(박람회 id 순). */
  byFair: (QualityBlock & { exhibitionId: string; brands: number })[];
  minTagReviews: number;
}

/** 확신 구간(보정표). 0.4는 주최 측 분류로 붙인 태그(ORGANIZER_CATEGORY_CONFIDENCE)가 들어가는 구간이다. */
export const CONFIDENCE_BUCKETS: { key: string; min: number; max: number }[] = [
  { key: "0.5 미만", min: 0, max: 0.5 },
  { key: "0.5~0.6", min: 0.5, max: 0.6 },
  { key: "0.6~0.7", min: 0.6, max: 0.7 },
  { key: "0.7~0.8", min: 0.7, max: 0.8 },
  { key: "0.8 이상", min: 0.8, max: 1.0000001 },
];
const NO_CONFIDENCE = "확신 없음";

const reviewedVerdict = (v: string): v is "correct" | "wrong" | "replaced" => v === "correct" || v === "wrong" || v === "replaced";

class Acc {
  reviewed = 0;
  correct = 0;
  wrong = 0;
  replaced = 0;
  confSum = 0;
  confN = 0;
  add(t: QualityTagRow) {
    if (!reviewedVerdict(t.verdict)) return;
    this.reviewed += 1;
    this[t.verdict] += 1;
    if (t.confidence != null) {
      this.confSum += t.confidence;
      this.confN += 1;
    }
  }
  stat(key: string): QualityStat {
    return {
      key,
      reviewed: this.reviewed,
      correct: this.correct,
      wrong: this.wrong,
      replaced: this.replaced,
      precision: this.reviewed ? this.correct / this.reviewed : null,
      meanConfidence: this.confN ? this.confSum / this.confN : null,
    };
  }
}

function group(map: Map<string, Acc>, key: string): Acc {
  let a = map.get(key);
  if (!a) map.set(key, (a = new Acc()));
  return a;
}

const evidenceKinds = (ev: TagEvidence[]) => [...new Set(ev.map((e) => e.kind))].sort();

function bucketOf(c: number | null): string {
  if (c == null) return NO_CONFIDENCE;
  return CONFIDENCE_BUCKETS.find((b) => c >= b.min && c < b.max)?.key ?? CONFIDENCE_BUCKETS[CONFIDENCE_BUCKETS.length - 1].key;
}

function block(rows: QualityTagRow[], info: Map<string, QualityTagInfo>, minTagReviews: number): QualityBlock {
  const total = new Acc();
  const byFacet = new Map<string, Acc>();
  const byEvidence = new Map<string, Acc>();
  const byBucket = new Map<string, Acc>();
  const byTag = new Map<string, Acc>();
  let autoTags = 0;
  let pending = 0;
  const missedBy = new Map<string, { humanAdded: string[]; replacementTargets: string[] }>();
  const missedCount = new Map<string, number>();
  const miss = (exhibitorId: string, kind: "humanAdded" | "replacementTargets", tagId: string) => {
    let m = missedBy.get(exhibitorId);
    if (!m) missedBy.set(exhibitorId, (m = { humanAdded: [], replacementTargets: [] }));
    m[kind].push(tagId);
    missedCount.set(tagId, (missedCount.get(tagId) ?? 0) + 1);
  };

  for (const t of rows) {
    if (t.source === "human") {
      if (t.verdict !== "wrong") miss(t.exhibitorId, "humanAdded", t.verdict === "replaced" && t.replacementTagId ? t.replacementTagId : t.tagId);
      continue;
    }
    autoTags += 1;
    if (t.verdict === "pending") pending += 1;
    if (t.verdict === "replaced" && t.replacementTagId) miss(t.exhibitorId, "replacementTargets", t.replacementTagId);
    if (!reviewedVerdict(t.verdict)) continue;
    const tag = info.get(t.tagId);
    total.add(t);
    group(byFacet, tag ? (tag.axis === "what" ? "what" : `form/${tag.facet ?? "?"}`) : "?").add(t);
    for (const k of evidenceKinds(t.evidence)) group(byEvidence, k).add(t);
    group(byBucket, bucketOf(t.confidence)).add(t);
    group(byTag, t.tagId).add(t);
  }

  const sortKey = (a: QualityStat, b: QualityStat) => a.key.localeCompare(b.key);
  const calibration: CalibrationRow[] = CONFIDENCE_BUCKETS.map((b) => ({
    ...(byBucket.get(b.key) ?? new Acc()).stat(b.key),
    min: b.min,
    max: Math.min(b.max, 1),
  }));
  if (byBucket.has(NO_CONFIDENCE)) calibration.push({ ...byBucket.get(NO_CONFIDENCE)!.stat(NO_CONFIDENCE), min: null, max: null });

  const label = (id: string) => {
    const t = info.get(id);
    return t ? tagLabel(t) : id;
  };
  const perBrand = [...missedBy.entries()]
    .map(([exhibitorId, m]) => ({ exhibitorId, humanAdded: [...m.humanAdded].sort(), replacementTargets: [...m.replacementTargets].sort() }))
    .sort((a, b) => a.exhibitorId.localeCompare(b.exhibitorId));

  return {
    autoTags,
    pending,
    total: total.stat("전체"),
    byFacet: [...byFacet.entries()].map(([k, a]) => a.stat(k)).sort(sortKey),
    byEvidence: [...byEvidence.entries()].map(([k, a]) => a.stat(k)).sort(sortKey),
    calibration,
    byTag: [...byTag.entries()]
      .map(([k, a]) => ({ ...a.stat(k), label: label(k) }))
      .filter((s) => s.reviewed >= minTagReviews)
      .sort((a, b) => (a.precision ?? 0) - (b.precision ?? 0) || b.reviewed - a.reviewed || a.key.localeCompare(b.key)),
    missed: {
      humanAdded: perBrand.reduce((n, b) => n + b.humanAdded.length, 0),
      replacementTargets: perBrand.reduce((n, b) => n + b.replacementTargets.length, 0),
      brands: perBrand.length,
      topTags: [...missedCount.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 20)
        .map(([tagId, count]) => ({ tagId, label: label(tagId), count })),
      perBrand,
    },
  };
}

export function measureTagQuality(input: QualityInput): QualityReport {
  const minTagReviews = input.minTagReviews ?? 3;
  const info = new Map(input.tags.map((t) => [t.id, t]));
  const only = input.exhibitionIds?.length ? new Set(input.exhibitionIds) : null;
  const fairsOf = new Map<string, Set<string>>();
  for (const p of input.participations) {
    if (only && !only.has(p.exhibitionId)) continue;
    let s = fairsOf.get(p.exhibitorId);
    if (!s) fairsOf.set(p.exhibitorId, (s = new Set()));
    s.add(p.exhibitionId);
  }
  // 박람회를 골랐으면 그 박람회 브랜드의 태그만. 안 골랐으면 참가 사실이 없는 브랜드 태그도 전체에는 센다.
  const rows = only ? input.brandTags.filter((t) => fairsOf.has(t.exhibitorId)) : input.brandTags;
  const fairRows = new Map<string, QualityTagRow[]>();
  const fairBrands = new Map<string, Set<string>>();
  for (const t of rows) {
    for (const f of fairsOf.get(t.exhibitorId) ?? []) {
      if (!fairRows.has(f)) fairRows.set(f, []);
      fairRows.get(f)!.push(t);
      if (!fairBrands.has(f)) fairBrands.set(f, new Set());
      fairBrands.get(f)!.add(t.exhibitorId);
    }
  }
  return {
    overall: block(rows, info, minTagReviews),
    byFair: [...fairRows.keys()].sort().map((f) => ({ exhibitionId: f, brands: fairBrands.get(f)!.size, ...block(fairRows.get(f)!, info, minTagReviews) })),
    minTagReviews,
  };
}

const pct = (x: number | null) => (x == null ? "-" : `${(x * 100).toFixed(0)}%`);
const conf = (x: number | null) => (x == null ? "-" : x.toFixed(2));

function statLine(s: QualityStat, width = 14): string {
  return `  ${s.key.padEnd(width)} 정밀도 ${pct(s.precision).padStart(4)}  (맞음 ${s.correct}, 아님 ${s.wrong}, 바꿈 ${s.replaced} / 본 것 ${s.reviewed})  확신 평균 ${conf(s.meanConfidence)}`;
}

function blockLines(b: QualityBlock, title: string): string[] {
  const out = [
    `■ ${title}`,
    `  자동 태그 ${b.autoTags}개, 안 본 것 ${b.pending}개, 본 것 ${b.total.reviewed}개, 정밀도 ${pct(b.total.precision)}`,
    "  [갈래별]",
    ...b.byFacet.map((s) => statLine(s)),
    "  [근거별]",
    ...b.byEvidence.map((s) => statLine(s)),
    "  [확신 구간별, 보정표: 정밀도와 확신 평균이 가까울수록 좋다]",
    ...b.calibration.map((s) => statLine(s)),
  ];
  if (b.byTag.length) out.push("  [태그별, 정밀도 낮은 순]", ...b.byTag.slice(0, 15).map((s) => statLine({ ...s, key: `${s.label} ${s.key}` }, 30)));
  out.push(
    `  [놓친 태그 대리값] 사람이 붙인 태그 ${b.missed.humanAdded}개, 바꾸기로 고른 태그 ${b.missed.replacementTargets}개, 브랜드 ${b.missed.brands}곳`,
    ...b.missed.topTags.slice(0, 10).map((t) => `    ${t.label} ${t.tagId}: ${t.count}번`),
  );
  return out;
}

/** 표준 출력용 한국어 요약. */
export function formatQualityReport(r: QualityReport, names: Record<string, string> = {}): string {
  const lines = [...blockLines(r.overall, "전체"), ""];
  for (const f of r.byFair) lines.push(...blockLines(f, `${names[f.exhibitionId] ?? f.exhibitionId} (브랜드 ${f.brands}곳)`), "");
  lines.push(`태그별 표는 본 것이 ${r.minTagReviews}개 이상인 태그만 보여요. 여러 박람회에 나온 브랜드의 태그는 박람회마다 세요.`);
  return lines.join("\n");
}
