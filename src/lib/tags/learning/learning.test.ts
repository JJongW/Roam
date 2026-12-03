import { describe, expect, it } from "vitest";
import { buildGoldSet, fileBrandsWithIntro, mapGoldToExhibitors, parseGoldSet, pickGoldBrands, stableHash, type FileBrand } from "./gold";
import { CONFIDENCE_BUCKETS, formatQualityReport, measureTagQuality, type QualityTagRow } from "./quality";
import { evaluateAgainstGold, formatEvalReport, judgeChange, truthByBrand, type PredictedBrand, type TruthTagRow } from "./evaluate";

const brand = (key: string): FileBrand => ({ key, name: `이름 ${key}`, exhibitorId: null, categories: [], intro: "소개" });

describe("정답 묶음 뽑기", () => {
  it("해시는 같은 글이면 같고(정규화 포함) 글이 다르면 대개 다르다", () => {
    expect(stableHash("ny-303")).toBe(stableHash("ny-303"));
    expect(stableHash("ny-303")).not.toBe(stableHash("ny-304"));
    // FNV-1a 32비트 알려진 값.
    expect(stableHash("")).toBe(0x811c9dc5);
    expect(stableHash("a")).toBe(0xe40c292c);
    // 한글은 조합형과 완성형이 같은 값.
    expect(stableHash("하치")).toBe(stableHash("하치".normalize("NFD")));
  });
  it("목록 순서와 상관없이 같은 곳을 뽑고, 브랜드가 더해져도 이미 뽑힌 곳 대부분이 남는다", () => {
    const list = Array.from({ length: 100 }, (_, i) => brand(`k-${i}`));
    const a = pickGoldBrands(list, 20, (b) => b.key).map((b) => b.key);
    const b = pickGoldBrands([...list].reverse(), 20, (b) => b.key).map((b) => b.key);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(20);
    const more = pickGoldBrands([...list, ...Array.from({ length: 5 }, (_, i) => brand(`new-${i}`))], 20, (b) => b.key).map((b) => b.key);
    expect(more.filter((k) => a.includes(k)).length).toBeGreaterThanOrEqual(15);
    expect(pickGoldBrands(list, 0, (b) => b.key)).toEqual([]);
    expect(pickGoldBrands(list.slice(0, 3), 20, (b) => b.key)).toHaveLength(3);
  });
  it("브랜드 파일에서 소개 원문(collected)이 있는 곳만", () => {
    const out = fileBrandsWithIntro({
      brands: [
        { key: "a", name: "가", category: "새해 문구전", intro: { text: " 소개 ", status: "collected" } },
        { key: "b", name: "나", intro: { text: "작가가 보낸 소개", status: "artist_confirmed" } },
        { key: "c", name: "다", intro: { text: "  ", status: "collected" } },
        { key: "d", name: "라" },
        { key: "e", name: "마", exhibitorId: "exr_e", intro: { text: "소개", status: "collected" } },
      ],
    });
    expect(out).toEqual([
      { key: "a", name: "가", exhibitorId: null, categories: ["새해 문구전"], intro: "소개" },
      { key: "e", name: "마", exhibitorId: "exr_e", categories: [], intro: "소개" },
    ]);
  });
  it("박람회마다 같은 수를 뽑고 slug 순으로 적는다, 다시 읽어도 같은 모양", () => {
    const g = buildGoldSet(
      [
        { slug: "sdf-2026", exhibitionId: null, brands: Array.from({ length: 30 }, (_, i) => brand(`sdf-${i}`)) },
        { slug: "newyear-store-2026", exhibitionId: "exh_newyear_store_2026", brands: Array.from({ length: 8 }, (_, i) => brand(`ny-${i}`)) },
      ],
      5,
    );
    expect(g.fairs.map((f) => [f.slug, f.population, f.brands.length])).toEqual([
      ["newyear-store-2026", 8, 5],
      ["sdf-2026", 30, 5],
    ]);
    expect(parseGoldSet(JSON.parse(JSON.stringify(g)))).toEqual(g);
    expect(() => parseGoldSet({ version: "x", fairs: [] })).toThrow();
  });
  it("브랜드 key를 운영 브랜드 id로: 파일의 exhibitorId가 먼저, 없으면 brandKeys, 못 찾으면 missing", () => {
    const g = buildGoldSet([
      {
        slug: "f",
        exhibitionId: null,
        brands: [
          { ...brand("a"), exhibitorId: "exr_a" },
          brand("b"),
          brand("c"),
          { ...brand("d"), exhibitorId: "exr_gone" },
        ],
      },
    ]);
    const m = mapGoldToExhibitors(g, {
      exhibitors: [
        { id: "exr_a", canonicalName: "a", brandKeys: ["zzz"] },
        { id: "exr_b", canonicalName: "b", brandKeys: ["b", "d"] },
      ],
    });
    expect(new Set(m.exhibitorIdsBySlug.f)).toEqual(new Set(["exr_a", "exr_b"]));
    expect(m.missing).toEqual([{ slug: "f", key: "c" }]);
  });
});

