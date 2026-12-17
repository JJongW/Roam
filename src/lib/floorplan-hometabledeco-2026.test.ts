import { describe, expect, it } from "vitest";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { findBoothOverlaps } from "@/lib/floorplan/overlap";
import intake from "../../data/intake/hometabledeco-2026.json";
import exhibition from "../../data/exhibitions/hometabledeco-2026.json";

// C홀: RX가 브랜드에 보낸 배치도 PDF(2026-12-07, C홀 한 장)의 벡터 칸 137개.
// D홀과 SS 통로: 12-17 현장 안내판과 안내 책자 사진을 원근 보정해 읽은 칸 203개 + 7개.
// 근거: docs/decisions/2026-12-10_홈테이블데코페어-배치도-C홀.md, 2026-12-17_홈테이블데코페어-배치도-D홀.md
describe("홈테이블데코페어 2026 도면(코엑스 C홀 + D홀)", () => {
  const fp = FLOORPLANS["hometabledeco-2026"];
  const inHall = (name: string) => {
    const h = fp.halls.find((x) => x.name === name)!;
    return (b: (typeof fp.booths)[number]) =>
      b.x - b.w / 2 >= h.x && b.x + b.w / 2 <= h.x + h.w && b.y - b.h / 2 >= h.y && b.y + b.h / 2 <= h.y + h.h;
  };

  it("C홀 137칸, D홀 203칸, SS 통로 7칸, 번호가 겹치지 않는다", () => {
    const codes = fp.booths.map((b) => b.code);
    expect(codes.filter((c) => /^C[A-L]\d{3}$/.test(c))).toHaveLength(137);
    expect(codes.filter((c) => /^D[A-I]\d{3}$/.test(c))).toHaveLength(203);
    expect(codes.filter((c) => /^SS\d{3}$/.test(c))).toHaveLength(7);
    expect(fp.booths).toHaveLength(347);
    expect(new Set(codes).size).toBe(347);
  });

  it("C홀 장소가 첫 홀이고 D홀이 그 위에 함께 얹힌다", () => {
    expect(VENUE_OF["hometabledeco-2026"]?.id).toBe("coex-hall-c");
    expect(fp.halls.map((h) => h.name)).toEqual(["코엑스 C홀", "코엑스 D홀"]);
    const [c, d] = fp.halls;
    expect(d.y + d.h).toBeLessThan(c.y); // D홀이 C홀 위, 사이에 SS 통로
    expect(d.w / 20).toBe(81);
  });

  it("칸끼리 겹치지 않는다", () => {
    expect(findBoothOverlaps(fp.booths).map((o) => `${o.a}×${o.b}`)).toEqual([]);
  });

  it("C홀 칸은 C홀 벽 안, D홀 칸은 D홀 벽 안에 있다", () => {
    expect(fp.booths.filter((b) => b.code.startsWith("C") && !inHall("코엑스 C홀")(b)).map((b) => b.code)).toEqual([]);
    expect(fp.booths.filter((b) => b.code.startsWith("D") && !inHall("코엑스 D홀")(b)).map((b) => b.code)).toEqual([]);
  });

  it("모든 칸과 문이 걷는 영역(두 홀 + SS 통로) 안에 있다", () => {
    const inside = (x: number, y: number) =>
      (fp.interior ?? []).some(
        (r) => x >= r.x - r.w / 2 && x <= r.x + r.w / 2 && y >= r.y - r.h / 2 && y <= r.y + r.h / 2,
      );
    expect(fp.booths.filter((b) => !inside(b.x, b.y)).map((b) => b.code)).toEqual([]);
    expect((fp.gates ?? []).filter((g) => !inside(g.x, g.y)).map((g) => g.id)).toEqual([]);
  });

  it("SS 통로가 D홀 아래 벽에서 C홀 위 벽까지 이어져 두 홀이 한 판이다", () => {
    const [c, d] = fp.halls;
    expect(fp.passages).toHaveLength(1);
    const p = fp.passages![0];
    expect(p.y - p.h / 2).toBe(d.y + d.h);
    expect(p.y + p.h / 2).toBe(c.y);
    for (const code of ["SS150", "SS130", "SS124", "SS123", "SS122", "SS120", "SS100"]) {
      const b = fp.booths.find((x) => x.code === code)!;
      expect(b.x - b.w / 2, code).toBeGreaterThanOrEqual(p.x - p.w / 2);
      expect(b.x + b.w / 2, code).toBeLessThanOrEqual(p.x + p.w / 2);
    }
  });

  it("D홀 출입구 둘(안내판 오른쪽 벽 표시)이 C홀 문과 함께 있다", () => {
    const ids = (fp.gates ?? []).map((g) => g.id);
    expect(ids).toEqual(expect.arrayContaining(["c34-in", "c12-in", "d-upper-in", "d-lower-in"]));
  });

  it("3 x 3m 표준 칸이 1m = 20 축척에서 3m 안팎으로 떨어진다", () => {
    for (const code of ["CG160", "CI104", "CH121", "CL111", "DB133", "DD129", "DF131", "DI153"]) {
      const b = fp.booths.find((x) => x.code === code)!;
      expect(b.w / 20, code).toBeCloseTo(3, 0);
      expect(b.h / 20, code).toBeCloseTo(3, 0);
    }
  });

  it("인입 파일의 모든 부스가 도면에 있고, 이름 없는 칸만 인입 파일에서 빠진다", () => {
    const codes = new Set(fp.booths.map((b) => b.code));
    const inIntake = new Set(intake.booths.map((b) => b.code));
    expect(intake.booths.filter((b) => !codes.has(b.code)).map((b) => b.code)).toEqual([]);
    // 안내판에 번호만 있고 브랜드 이름을 아직 못 읽은 칸(결정 문서 "부족한 곳")
    expect([...codes].filter((c) => !inIntake.has(c)).sort()).toEqual(
      [
        "DD109", "DD113", "DD124", "DE143", "DF100", "DF112", "DF128", "DF132",
        "DG103", "DG117", "DG119", "DG129", "DH148", "DH150", "DI152", "SS150",
      ].sort(),
    );
  });

  it("행사 행의 지도 크기가 도면과 같다", () => {
    expect([exhibition.mapWidth, exhibition.mapHeight]).toEqual([fp.width, fp.height]);
  });
});
