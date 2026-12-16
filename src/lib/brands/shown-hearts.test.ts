import { describe, expect, it } from "vitest";
import {
  brandIdsForDisplay,
  heartedBoothsOfBrand,
  isShownHearted,
  needsBrandRemoval,
  withBrandHearts,
} from "./shown-hearts";

// 지난 박람회 부스 old-1(브랜드 ex-A)에 하트, 새 박람회 부스 new-1(같은 브랜드 ex-A)과 new-2(ex-B)
const boothBrand = { "old-1": "ex-A", "new-1": "ex-A", "new-2": "ex-B", "new-3": null };

describe("화면 하트 칠 = 부스 하트 또는 하트 브랜드(2026-12-16)", () => {
  it("하트 남긴 부스의 대표 브랜드와 브랜드 하트를 모은다", () => {
    const ids = brandIdsForDisplay({
      brandHeartIds: ["ex-C"],
      records: { "old-1": { heart: true }, "new-2": { memo: "메모만" } },
      boothBrand,
    });
    expect([...ids].sort()).toEqual(["ex-A", "ex-C"]);
  });

  it("옛 interest 하트(must)도 부스 하트로 센다", () => {
    const ids = brandIdsForDisplay({ brandHeartIds: [], records: { "old-1": { interest: "must" } }, boothBrand });
    expect(ids.has("ex-A")).toBe(true);
  });

  it("빼 둔 하트(heart:false)는 브랜드를 더하지 않는다", () => {
    const ids = brandIdsForDisplay({ brandHeartIds: [], records: { "old-1": { heart: false, interest: "must" } }, boothBrand });
    expect(ids.size).toBe(0);
  });

  it("새 박람회의 같은 브랜드 부스를 칠하고 다른 칸은 그대로 둔다", () => {
    const records = { "old-1": { heart: true }, "new-1": { visited: true, memo: "좋았어요" } };
    const out = withBrandHearts(records, boothBrand, new Set(["ex-A"]));
    expect(out["new-1"]).toEqual({ visited: true, memo: "좋았어요", heart: true });
    expect(out["new-2"]).toBeUndefined();
    // 원래 기록은 건드리지 않는다(저장소에 쓰지 않음)
    expect(records["new-1"]).toEqual({ visited: true, memo: "좋았어요" });
  });

  it("칠할 게 없으면 같은 객체를 돌려준다", () => {
    const records = { "new-2": { heart: true } };
    expect(withBrandHearts(records, boothBrand, new Set())).toBe(records);
    expect(withBrandHearts(records, boothBrand, new Set(["ex-B"]))).toBe(records);
  });

  it("대표 브랜드가 없는 부스는 칠하지 않는다", () => {
    expect(isShownHearted(undefined, null, new Set(["ex-A"]))).toBe(false);
    expect(isShownHearted(undefined, "ex-A", new Set(["ex-A"]))).toBe(true);
    expect(isShownHearted({ heart: true }, null, new Set())).toBe(true);
  });

  it("브랜드의 하트 부스를 찾는다", () => {
    const records = { "old-1": { heart: true }, "new-1": { heart: false }, "new-2": { heart: true } };
    expect(heartedBoothsOfBrand(records, boothBrand, "ex-A")).toEqual(["old-1"]);
  });
});

describe("하트 빼기에 브랜드 하트까지 빼야 하는지", () => {
  it("브랜드 하트 때문에 칠해진 부스는 브랜드 하트를 뺀다", () => {
    expect(
      needsBrandRemoval({
        boothId: "new-1",
        exhibitorId: "ex-A",
        brandHeartIds: new Set(),
        records: { "old-1": { heart: true } },
        boothBrand,
      }),
    ).toBe(true);
    expect(
      needsBrandRemoval({
        boothId: "new-1",
        exhibitorId: "ex-A",
        brandHeartIds: new Set(["ex-A"]),
        records: {},
        boothBrand,
      }),
    ).toBe(true);
  });

  it("이 부스 하트 하나뿐이면 원래 길(부스 하트만)로 간다", () => {
    expect(
      needsBrandRemoval({
        boothId: "new-1",
        exhibitorId: "ex-A",
        brandHeartIds: new Set(),
        records: { "new-1": { heart: true } },
        boothBrand,
      }),
    ).toBe(false);
  });

  it("대표 브랜드가 없으면 원래 길", () => {
    expect(
      needsBrandRemoval({ boothId: "new-3", exhibitorId: null, brandHeartIds: new Set(["ex-A"]), records: {}, boothBrand }),
    ).toBe(false);
  });
});
