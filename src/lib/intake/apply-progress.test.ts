import { describe, expect, it } from "vitest";
import { boothsRound, brandsRound, decideNext, MAX_APPLY_ROUNDS, mergeBooths, mergeBrands } from "./apply-progress";
import type { BoothsApplyResult } from "./apply-booths";
import type { BrandsApplyResult } from "./brands-apply";

const booths = (over: Partial<BoothsApplyResult> = {}): BoothsApplyResult => ({
  createdBooths: 0,
  filledBooths: 0,
  createdHalls: 0,
  createdCategories: 0,
  failures: [],
  remaining: 0,
  ...over,
});
const brands = (over: Partial<BrandsApplyResult> = {}): BrandsApplyResult => ({
  createdBrands: 0,
  createdParticipants: 0,
  createdCandidates: 0,
  filledFields: 0,
  staled: 0,
  enqueued: { jobIds: [], brands: 0 },
  failures: [],
  remainingFields: 0,
  ...over,
});

describe("이어서 적용할지", () => {
  it("남은 게 없고 뒤처리도 끝났으면 끝", () => {
    expect(decideNext(boothsRound(booths({ createdBooths: 10 }), false), 1)).toBe("done");
  });
  it("남았고 이번에 썼으면 다시 부른다", () => {
    expect(decideNext(boothsRound(booths({ createdBooths: 100, remaining: 118 }), true), 1)).toBe("continue");
    expect(decideNext(brandsRound(brands({ filledFields: 100, remainingFields: 490 })), 1)).toBe("continue");
  });
  it("부스는 다 들어갔고 뒤처리만 남았으면 한 번 더 부른다", () => {
    expect(decideNext(boothsRound(booths({ createdBooths: 18 }), true), 2)).toBe("continue");
  });
  it("남았는데 이번에 아무것도 못 썼으면 사람에게 넘긴다", () => {
    expect(decideNext(boothsRound(booths({ remaining: 50 }), true), 1)).toBe("stuck");
  });
  it("정한 횟수를 넘으면 멈춘다", () => {
    expect(decideNext(boothsRound(booths({ createdBooths: 1, remaining: 5 }), true), MAX_APPLY_ROUNDS)).toBe("stuck");
  });
});

describe("결과 합치기", () => {
  it("부스 수는 더하고 남은 수는 마지막 것, 같은 실패는 한 번만", () => {
    const a = booths({ createdBooths: 100, remaining: 218, failures: [{ code: "A1", message: "x" }] });
    const b = booths({ createdBooths: 100, remaining: 118, failures: [{ code: "A1", message: "x" }, { code: "A2", message: "y" }] });
    expect(mergeBooths(mergeBooths(null, a), b)).toEqual(
      booths({ createdBooths: 200, remaining: 118, failures: [{ code: "A1", message: "x" }, { code: "A2", message: "y" }] }),
    );
  });
  it("브랜드 칸 수는 더하고 남은 칸은 마지막 것", () => {
    const a = brands({ createdBrands: 290, createdParticipants: 306, filledFields: 100, remainingFields: 490, enqueued: { jobIds: ["j1"], brands: 3 } });
    const b = brands({ filledFields: 490, remainingFields: 0 });
    expect(mergeBrands(a, b)).toMatchObject({
      createdBrands: 290,
      createdParticipants: 306,
      filledFields: 590,
      remainingFields: 0,
      enqueued: { jobIds: ["j1"], brands: 3 },
    });
  });
});