const row = (exhibitorId: string, tagId: string, verdict: QualityTagRow["verdict"], confidence: number | null, extra: Partial<QualityTagRow> = {}): QualityTagRow => ({
  exhibitorId,
  tagId,
  source: "auto",
  verdict,
  confidence,
  evidence: [{ kind: "quote", text: "근거" }],
  replacementTagId: verdict === "replaced" ? "g:new" : null,
  ...extra,
});

const tags = [
  { id: "g:1", axis: "what" as const, facet: null, nameKo: "문구", nameEn: "Stationery" },
  { id: "g:2", axis: "what" as const, facet: null, nameKo: null, nameEn: "Books" },
  { id: "f:mood", axis: "form" as const, facet: "mood" as const, nameKo: "위트", nameEn: "witty" },
  { id: "g:new", axis: "what" as const, facet: null, nameKo: "새 태그", nameEn: null },
];

describe("품질 재기", () => {
  const brandTags: QualityTagRow[] = [
    row("A", "g:1", "correct", 0.85),
    row("A", "f:mood", "wrong", 0.55, { evidence: [{ kind: "photo", assetId: "/a.webp" }] }),
    row("A", "g:2", "replaced", 0.4, { evidence: [{ kind: "organizer_category", value: "새해 도서전" }] }),
    row("A", "g:9", "pending", 0.9),
    row("B", "g:1", "correct", 0.75, { evidence: [{ kind: "quote", text: "x" }, { kind: "photo", assetId: "/b.webp" }] }),
    row("B", "g:2", "wrong", 0.45, { evidence: [{ kind: "organizer_category", value: "새해 도서전" }] }),
    row("B", "g:1x", "correct", null),
    row("C", "g:1", "wrong", 0.65),
    // 사람이 붙인 태그(놓친 태그 대리값). 아님으로 고른 사람 태그는 세지 않는다.
    row("B", "g:new", "pending", null, { source: "human", evidence: [], replacementTagId: null }),
    row("C", "g:2", "wrong", null, { source: "human", evidence: [], replacementTagId: null }),
  ];
  const participations = [
    { exhibitorId: "A", exhibitionId: "exh_ny" },
    { exhibitorId: "B", exhibitionId: "exh_ny" },
    { exhibitorId: "B", exhibitionId: "exh_sdf" },
    { exhibitorId: "C", exhibitionId: "exh_sdf" },
  ];
  const r = measureTagQuality({ brandTags, tags, participations });

  it("정밀도 = 맞음 / (맞음 + 아님 + 바꿈), 안 본 것과 사람 태그는 빼고 센다", () => {
    expect(r.overall.autoTags).toBe(8);
    expect(r.overall.pending).toBe(1);
    expect(r.overall.total).toMatchObject({ reviewed: 7, correct: 3, wrong: 3, replaced: 1 });
    expect(r.overall.total.precision).toBeCloseTo(3 / 7);
  });
  it("갈래별, 근거별(근거가 둘이면 둘 다), 모르는 태그는 ?", () => {
    const facet = Object.fromEntries(r.overall.byFacet.map((s) => [s.key, s]));
    expect(facet.what).toMatchObject({ reviewed: 5, correct: 2 });
    expect(facet["form/mood"]).toMatchObject({ reviewed: 1, wrong: 1, precision: 0 });
    expect(facet["?"]).toMatchObject({ reviewed: 1, correct: 1 });
    const ev = Object.fromEntries(r.overall.byEvidence.map((s) => [s.key, s]));
    expect(ev.quote).toMatchObject({ reviewed: 4, correct: 3 });
    expect(ev.photo).toMatchObject({ reviewed: 2, correct: 1 });
    expect(ev.organizer_category).toMatchObject({ reviewed: 2, correct: 0, precision: 0 });
  });
  it("확신 구간표: 구간마다 정밀도와 확신 평균, 확신 없는 줄은 따로", () => {
    expect(r.overall.calibration.map((c) => c.key)).toEqual([...CONFIDENCE_BUCKETS.map((b) => b.key), "확신 없음"]);
    const c = Object.fromEntries(r.overall.calibration.map((s) => [s.key, s]));
    expect(c["0.5 미만"]).toMatchObject({ reviewed: 2, correct: 0 });
    expect(c["0.5 미만"].meanConfidence).toBeCloseTo(0.425);
    expect(c["0.5~0.6"]).toMatchObject({ reviewed: 1, wrong: 1 });
    expect(c["0.6~0.7"]).toMatchObject({ reviewed: 1, wrong: 1 });
    expect(c["0.7~0.8"]).toMatchObject({ reviewed: 1, correct: 1, precision: 1 });
    expect(c["0.8 이상"]).toMatchObject({ reviewed: 1, correct: 1 });
    expect(c["확신 없음"]).toMatchObject({ reviewed: 1, min: null });
    expect(c["0.8 이상"].max).toBe(1);
  });
  it("태그별 표는 검토 3개 이상만", () => {
    expect(r.overall.byTag.map((t) => [t.key, t.label, t.reviewed, t.correct])).toEqual([["g:1", "문구", 3, 2]]);
    expect(measureTagQuality({ brandTags, tags, participations, minTagReviews: 2 }).overall.byTag.map((t) => t.key)).toEqual(["g:2", "g:1"]);
  });
  it("놓친 태그 대리값: 사람이 붙인 태그와 바꾸기로 고른 태그", () => {
    expect(r.overall.missed).toMatchObject({ humanAdded: 1, replacementTargets: 1, brands: 2 });
    expect(r.overall.missed.topTags).toEqual([{ tagId: "g:new", label: "새 태그", count: 2 }]);
    expect(r.overall.missed.perBrand).toEqual([
      { exhibitorId: "A", humanAdded: [], replacementTargets: ["g:new"] },
      { exhibitorId: "B", humanAdded: ["g:new"], replacementTargets: [] },
    ]);
  });
  it("박람회별: 두 박람회에 나온 브랜드는 둘 다에 세고, 박람회를 고르면 그 박람회 브랜드만", () => {
    expect(r.byFair.map((f) => [f.exhibitionId, f.brands, f.total.reviewed])).toEqual([
      ["exh_ny", 2, 6],
      ["exh_sdf", 2, 4],
    ]);
    const only = measureTagQuality({ brandTags, tags, participations, exhibitionIds: ["exh_sdf"] });
    expect(only.byFair.map((f) => f.exhibitionId)).toEqual(["exh_sdf"]);
    expect(only.overall.total.reviewed).toBe(4);
  });
  it("요약 글을 만든다(빈 입력도)", () => {
    expect(formatQualityReport(r, { exh_ny: "새해 준비상점" })).toContain("■ 새해 준비상점 (브랜드 2곳)");
    const empty = measureTagQuality({ brandTags: [], tags: [], participations: [] });
    expect(empty.overall.total.precision).toBeNull();
    expect(formatQualityReport(empty)).toContain("■ 전체");
  });
});

