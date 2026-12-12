import { describe, expect, it } from "vitest";
import { facilityAnswer } from "./facility-answer";
import { romi } from "@/lib/copy/v1";
import { routePathTo } from "./guide";
import type { Floorplan } from "@/lib/floorplans";

// 7-05(Figma 3003:11377): "카페는 A홀, ‘하루종이’ 옆이에요" / "지도에 표시해 뒀어요." iOS RomiAsk.facility와 같은 규칙.
const fp = (halls: Floorplan["halls"]): Floorplan => ({
  width: 400,
  height: 200,
  halls,
  decor: [],
  booths: [
    { code: "A1", x: 40, y: 40, w: 20, h: 20 },
    { code: "A2", x: 80, y: 40, w: 20, h: 20 },
    { code: "C1", x: 120, y: 40, w: 20, h: 20 },
    { code: "B1", x: 300, y: 40, w: 20, h: 20 },
  ],
});
const booths = [
  { id: "a1", name: "하루종이", code: "A1" },
  { id: "a2", name: "바다실", code: "A2" },
  { id: "cafe", name: "카페", code: "C1", kind: "facility" },
  { id: "b1", name: "꽃잠", code: "B1" },
];
const copy = { near: romi.facilityNear, count: romi.facilityCount };

describe("7-05 편의시설 답", () => {
  it("홀이 여럿이면 홀 이름과 가장 가까운 이름 있는 부스를 말한다", () => {
    const a = facilityAnswer({
      title: "카페",
      floorplan: fp([
        { name: "Hall A", x: 0, y: 0, w: 200, h: 200 },
        { name: "Hall B", x: 200, y: 0, w: 200, h: 200 },
      ]),
      booths,
      points: [],
      boothIds: ["cafe"],
      hall: null,
      copy,
    });
    expect(a?.title).toBe("카페는 A홀, ‘바다실’ 옆이에요");
    expect(a?.body).toBe("지도에 표시해 뒀어요.");
    expect(a?.goal.boothId).toBe("cafe");
  });

  it("홀이 하나면 홀 이름 없이 옆 부스만", () => {
    const a = facilityAnswer({
      title: "카페",
      floorplan: fp([{ name: "6홀", x: 0, y: 0, w: 400, h: 200 }]),
      booths,
      points: [],
      boothIds: ["cafe"],
      hall: null,
      copy,
    });
    expect(a?.title).toBe("카페는 ‘바다실’ 옆이에요");
  });

  it("보고 있는 홀 안 것을 먼저 세고, 여러 곳이면 수를 말한다", () => {
    const plan = fp([
      { name: "Hall A", x: 0, y: 0, w: 200, h: 200 },
      { name: "Hall B", x: 200, y: 0, w: 200, h: 200 },
    ]);
    const pts = [
      { x: 10, y: 150 },
      { x: 190, y: 150 },
      { x: 390, y: 150 },
    ];
    const inA = facilityAnswer({
      title: "화장실",
      floorplan: plan,
      booths,
      points: pts,
      boothIds: [],
      hall: "Hall A",
      copy,
    });
    expect(inA?.count).toBe(2);
    expect(inA?.body).toBe("지도에 2곳 표시해 뒀어요.");
    const inB = facilityAnswer({
      title: "화장실",
      floorplan: plan,
      booths,
      points: pts,
      boothIds: [],
      hall: "Hall B",
      copy,
    });
    expect(inB?.count).toBe(1);
    expect(inB?.title).toBe("화장실은 B홀, ‘꽃잠’ 옆이에요");
  });

  it("알려 주신 지금 자리가 있으면 같이 가요는 가장 가까운 곳으로", () => {
    const plan = fp([{ name: "6홀", x: 0, y: 0, w: 400, h: 200 }]);
    const pts = [
      { x: 10, y: 150 },
      { x: 390, y: 150 },
    ];
    const a = facilityAnswer({
      title: "화장실",
      floorplan: plan,
      booths,
      points: pts,
      boothIds: [],
      hall: null,
      from: { x: 300, y: 40 },
      copy,
    });
    expect(a?.goal.point).toEqual({ x: 390, y: 150 });
  });

  // 12-12 Ted: 로미에게 물으면 지도가 그 자리로 간다. 상자는 iOS RomiAsk.facility와 같은 수.
  it("지도가 다가갈 상자는 답에 든 자리 전부를 담는다(iOS 80, 좌우 80, 위아래 120)", () => {
    const plan = fp([
      { name: "Hall A", x: 0, y: 0, w: 200, h: 200 },
      { name: "Hall B", x: 200, y: 0, w: 200, h: 200 },
    ]);
    const a = facilityAnswer({
      title: "화장실",
      floorplan: plan,
      booths,
      points: [
        { x: 10, y: 150 },
        { x: 190, y: 150 },
        { x: 390, y: 150 },
      ],
      boothIds: [],
      hall: "Hall A",
      copy,
    });
    // Hall A 안 두 곳만(B홀 것은 답에 없어 상자에도 없다).
    expect(a?.focus).toEqual({ x: 10 - 120, y: 150 - 160, w: 180 + 240, h: 320 });
    expect(a?.hall).toBe("Hall A");
  });

  it("한 곳이면 그 자리를 가운데 둔 상자", () => {
    const a = facilityAnswer({
      title: "화장실",
      floorplan: fp([{ name: "6홀", x: 0, y: 0, w: 400, h: 200 }]),
      booths,
      points: [{ x: 200, y: 100 }],
      boothIds: [],
      hall: null,
      copy,
    });
    const f = a!.focus;
    expect(f.x + f.w / 2).toBe(200);
    expect(f.y + f.h / 2).toBe(100);
    expect(f).toMatchObject({ w: 240, h: 320 });
  });

  it("자리가 하나도 없으면 답하지 않는다(지어내지 않는다)", () => {
    expect(
      facilityAnswer({
        title: "카페",
        floorplan: fp([]),
        booths,
        points: [],
        boothIds: [],
        hall: null,
        copy,
      }),
    ).toBeNull();
  });

  it("옆 부스도 홀도 모르면 표시했다고만 말한다", () => {
    expect(romi.facilityNear("카페")).toBe("카페를 지도에 표시해 뒀어요");
    expect(romi.facilityNear("화장실")).toBe("화장실을 지도에 표시해 뒀어요");
  });
});

describe("편의시설로 가는 선(같이 가요)", () => {
  it("점 목적지도 통로 선을 긋는다", () => {
    const plan: Floorplan = {
      ...fp([{ name: "6홀", x: 0, y: 0, w: 400, h: 200 }]),
      decor: [{ type: "entrance", x: 0, y: 100, text: "출입구", dir: "left" }],
    };
    const path = routePathTo(plan, "B1", { x: 200, y: 150, w: 4, h: 4 });
    expect(path && path.length).toBeGreaterThanOrEqual(2);
  });
});
