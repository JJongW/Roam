import { describe, expect, it } from "vitest";
import { AMENITIES } from "./v1";

const kindOf = (name: string) =>
  AMENITIES.filter((a) => a.match.test(name)).map((a) => a.id);

// iOS FairMapModel.amenity(forName:)과 같은 규칙(Roam-ios #316, 12-11 Ted).
describe("편의시설 이름으로 칩 가르기", () => {
  it("F&B는 식당으로 보지 않는다(새해 준비상점 N.27 FNB 칸은 카페)", () => {
    expect(kindOf("F&B")).toEqual([]);
    expect(kindOf("FNB")).toEqual([]);
  });
  it("카페, 식당 이름은 그대로 가른다", () => {
    expect(kindOf("Cafe 빈브라더스")).toContain("cafe");
    expect(kindOf("푸드코트")).toEqual(["restaurant"]);
  });
});
