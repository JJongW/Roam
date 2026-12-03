import { describe, expect, it } from "vitest";
import { buildReviewQueue, checkReplacement, collectTagPaths, effectiveTagId, kstDayStartIso, planVerdict, searchTaxonomy } from "./review";
import { fixtureTaxonomy } from "./__fixtures__/mock-seed";

const tags = fixtureTaxonomy().tags;

describe("검토 큐", () => {
  it("안 본 곳 먼저, 그중 확신 낮은 태그나 후보가 있는 곳 먼저, 다 본 곳은 뒤에", () => {
    const today = "2026-12-01T15:00:00.000Z";
    const q = buildReviewQueue({
      exhibitionId: "e",
      participants: [
        { exhibitorId: "hi", displayName: "가 높은 확신" },
        { exhibitorId: "low", displayName: "나 낮은 확신" },
        { exhibitorId: "cand", displayName: "다 후보" },
        { exhibitorId: "done", displayName: "라 다 봄" },
        { exhibitorId: "none", displayName: "마 태그 없음" },
      ],
      brandTags: [
        { exhibitorId: "hi", verdict: "pending", confidence: 0.95, reviewedAt: null },
        { exhibitorId: "low", verdict: "pending", confidence: 0.4, reviewedAt: null },
        { exhibitorId: "cand", verdict: "pending", confidence: 0.9, reviewedAt: null },
        { exhibitorId: "done", verdict: "replaced", confidence: 0.3, reviewedAt: "2026-12-01T16:00:00.000Z" },
        { exhibitorId: "done", verdict: "wrong", confidence: 0.3, reviewedAt: "2026-11-30T16:00:00.000Z" },
        { exhibitorId: "other-fair", verdict: "pending", confidence: 0.1, reviewedAt: null },
      ],
      assetTags: [],
      candidates: [{ exhibitorId: "cand", status: "pending" }],
      todayStartIso: today,
    });
    expect(q.items.map((i) => i.exhibitorId)).toEqual(["low", "cand", "hi", "done"]);
    expect(q.remaining).toBe(3);
    expect(q.reviewedToday).toBe(1);
    expect(q.replacedToday).toBe(1);
    expect(q.items.find((i) => i.exhibitorId === "low")).toMatchObject({ needsReview: true, lowConfidenceTags: 1, minConfidence: 0.4 });
    expect(q.items.find((i) => i.exhibitorId === "done")).toMatchObject({ done: true, totalTags: 2 });
  });

  it("정답 묶음 브랜드는 안 본 곳 사이에서만 앞으로, 안 주면 순서가 같다", () => {
    const base = {
      exhibitionId: "e",
      participants: [
        { exhibitorId: "low", displayName: "가 낮은 확신" },
        { exhibitorId: "gold", displayName: "나 정답 묶음" },
        { exhibitorId: "gold-done", displayName: "다 정답 묶음 다 봄" },
        { exhibitorId: "done", displayName: "라 다 봄" },
      ],
      brandTags: [
        { exhibitorId: "low", verdict: "pending" as const, confidence: 0.4, reviewedAt: null },
        { exhibitorId: "gold", verdict: "pending" as const, confidence: 0.95, reviewedAt: null },
        { exhibitorId: "gold-done", verdict: "correct" as const, confidence: 0.9, reviewedAt: "2026-12-01T16:00:00.000Z" },
        { exhibitorId: "done", verdict: "correct" as const, confidence: 0.2, reviewedAt: "2026-12-01T16:00:00.000Z" },
      ],
      assetTags: [],
      candidates: [],
      todayStartIso: "2026-12-01T15:00:00.000Z",
    };
    expect(buildReviewQueue(base).items.map((i) => i.exhibitorId)).toEqual(["low", "gold", "gold-done", "done"]);
    expect(buildReviewQueue({ ...base, priorityExhibitorIds: ["gold", "gold-done"] }).items.map((i) => i.exhibitorId)).toEqual([
      "gold",
      "low",
      // 다 본 곳은 정답 묶음이어도 앞으로 오지 않는다(이름 순).
      "gold-done",
      "done",
    ]);
  });

  it("한국 날짜 하루 시작", () => {
    expect(kstDayStartIso(new Date("2026-12-02T01:00:00Z"))).toBe("2026-12-01T15:00:00.000Z");
    expect(kstDayStartIso(new Date("2026-12-02T16:00:00Z"))).toBe("2026-12-02T15:00:00.000Z");
  });
});

