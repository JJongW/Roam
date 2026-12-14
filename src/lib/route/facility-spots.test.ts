import { describe, expect, it } from "vitest";
import { facilitySpots, walkMinutes } from "./facility-spots";
import { label } from "@/lib/copy/v1";
import type { Floorplan } from "@/lib/floorplans";

// UI 27-08 A(12-12 Ted) 편의시설 칩 카드. iOS FacilitySpots.list(PR #317)와 같은 규칙.
const plan = (halls: Floorplan["halls"]): Floorplan => ({
  width: 400,
  height: 200,
  halls,
  decor: [],
  booths: [{ code: "A1", x: 40, y: 40, w: 20, h: 20 }],
});
const two = plan([
  { name: "Hall A", x: 0, y: 0, w: 200, h: 200 },
  { name: "Hall B", x: 200, y: 0, w: 200, h: 200 },
]);
const wc = [
  { x: 180, y: 100 },
  { x: 20, y: 100 },
  { x: 390, y: 100 },
];

describe("27-08 A 편의시설 카드 목록", () => {
  it("보고 있는 홀 안 것만, 출입구에서 가까운 순", () => {
    const s = facilitySpots({
      floorplan: two,
      booths: [],
      points: wc,
      boothIds: [],
      entrances: [{ x: 0, y: 100 }],
      hall: "Hall A",
      unitsPerMeter: 20,
    });
    expect(s.map((x) => x.point.x)).toEqual([20, 180]);
    expect(s[0].hallName).toBe("A홀");
    // 20 단위 = 1m → 1분(최소)
    expect(s[0].walkMinutes).toBe(1);
  });

  it("축척이 없으면 분을 비운다(숫자를 지어내지 않는다)", () => {
    const s = facilitySpots({
      floorplan: two,
      booths: [],
      points: wc,
      boothIds: [],
      entrances: [{ x: 0, y: 100 }],
      hall: null,
      unitsPerMeter: null,
    });
    expect(s.every((x) => x.walkMinutes === undefined)).toBe(true);
    expect(label.facilitySub(s[0].hallName, s[0].walkMinutes)).toBe("A홀");
  });

  it("출입구가 여럿이면 시설에 가장 가까운 출입구 하나를 기준으로", () => {
    const s = facilitySpots({
      floorplan: two,
      booths: [],
      points: wc,
      boothIds: [],
      entrances: [
        { x: 0, y: 0 },
        { x: 400, y: 100 },
      ],
      hall: null,
      unitsPerMeter: 20,
    });
    expect(s[0].point.x).toBe(390);
  });

  it("알려 주신 자리가 있으면 그 자리에서 가까운 순, 걸음 분은 빼고 홀만", () => {
    const s = facilitySpots({
      floorplan: two,
      booths: [],
      points: wc,
      boothIds: [],
      entrances: [{ x: 0, y: 100 }],
      hall: null,
      from: { x: 380, y: 100 },
      unitsPerMeter: 20,
    });
    expect(s[0].point.x).toBe(390);
    expect(s[0].walkMinutes).toBeUndefined();
    expect(s[0].hallName).toBe("B홀");
  });

  it("편의시설 부스 칸은 칸 가운데", () => {
    const s = facilitySpots({
      floorplan: plan([{ name: "6홀", x: 0, y: 0, w: 400, h: 200 }]),
      booths: [{ id: "cafe", code: "A1" }],
      points: [],
      boothIds: ["cafe"],
      entrances: [],
      hall: null,
    });
    expect(s).toEqual([
      {
        point: { x: 50, y: 50 },
        boothId: "cafe",
        hall: "6홀",
        hallName: undefined,
        walkMinutes: undefined,
      },
    ]);
  });
});

describe("카드 아래 줄", () => {
  it("홀과 걸음 분", () => {
    expect(label.facilitySub("A홀", 2)).toBe("A홀, 출입구에서 걸어서 2분쯤");
    expect(label.facilitySub(undefined, 2)).toBe("출입구에서 걸어서 2분쯤");
    expect(label.facilitySub(undefined, undefined)).toBeUndefined();
  });
  it("걸음 분: 선 m × 1.3 ÷ 1.2m/s ÷ 60 올림, 최소 1분(iOS와 같음)", () => {
    expect(
      walkMinutes(
        [
          { x: 0, y: 0 },
          { x: 2000, y: 0 },
        ],
        20,
      ),
    ).toBe(2);
    expect(
      walkMinutes(
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        null,
      ),
    ).toBeUndefined();
  });
});
