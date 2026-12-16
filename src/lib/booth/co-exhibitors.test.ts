import { describe, expect, it } from "vitest";
import { coExhibitorNames, isNameVariant } from "./co-exhibitors";

describe("coExhibitorNames", () => {
  it("같은 브랜드의 영문 이름은 함께 나온 브랜드가 아니다(공예트렌드페어 A009)", () => {
    expect(coExhibitorNames(["Subeen Oh (Polskinter)"], { name: "오수빈 (폴스킨터)", company: "" })).toEqual([]);
    expect(coExhibitorNames(["Jeong jieun"], { name: "정지은" })).toEqual([]);
  });

  it("한글 이름 변형과 띄어쓰기, 줄임말, 순서만 바뀐 이름을 뺀다", () => {
    expect(coExhibitorNames(["빌리빈밀림 BILLYBEANMILLIM", "빌리빈밀림"], { name: "빌리빈밀림" })).toEqual([]);
    expect(coExhibitorNames(["스튜디오 시소"], { name: "Studio Siso" })).toEqual([]);
    expect(coExhibitorNames(["종이배문고"], { name: "종이배 문고" })).toEqual([]);
    expect(coExhibitorNames(["홍익대학교 시각디자인과"], { name: "홍익대 시각디자인과" })).toEqual([]);
    expect(coExhibitorNames(["박지민, 정채빈"], { name: "정채빈, 박지민" })).toEqual([]);
    expect(coExhibitorNames(["딜레탕티즘", "쎄르페"], { name: "딜레탕티즘&쎄르페" })).toEqual([]);
    expect(coExhibitorNames(["큐 Qu Draws"], { name: "Qu Draws 큐" })).toEqual([]);
    expect(coExhibitorNames(["긴"], { name: "긴kin" })).toEqual([]);
  });

  it("대표 브랜드의 상호, 다른 이름과 같으면 뺀다", () => {
    expect(
      coExhibitorNames(["엔젤스튜디오"], { name: "수호", company: "수호", brandNames: ["수호", "엔젤스튜디오"] }),
    ).toEqual([]);
    // 브랜드 연결이 없으면 판단할 근거가 없어 그대로 보인다.
    expect(coExhibitorNames(["엔젤스튜디오"], { name: "수호", company: "수호" })).toEqual(["엔젤스튜디오"]);
  });

  it("나라관, 공동 부스의 다른 브랜드는 남긴다", () => {
    expect(coExhibitorNames(["소백", "오더매터", "ECLAT SOBACK ORDER MATTER"], { name: "에클랏 코리아" })).toEqual([
      "소백",
      "오더매터",
    ]);
    expect(
      coExhibitorNames(["INDORISAKTI", "CV. PANDANUS INTERNUSA"], { name: "Ministry of Trade of Republic of Indonesia" }),
    ).toEqual(["INDORISAKTI", "CV. PANDANUS INTERNUSA"]);
  });

  it("빈 값, 겹친 이름은 한 번만", () => {
    expect(coExhibitorNames(undefined, { name: "a" })).toEqual([]);
    expect(coExhibitorNames(["", "  "], { name: "a" })).toEqual([]);
    expect(coExhibitorNames(["소백", "소 백"], { name: "에클랏 코리아" })).toEqual(["소백"]);
  });
});

describe("isNameVariant", () => {
  it("비교할 이름이 없으면 변형으로 보지 않는다", () => {
    expect(isNameVariant("소백", [null, ""])).toBe(false);
  });
});
