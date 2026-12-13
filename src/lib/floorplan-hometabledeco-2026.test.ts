import { describe, expect, it } from "vitest";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { findBoothOverlaps } from "@/lib/floorplan/overlap";
import intake from "../../data/intake/hometabledeco-2026.json";
import exhibition from "../../data/exhibitions/hometabledeco-2026.json";

// RX가 브랜드에 보낸 배치도 PDF(2026-12-07 작성, C홀 한 장)의 칸을 벡터로 읽었다. 번호 붙은 칸 137개.
// D홀 배치도는 아직 없다(docs/decisions/2026-12-10_홈테이블데코페어-배치도-C홀.md).
describe("홈테이블데코페어 2026 도면(코엑스 C홀)", () => {
  const fp = FLOORPLANS["hometabledeco-2026"];

  it("배치도의 C홀 칸 137개, 번호가 겹치지 않는다", () => {
    expect(fp.booths).toHaveLength(137);
    expect(new Set(fp.booths.map((b) => b.code)).size).toBe(137);
    expect(fp.booths.every((b) => /^C[A-L]\d{3}$/.test(b.code))).toBe(true);
  });

  it("코엑스 C홀 위에 얹히고 출입구가 있다", () => {
    expect(VENUE_OF["hometabledeco-2026"]?.id).toBe("coex-hall-c");
    expect(fp.halls).toHaveLength(1);
    expect(fp.gates?.length).toBeGreaterThan(0);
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

  it("3 x 3m 표준 칸이 1m = 20 축척에서 3m 안팎으로 떨어진다", () => {
    // 배치도 칸 하나(CK111 등 2.5 x 3m 줄은 빼고)는 가로 60, 세로 60~62 단위여야 한다.
    for (const code of ["CG160", "CI104", "CH121", "CL111"]) {
      const b = fp.booths.find((x) => x.code === code)!;
      expect(b.w / 20).toBeCloseTo(3, 0);
      expect(b.h / 20).toBeCloseTo(3, 0);
    }
  });

  it("인입 파일의 모든 부스가 도면에 있고, 도면의 모든 칸이 인입 파일에 있다", () => {
    const codes = new Set(fp.booths.map((b) => b.code));
    const inIntake = new Set(intake.booths.map((b) => b.code));
    expect(intake.booths.filter((b) => !codes.has(b.code)).map((b) => b.code)).toEqual([]);
    expect([...codes].filter((c) => !inIntake.has(c))).toEqual([]);
  });

  it("행사 행의 지도 크기가 도면과 같다", () => {
    expect([exhibition.mapWidth, exhibition.mapHeight]).toEqual([fp.width, fp.height]);
  });
});
