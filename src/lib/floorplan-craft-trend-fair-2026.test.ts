import { describe, expect, it } from "vitest";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { findBoothOverlaps } from "@/lib/floorplan/overlap";
import intake from "../../data/intake/craft-trend-fair-2026.json";
import brands from "../../data/brands/craft-trend-fair-2026.json";
import exhibition from "../../data/exhibitions/craft-trend-fair-2026.json";

// 공식 홈페이지 부스 배치도(crafttrendfair.co.kr/img/floorplan_list_1207@3x.jpg)의 칸을 색 영역으로 재고,
// 번호는 글자 인식으로 붙인 뒤 참가사 306곳의 부스 번호와 맞췄다(docs/decisions/2026-12-16_공예트렌드페어-2026-인입.md).
describe("2026 공예트렌드페어 도면(코엑스 A홀)", () => {
  const fp = FLOORPLANS["craft-trend-fair-2026"];
  const exhibitors = intake.booths.filter((b) => b.kind === "exhibitor");
  const facilities = intake.booths.filter((b) => b.kind === "facility");

  it("배치도 칸 322개 = 참가사 306 + 행사 공간 12 + 주인 없는 칸 4, 번호가 겹치지 않는다", () => {
    expect(fp.booths).toHaveLength(322);
    expect(new Set(fp.booths.map((b) => b.code)).size).toBe(322);
    expect(fp.booths.every((b) => /^[A-G]\d{3}$/.test(b.code))).toBe(true);
    expect(exhibitors).toHaveLength(306);
    expect(facilities).toHaveLength(12);
    const inIntake = new Set(intake.booths.map((b) => b.code));
    expect(fp.booths.filter((b) => !inIntake.has(b.code)).map((b) => b.code)).toEqual(["A051", "B060", "C011", "F011"]);
  });

  it("코엑스 A홀 위에 얹히고 남쪽 출입구 둘이 있다", () => {
    expect(VENUE_OF["craft-trend-fair-2026"]?.id).toBe("coex-hall-a");
    expect(fp.halls).toHaveLength(1);
    expect(fp.gates?.map((g) => g.label)).toEqual(["주출입구 A3-A4", "주출입구 A1-A2"]);
  });

  it("칸끼리 겹치지 않는다", () => {
    expect(findBoothOverlaps(fp.booths).map((o) => `${o.a}×${o.b}`)).toEqual([]);
  });

  it("모든 칸이 홀 벽 안에 있다", () => {
    const h = fp.halls[0];
    const out = fp.booths.filter(
      (b) => b.x - b.w / 2 < h.x || b.x + b.w / 2 > h.x + h.w || b.y - b.h / 2 < h.y || b.y + b.h / 2 > h.y + h.h,
    );
    expect(out.map((b) => b.code)).toEqual([]);
  });

  it("표준 칸이 1m = 20 축척에서 3m 안팎으로 떨어진다", () => {
    // 배치도는 칸 사이에 흰 틈을 그려 칸 하나가 2.8m쯤으로 재진다. F019~F031 줄은 도면에서도 가로가 좁다(2.35m).
    for (const code of ["A032", "B062", "D013", "E011"]) {
      const b = fp.booths.find((x) => x.code === code)!;
      expect(b.w / 20).toBeCloseTo(3, 0);
      expect(b.h / 20).toBeCloseTo(3, 0);
    }
  });

  it("인입 파일의 모든 부스가 도면에 있다", () => {
    const codes = new Set(fp.booths.map((b) => b.code));
    expect(intake.booths.filter((b) => !codes.has(b.code)).map((b) => b.code)).toEqual([]);
  });

  it("참가사 부스와 브랜드 파일이 일대일이다(같은 이름, 같은 인스타)", () => {
    expect(brands.brands).toHaveLength(exhibitors.length);
    const byName = new Map(brands.brands.map((b) => [b.name, b]));
    expect(byName.size).toBe(brands.brands.length);
    for (const booth of exhibitors) {
      const brand = byName.get(booth.name);
      expect(brand, booth.code).toBeDefined();
      expect(brand!.instagramUrl).toBe(booth.instagramUrl);
    }
  });

  it("행사 행의 지도 크기가 도면과 같다", () => {
    expect([exhibition.mapWidth, exhibition.mapHeight]).toEqual([fp.width, fp.height]);
  });
});
