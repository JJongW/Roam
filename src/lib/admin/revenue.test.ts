import { describe, expect, it } from "vitest";
import { PRICE_ROWS, SALES_STAGES, TAX_CALENDAR } from "./revenue";

// 매뉴얼에서 옮긴 표가 시안 A의 범위를 지키는지(팔지 정하지 않은 상품은 빼고, 지어낸 숫자가 없게).
describe("수익과 B2B 상수", () => {
  it("영업은 매뉴얼 §4-3 일곱 단계", () => {
    expect(SALES_STAGES.map((s) => s.no)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(SALES_STAGES.map((s) => s.label)).toEqual(["컨택", "첫 대화", "원페이저", "조건 합의", "견적", "제작 게재", "결과 리포트"]);
  });

  it("단가표에서 브랜드 카드와 데이터 리포트는 뺐다", () => {
    const names = PRICE_ROWS.map((r) => r.product).join(" ");
    expect(names).not.toMatch(/브랜드 카드|데이터 리포트|스폰서드/);
    expect(PRICE_ROWS).toHaveLength(4);
  });

  it("세무 달력에 5월 종합소득세", () => {
    expect(TAX_CALENDAR.some((r) => r.when === "5월" && r.what.includes("종합소득세"))).toBe(true);
    // 매뉴얼 §5-9 일곱 줄과 §5-3 캠프 끝 한 줄.
    expect(TAX_CALENDAR).toHaveLength(8);
    expect(TAX_CALENDAR.some((r) => r.when === "1월" && r.what.includes("통신판매업 등록면허세"))).toBe(true);
  });

  it("가운뎃점을 쓰지 않는다", () => {
    expect(JSON.stringify([SALES_STAGES, PRICE_ROWS, TAX_CALENDAR])).not.toContain("·");
  });
});