const t = (exhibitorId: string, tagId: string, verdict: TruthTagRow["verdict"], extra: Partial<TruthTagRow> = {}): TruthTagRow => ({
  exhibitorId,
  tagId,
  source: "auto",
  verdict,
  replacementTagId: verdict === "replaced" ? `${tagId}-better` : null,
  ...extra,
});

describe("정답 묶음 평가", () => {
  const truthRows: TruthTagRow[] = [
    t("A", "g:1", "correct"),
    t("A", "g:2", "wrong"),
    t("A", "g:3", "replaced"), // 정답 g:3-better, 바꾸기 전 g:3
    t("A", "g:4", "pending"), // 안 본 자동 태그는 정답 아님
    t("A", "g:5", "pending", { source: "human" }), // 사람이 붙인 태그는 정답
    t("B", "g:1", "wrong"),
    t("B", "g:6", "correct"),
    t("C", "g:9", "pending"), // 정답 없는 브랜드
  ];

  it("정답: 맞음, 바꾸기로 고른 것, 사람이 붙인 것. 오답: 아님", () => {
    const truth = truthByBrand(truthRows);
    expect([...truth.get("A")!.positives].sort()).toEqual(["g:1", "g:3-better", "g:5"]);
    expect([...truth.get("A")!.negatives]).toEqual(["g:2"]);
    expect([...truth.get("A")!.replacedOriginals]).toEqual(["g:3"]);
    expect(truth.has("C")).toBe(false);
  });
  it("같은 태그가 한 줄에선 아님, 다른 줄에선 바꾸기로 고른 태그면 정답으로 본다", () => {
    const truth = truthByBrand([t("X", "g:1", "wrong"), t("X", "g:0", "replaced", { replacementTagId: "g:1" })]);
    expect([...truth.get("X")!.positives]).toEqual(["g:1"]);
    expect(truth.get("X")!.negatives.size).toBe(0);
  });

  const predicted: PredictedBrand[] = [
    { exhibitionId: "exh_ny", exhibitorId: "A", tagIds: ["g:1", "g:2", "g:3", "g:7", "g:1"] },
    { exhibitionId: "exh_sdf", exhibitorId: "B", tagIds: ["g:6"] },
    { exhibitionId: "exh_sdf", exhibitorId: "C", tagIds: ["g:9"] },
  ];

  it("박람회마다 정밀도(알려진 것만), 재현율, 아님 다시 냄을 센다", () => {
    const r = evaluateAgainstGold(predicted, truthRows);
    const ny = r.byFair.find((f) => f.exhibitionId === "exh_ny")!;
    expect(ny).toMatchObject({ brands: 1, predicted: 4, truePositive: 1, reproposedWrong: 1, reproposedReplaced: 1, unknown: 1, positives: 3, known: 2 });
    expect(ny.precision).toBe(0.5);
    expect(ny.recall).toBeCloseTo(1 / 3);
    const sdf = r.byFair.find((f) => f.exhibitionId === "exh_sdf")!;
    expect(sdf).toMatchObject({ brands: 1, brandsWithoutTruth: 1, truePositive: 1, reproposedWrong: 0, precision: 1, recall: 1 });
    expect(r.overall).toMatchObject({ brands: 2, truePositive: 2, reproposedWrong: 1, positives: 4 });
    expect(r.holdout).toBeNull();
    expect(r.rest).toBeNull();
  });
  it("떼어 둔 박람회와 나머지를 따로 낸다", () => {
    const r = evaluateAgainstGold(predicted, truthRows, { holdoutExhibitionId: "exh_sdf" });
    expect(r.holdout).toMatchObject({ exhibitionId: "exh_sdf", truePositive: 1, precision: 1 });
    expect(r.rest).toMatchObject({ brands: 1, truePositive: 1, precision: 0.5 });
    expect(formatEvalReport(r)).toContain("떼어 둠 exh_sdf");
  });
  it("아무것도 안 내면 정밀도는 잴 수 없고 재현율은 0", () => {
    const r = evaluateAgainstGold([{ exhibitionId: "e", exhibitorId: "A", tagIds: [] }], truthRows);
    expect(r.overall.precision).toBeNull();
    expect(r.overall.recall).toBe(0);
  });
  it("떼어 둔 박람회가 나빠지면 바꾼 것을 받지 않는다", () => {
    const before = evaluateAgainstGold(predicted, truthRows);
    // 새해 준비상점만 좋아지고(아님 태그를 안 냄) 떼어 둔 sdf는 맞던 태그를 잃음.
    const after = evaluateAgainstGold(
      [
        { exhibitionId: "exh_ny", exhibitorId: "A", tagIds: ["g:1", "g:5"] },
        { exhibitionId: "exh_sdf", exhibitorId: "B", tagIds: ["g:1"] },
      ],
      truthRows,
    );
    const j = judgeChange(before, after, "exh_sdf");
    expect(j.accept).toBe(false);
    expect(j.reasons.join(" ")).toContain("재현율");
    expect(j.reasons.join(" ")).toContain("아님으로 본 태그");
    // 떼어 둔 박람회가 그대로면 받는다.
    expect(judgeChange(before, before, "exh_sdf")).toEqual({ accept: true, reasons: [] });
    // 떼어 둔 박람회 결과가 없으면 받지 않는다.
    expect(judgeChange(before, after, "exh_none").accept).toBe(false);
  });
  it("허용 폭 안의 작은 하락은 받는다", () => {
    const base = evaluateAgainstGold([{ exhibitionId: "h", exhibitorId: "A", tagIds: ["g:1", "g:3-better", "g:5"] }], truthRows);
    const after = evaluateAgainstGold([{ exhibitionId: "h", exhibitorId: "A", tagIds: ["g:1", "g:3-better"] }], truthRows);
    expect(judgeChange(base, after, "h").accept).toBe(false);
    expect(judgeChange(base, after, "h", 0.5).accept).toBe(true);
  });
});