describe("판단", () => {
  const row = { id: "t1", exhibitorId: "e", tagId: "g-memopad", verdict: "pending" as const, source: "auto" as const, confidence: 0.5 };

  it("바꾸기는 그 줄에 고른 태그를 남기고, 처음으로는 누가 언제를 비운다", () => {
    const rep = planVerdict(row, { verdict: "replace", tagId: "g-calendar" }, "ted@x", "T");
    expect(rep.patch).toEqual({ verdict: "replaced", replacementTagId: "g-calendar", reviewedAt: "T", reviewedBy: "ted@x" });
    expect(rep.log).toMatchObject({ verdict: "replaced", priorVerdict: "pending", priorSource: "auto", priorConfidence: 0.5 });
    const reset = planVerdict({ ...row, verdict: "wrong" }, { verdict: "pending" }, "partner@x", "T2");
    expect(reset.patch).toEqual({ verdict: "pending", replacementTagId: null, reviewedAt: null, reviewedBy: null });
    expect(reset.log).toMatchObject({ verdict: "reset", actor: "partner@x", priorVerdict: "wrong" });
  });

  it("실제로 붙는 태그", () => {
    expect(effectiveTagId({ tagId: "a", verdict: "pending", replacementTagId: null })).toBe("a");
    expect(effectiveTagId({ tagId: "a", verdict: "wrong", replacementTagId: null })).toBeNull();
    expect(effectiveTagId({ tagId: "a", verdict: "replaced", replacementTagId: "b" })).toBe("b");
  });
});

describe("태그 찾기", () => {
  it("동의어로 찾고, 같은 이름이 먼저, 더 쓰지 않는 태그는 뺀다", () => {
    expect(searchTaxonomy(tags, { q: "떡메" }).map((t) => t.id)).toEqual(["g-memopad"]);
    expect(searchTaxonomy(tags, { q: "레트로" }).map((t) => t.id)).toEqual(["f-style-retro"]);
    expect(searchTaxonomy(tags, { q: "메모" }).map((t) => t.id)).toEqual(["g-memopad"]);
    expect(searchTaxonomy(tags, { q: "메모", includeDeprecated: true }).map((t) => t.id)).toContain("g-notepad-old");
    expect(searchTaxonomy(tags, { q: "종이" }).map((t) => t.id)).toEqual(["f-mat-paper", "g-paper"]);
    expect(searchTaxonomy(tags, { q: "종이", axis: "what" }).map((t) => t.id)).toEqual(["g-paper"]);
    expect(searchTaxonomy(tags, { q: "  " })).toEqual([]);
  });

  it("붙일 수 없는 태그(selectable=false)는 찾기에도 바꾸기에도 안 나온다", () => {
    expect(searchTaxonomy(tags, { q: "스타일" })).toEqual([]);
    expect(searchTaxonomy(tags, { q: "재료", includeDeprecated: true })).toEqual([]);
    const root = tags.find((t) => t.id === "f-style")!;
    expect(checkReplacement({ tagId: "g-memopad" }, root)).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(checkReplacement({ tagId: "g-memopad" }, tags.find((t) => t.id === "f-style-retro")!)).toEqual({ ok: true });
  });

  it("조상 이름 경로", async () => {
    const memo = tags.filter((t) => t.id === "g-memopad");
    const byId = new Map(tags.map((t) => [t.id, t]));
    const paths = await collectTagPaths(memo, async (ids) => ids.map((id) => byId.get(id)!).filter(Boolean));
    expect(paths["g-memopad"]).toEqual(["문구", "종이 제품", "떡메모지"]);
  });
});
