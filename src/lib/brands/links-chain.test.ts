import { describe, expect, it } from "vitest";
import { mergeChains } from "./links";

const row = (id: string, from: string | undefined, target: string) => ({
  id,
  fromExhibitorId: from,
  target: { exhibitorId: target } as never,
});

describe("mergeChains — 같이 이으면 브랜드 셋 이상이 합쳐지는 짝", () => {
  it("가 → 나, 나 → 다는 한 묶음", () => {
    expect(mergeChains([row("a", "가", "나"), row("b", "나", "다")])).toEqual([["a", "b"]]);
  });
  it("지금 브랜드가 같고 대상이 다르면 묶음", () => {
    expect(mergeChains([row("a", "가", "나"), row("b", "가", "다")])).toEqual([["a", "b"]]);
  });
  it("같은 두 브랜드 사이 짝 둘, 서로 다른 브랜드 짝은 묶음이 아니다", () => {
    expect(mergeChains([row("a", "가", "나"), row("b", "가", "나"), row("c", "라", "마")])).toEqual([]);
  });
  it("지금 브랜드를 모르는 짝은 대상만 센다", () => {
    expect(mergeChains([row("a", undefined, "나"), row("b", "가", "나")])).toEqual([]);
  });
});
