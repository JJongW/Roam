// 취향 태그(0083) mock 저장소. mock은 행동을 흉내 내지 않는다(CLAUDE.md) — 흐름 모양과 DB check 규칙만 고정한다.
import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "./repository";
import { getRepository } from "@/lib/repositories";
import { autoTagBatchSchema } from "@/lib/schemas";
import { BRAND_A, BRAND_B, EXHIBITION_ID, PHOTO_A1, seedTagFixture } from "@/lib/tags/__fixtures__/mock-seed";
import { measureTagQuality } from "@/lib/tags/learning/quality";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

async function setup() {
  const repo = (await getRepository()) as MockRepository;
  await seedTagFixture(repo);
  return repo;
}

describe("취향 태그 mock 저장소", () => {
  it("큐: 확신 낮은 태그와 후보가 있는 곳이 먼저", async () => {
    const repo = await setup();
    const q = await repo.listTagReviewQueue(EXHIBITION_ID);
    expect(q.items.map((i) => i.exhibitorId)).toEqual([BRAND_A, BRAND_B]);
    expect(q.items[0]).toMatchObject({ pendingTags: 2, lowConfidenceTags: 1, pendingAssetTags: 1, pendingCandidates: 1, needsReview: true });
    expect(q.remaining).toBe(2);
    expect(await repo.countBrandsWithPendingTags()).toBe(2);
  });

  it("다시 태깅 준비: 안 본 자동 태그와 후보만 지우고 사람이 본 태그는 남긴다", async () => {
    const repo = await setup();
    const before = (await repo.getBrandTagDetail(BRAND_A, EXHIBITION_ID))!;
    const seen = before.brandTags.find((t) => t.source === "auto" && t.verdict === "pending")!;
    await repo.setBrandTagVerdict(seen.id, { verdict: "wrong" }, "ted@x");
    const cleared = await repo.clearPendingAutoTags(BRAND_A);
    expect(cleared.candidates).toBeGreaterThan(0);
    const after = (await repo.getBrandTagDetail(BRAND_A, EXHIBITION_ID))!;
    expect(after.brandTags.filter((t) => t.source === "auto" && t.verdict === "pending")).toEqual([]);
    expect(after.brandTags.find((t) => t.id === seen.id)?.verdict).toBe("wrong");
    expect(after.candidates).toEqual([]);
    // 사람이 아님으로 고른 태그는 다시 넣어도 되살아나지 않는다.
    const again = await repo.saveAutoTags({
      taxonomyVersion: "v",
      brandTags: [{ exhibitorId: BRAND_A, tagId: seen.tagId, confidence: 0.9, evidence: [{ kind: "quote", text: "x" }] }],
      assetTags: [],
      candidates: [],
    });
    expect(again.brandTags).toBe(0);
    // 다른 브랜드는 그대로다.
    expect((await repo.getBrandTagDetail(BRAND_B, EXHIBITION_ID))!.brandTags.length).toBeGreaterThan(0);
  });

  it("자동 태그는 이미 있는 (브랜드, 태그)를 건너뛰고 근거 없는 태그는 던진다", async () => {
    const repo = await setup();
    const again = await repo.saveAutoTags({
      taxonomyVersion: "v",
      brandTags: [{ exhibitorId: BRAND_A, tagId: "g-memopad", confidence: 0.1, evidence: [{ kind: "quote", text: "x" }] }],
      assetTags: [],
      candidates: [],
    });
    expect(again.brandTags).toBe(0);
    await expect(
      repo.saveAutoTags({ taxonomyVersion: "v", brandTags: [{ exhibitorId: BRAND_A, tagId: "g-calendar", confidence: 0.5, evidence: [] }], assetTags: [], candidates: [] }),
    ).rejects.toThrow("근거 없는 태그");
  });

  it("주최 측 분류 근거: 브랜드 태그에만 받고 상세에 그대로 나온다", async () => {
    const repo = await setup();
    const organizer = { kind: "organizer_category" as const, value: "새해 문구전" };
    const batch = {
      taxonomyVersion: "v",
      brandTags: [{ exhibitorId: BRAND_B, tagId: "g-calendar", confidence: 0.4, evidence: [organizer] }],
      assetTags: [],
      candidates: [],
    };
    expect(autoTagBatchSchema.safeParse(batch).success).toBe(true);
    expect(
      autoTagBatchSchema.safeParse({ ...batch, brandTags: [], assetTags: [{ exhibitorId: BRAND_B, assetId: "p", tagId: "g-calendar", confidence: 0.4, evidence: [organizer] }] }).success,
    ).toBe(false);
    expect(autoTagBatchSchema.safeParse({ ...batch, brandTags: [{ ...batch.brandTags[0], evidence: [{ kind: "organizer_category", value: "" }] }] }).success).toBe(false);
    expect((await repo.saveAutoTags(batch)).brandTags).toBe(1);
    const d = (await repo.getBrandTagDetail(BRAND_B))!;
    expect(d.brandTags.find((x) => x.tagId === "g-calendar")).toMatchObject({ confidence: 0.4, evidence: [organizer] });
  });

  it("상세: 태그, 근거, 경로, 후보", async () => {
    const repo = await setup();
    const d = (await repo.getBrandTagDetail(BRAND_A, EXHIBITION_ID))!;
    expect(d.exhibitor.name).toBe("모퉁이 문구");
    expect(d.participation).toMatchObject({ participantId: "pt-a", displayName: "모퉁이 문구", boothCodes: [] });
    expect(d.brandTags.map((t) => t.tag?.nameKo).sort()).toEqual(["떡메모지", "포근한 일상"]);
    expect(d.assetTags[0]).toMatchObject({ assetId: PHOTO_A1, tagId: "f-mat-paper" });
    expect(d.paths["g-memopad"]).toEqual(["문구", "종이 제품", "떡메모지"]);
    expect(d.candidates.map((c) => c.label)).toEqual(["모서리 북마크"]);
    expect(await repo.getBrandTagDetail("ghost")).toBeNull();
  });

  it("판단 순환(맞음 → 아님 → 처음으로)과 바꾸기, 기록은 지우지 않는다", async () => {
    const repo = await setup();
    const d = (await repo.getBrandTagDetail(BRAND_A))!;
    const t = d.brandTags.find((x) => x.tagId === "f-mood-cozy")!;
    const ok = await repo.setBrandTagVerdict(t.id, { verdict: "correct" }, "ted@x");
    expect(ok).toMatchObject({ ok: true, tag: { verdict: "correct", reviewedBy: "ted@x" } });
    const wrong = await repo.setBrandTagVerdict(t.id, { verdict: "wrong" }, "partner@x");
    expect(wrong).toMatchObject({ ok: true, tag: { verdict: "wrong", reviewedBy: "partner@x" } });
    const reset = await repo.setBrandTagVerdict(t.id, { verdict: "pending" }, "partner@x");
    expect(reset).toMatchObject({ ok: true, tag: { verdict: "pending", reviewedAt: null, reviewedBy: null } });
    const rep = await repo.setBrandTagVerdict(t.id, { verdict: "replace", tagId: "f-style-retro" }, "ted@x");
    expect(rep).toMatchObject({ ok: true, tag: { verdict: "replaced", replacementTagId: "f-style-retro" } });
    // 줄은 그대로 하나다(바꾸기가 새 줄을 만들지 않는다).
    expect((await repo.getBrandTagDetail(BRAND_A))!.brandTags).toHaveLength(2);
    expect(repo._tagReviewLogs().map((l) => l.verdict)).toEqual(["correct", "wrong", "reset", "replaced"]);
    const q = await repo.listTagReviewQueue(EXHIBITION_ID);
    expect(q.reviewedToday).toBe(1);
    expect(q.replacedToday).toBe(1);
  });

  it("바꾸기 거절: 없는 태그, 같은 태그, 더 쓰지 않는 태그", async () => {
    const repo = await setup();
    const t = (await repo.getBrandTagDetail(BRAND_A))!.brandTags.find((x) => x.tagId === "g-memopad")!;
    expect(await repo.setBrandTagVerdict(t.id, { verdict: "replace", tagId: "ghost" }, null)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await repo.setBrandTagVerdict(t.id, { verdict: "replace", tagId: "g-memopad" }, null)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await repo.setBrandTagVerdict(t.id, { verdict: "replace", tagId: "g-notepad-old" }, null)).toMatchObject({ ok: false, code: "CONFLICT" });
    // 붙일 수 없는 묶음 태그(selectable=false).
    expect(await repo.setBrandTagVerdict(t.id, { verdict: "replace", tagId: "f-style" }, null)).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await repo.setBrandTagVerdict("nope", { verdict: "correct" }, null)).toEqual({ ok: false, reason: "not-found" });
  });

  it("사진 태그 판단", async () => {
    const repo = await setup();
    const a = (await repo.getBrandTagDetail(BRAND_A))!.assetTags[0];
    expect(await repo.setAssetTagVerdict(a.id, { verdict: "wrong" }, "ted@x")).toMatchObject({ ok: true, tag: { verdict: "wrong" } });
  });

  it("후보 합치기는 그 브랜드에 사람 태그를 붙이고, 두 번은 처리하지 않는다", async () => {
    const repo = await setup();
    const [c] = await repo.listTagCandidates({ exhibitionId: EXHIBITION_ID });
    const merged = await repo.resolveTagCandidate(c.id, { action: "merge", tagId: "g-calendar" }, "ted@x");
    expect(merged).toMatchObject({ ok: true, candidate: { status: "merged", mergedInto: "g-calendar", resolvedBy: "ted@x" } });
    const human = (await repo.getBrandTagDetail(BRAND_A))!.brandTags.find((t) => t.tagId === "g-calendar")!;
    expect(human).toMatchObject({ source: "human", verdict: "correct", reviewedBy: "ted@x", evidence: [{ kind: "quote", text: "모서리 북마크" }] });
    expect(await repo.resolveTagCandidate(c.id, { action: "reject" }, null)).toMatchObject({ ok: false, reason: "already-resolved" });
    expect(await repo.listTagCandidates({ status: ["pending"] })).toHaveLength(0);
    expect(await repo.listTagCandidates({ status: ["merged"] })).toHaveLength(1);
  });

  it("브랜드 태그 줄 읽기와 품질 재기(읽기만)", async () => {
    const repo = await setup();
    expect((await repo.listBrandTags()).map((t) => t.tagId).sort()).toEqual(["f-mood-cozy", "f-style-retro", "g-memopad"]);
    const a = await repo.listBrandTags({ exhibitorIds: [BRAND_A] });
    expect(a.map((t) => t.tagId).sort()).toEqual(["f-mood-cozy", "g-memopad"]);
    expect(await repo.listBrandTags({ exhibitorIds: [] })).toEqual([]);
    await repo.setBrandTagVerdict(a.find((t) => t.tagId === "g-memopad")!.id, { verdict: "correct" }, "ted@x");
    await repo.setBrandTagVerdict(a.find((t) => t.tagId === "f-mood-cozy")!.id, { verdict: "replace", tagId: "f-style-retro" }, "ted@x");
    const rows = await repo.listBrandTags();
    const graph = await repo.loadExhibitorGraph();
    const r = measureTagQuality({
      brandTags: rows,
      tags: await repo.getTaxonomyTags([...new Set(rows.flatMap((t) => [t.tagId, t.replacementTagId ?? []].flat()))]),
      participations: graph.participants,
      exhibitionIds: [EXHIBITION_ID],
    });
    expect(r.overall.total).toMatchObject({ reviewed: 2, correct: 1, replaced: 1, precision: 0.5 });
    expect(r.overall.pending).toBe(1);
    expect(r.overall.missed.topTags.map((t) => t.tagId)).toEqual(["f-style-retro"]);
    expect(r.byFair.map((f) => f.exhibitionId)).toEqual([EXHIBITION_ID]);
  });

  it("태그 찾기", async () => {
    const repo = await setup();
    expect((await repo.searchTaxonomyTags({ q: "레트로" })).map((t) => t.id)).toEqual(["f-style-retro"]);
  });
});
