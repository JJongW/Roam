import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { findBoothOverlaps } from "@/lib/floorplan/overlap";
import intake from "../../data/intake/seoul-illustration-fair-v22.json";
import exhibition from "../../data/exhibitions/seoul-illustration-fair-v22.json";

// 서울일러스트레이션페어 V.22. 오크레오 지도 SVG(3363 x 1637)의 부스 966칸을 값 그대로 옮겼다.
// 오크레오 도면은 C홀을 가로로 늘려 그려(가로 22.2, 세로 19.8 단위/m) 세로 축척을 따로 적고
// 벽 안쪽 면에 맞췄다(docs/decisions/2026-12-16_서일페-V22-배치도.md).
describe("서울일러스트레이션페어 V.22 도면(코엑스 C홀)", () => {
  const fp = FLOORPLANS["seoul-illustration-fair-v22"];

  it("오크레오 칸 966개, 번호가 겹치지 않는다", () => {
    expect(fp.booths).toHaveLength(966);
    expect(new Set(fp.booths.map((b) => b.code)).size).toBe(966);
    expect(fp.booths.every((b) => /^[A-W]\d{2}$/.test(b.code))).toBe(true);
  });

  it("코엑스 C홀 위에 얹히고 출입구와 화장실이 있다", () => {
    expect(VENUE_OF["seoul-illustration-fair-v22"]?.id).toBe("coex-hall-c");
    expect(fp.halls).toHaveLength(1);
    expect(fp.gates?.length).toBeGreaterThan(0);
    expect(fp.decor.filter((d) => d.type === "wc").length).toBeGreaterThan(0);
  });

  it("칸끼리 겹치지 않는다", () => {
    expect(findBoothOverlaps(fp.booths).map((o) => `${o.a}×${o.b}`)).toEqual([]);
  });

  it("모든 칸이 도면 크기 안, 홀 벽 안에 있다", () => {
    const out = fp.booths.filter(
      (b) => b.x - b.w / 2 < 0 || b.x + b.w / 2 > fp.width || b.y - b.h / 2 < 0 || b.y + b.h / 2 > fp.height,
    );
    expect(out.map((b) => b.code)).toEqual([]);
    const h = fp.halls[0];
    const outHall = fp.booths.filter(
      (b) => b.x - b.w / 2 < h.x || b.x + b.w / 2 > h.x + h.w || b.y - b.h / 2 < h.y || b.y + b.h / 2 > h.y + h.h,
    );
    expect(outHall.map((b) => b.code)).toEqual([]);
  });

  it("홀 벽이 오크레오 도면의 벽선(안쪽 면 x 82~3281, y 110.5~1534.5)에 놓인다", () => {
    const h = fp.halls[0];
    expect(h.x).toBe(82);
    expect(h.y).toBe(110.5);
    expect(h.x + h.w).toBeCloseTo(3281, 0);
    expect(h.y + h.h).toBeCloseTo(1534.5, 0);
    expect(h.y + h.h).toBeLessThan(fp.height);
  });

  it("인입 파일의 모든 부스가 도면에 있고, 도면에서 빈 칸은 V05 하나다", () => {
    const codes = new Set(fp.booths.map((b) => b.code));
    expect(intake.booths).toHaveLength(965);
    expect(new Set(intake.booths.map((b) => b.code)).size).toBe(965);
    expect(intake.booths.filter((b) => !codes.has(b.code)).map((b) => b.code)).toEqual([]);
    const inIntake = new Set(intake.booths.map((b) => b.code));
    expect([...codes].filter((c) => !inIntake.has(c))).toEqual(["V05"]);
  });

  it("인입 파일은 오크레오 명단(12-15)의 부스 번호와 이름 그대로다", () => {
    // 명단 원본은 Roam-design 콘텐츠 엔진 폴더에 있다. 레포 밖이라 없으면 이 대조만 건너뛴다.
    let text: string;
    try {
      text = readFileSync(
        join(process.cwd(), "../Roam-design/docs/content/engine/runs/sif-2026-v22/official-participants-booths-2026-12-15.tsv"),
        "utf8",
      );
    } catch {
      return;
    }
    const rows = text.trim().split("\n").slice(1).map((l) => l.split("\t"));
    const listed = new Map(rows.filter((r) => r[2]).map((r) => [r[2], r[1]]));
    expect(listed.size).toBe(965);
    expect(intake.booths.filter((b) => listed.get(b.code) !== b.name).map((b) => b.code)).toEqual([]);
  });

  it("행사 행의 지도 크기가 도면과 같다", () => {
    expect([exhibition.mapWidth, exhibition.mapHeight]).toEqual([fp.width, fp.height]);
    expect([fp.width, fp.height]).toEqual([3363, 1637]);
  });
});
