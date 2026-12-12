// 7-05 편의시설 답(Figma 3003:11377). 순수 함수. iOS `RomiAsk.facility`를 옮겼다.
//
// - 편의시설 자리는 두 군데서 모은다: 배치도 표식(화장실, 출입구)과 편의시설 부스 칸(카페, 식당처럼 이름으로 가름).
// - 보고 있는 홀 안 것을 먼저, 없으면 전체에서. 첫 자리 옆에서 가장 가까운 이름 있는 부스를 붙인다.
// - "같이 가요"의 목적지: 사용자가 알려 준 지금 자리(방금 도착한 부스)가 있으면 그 자리에서 가장 가까운 곳,
//   없으면 답에 처음 나온 곳. 위치를 추적하지 않는다(11-11).
// 지도를 옮기는 일은 여기서 하지 않는다. 지도는 사용자가 "같이 가요"를 눌렀을 때만 움직인다(11-27).
import type { Floorplan } from "@/lib/floorplans";
import type { RoutePt } from "@/lib/aisle-route";
import { shortHallName } from "@/lib/floorplan/hall-of";

export interface FacilitySpot {
  /** 배치도 좌표(칸 가운데 또는 표식 자리). */
  point: RoutePt;
  /** 편의시설 부스 칸이면 그 부스 id(길 안내 목적지 칸). 표식이면 없음. */
  boothId?: string;
  /** 이 자리가 든 배치도 홀 이름. */
  hall?: string;
}

export interface FacilityAnswer {
  title: string;
  body: string;
  /** "같이 가요" 목적지. */
  goal: FacilitySpot;
  /** 답에 든 자리 수(홀 안에 있으면 그 홀 것만). */
  count: number;
}

interface BoothLike {
  id: string;
  kind?: string;
  name: string;
  code?: string;
}

function hallAt(fp: Floorplan, p: RoutePt): string | undefined {
  return fp.halls.find(
    (h) => p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h,
  )?.name;
}

const d2 = (a: RoutePt, b: RoutePt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/**
 * @param points 이 편의시설의 표식 자리(화장실 wc, 출입구 entrance).
 * @param boothIds 이 편의시설로 갈린 편의시설 부스 칸 id.
 * @param hall 지금 보고 있는 홀 이름(전체면 null).
 * @param from 사용자가 알려 준 지금 자리(방금 도착한 부스 칸 가운데).
 * @param copy 문장 만들기(화면 문구는 copy/v1.ts 한 곳).
 */
export function facilityAnswer(args: {
  title: string;
  floorplan: Floorplan;
  booths: BoothLike[];
  points: RoutePt[];
  boothIds: string[];
  hall: string | null;
  from?: RoutePt;
  copy: {
    near: (facility: string, hall?: string, near?: string) => string;
    count: (n: number) => string;
  };
}): FacilityAnswer | null {
  const { floorplan: fp, booths, title, hall, from, copy } = args;
  const cellById = new Map<string, RoutePt>();
  for (const b of booths) {
    if (!b.code) continue;
    const c = fp.booths.find((x) => x.code === b.code);
    if (c) cellById.set(b.id, { x: c.x + c.w / 2, y: c.y + c.h / 2 });
  }
  const spots: FacilitySpot[] = [
    ...args.points.map((p) => ({
      point: { x: p.x, y: p.y },
      hall: hallAt(fp, p),
    })),
    ...args.boothIds.flatMap((id) => {
      const p = cellById.get(id);
      return p ? [{ point: p, boothId: id, hall: hallAt(fp, p) }] : [];
    }),
  ];
  if (!spots.length) return null;
  const inHall = hall ? spots.filter((s) => s.hall === hall) : [];
  const pool = inHall.length ? inHall : spots;
  const first = pool[0];
  const goal = from
    ? pool.reduce((a, b) => (d2(b.point, from) < d2(a.point, from) ? b : a))
    : first;

  // 옆 부스: 이름 있는 일반 부스 가운데 첫 자리에서 가장 가까운 곳.
  let near: string | undefined;
  let best = Infinity;
  for (const b of booths) {
    if (b.kind === "facility" || !b.name?.trim()) continue;
    const p = cellById.get(b.id);
    if (!p) continue;
    const d = d2(p, first.point);
    if (d < best) {
      best = d;
      near = b.name;
    }
  }
  const hallName =
    fp.halls.length > 1 && first.hall ? shortHallName(first.hall) : undefined;
  return {
    title: copy.near(title, hallName, near),
    body: copy.count(pool.length),
    goal,
    count: pool.length,
  };
}
