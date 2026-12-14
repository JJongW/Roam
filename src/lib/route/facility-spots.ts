// UI 27-08 A(12-12 Ted) 편의시설 칩 카드에 하나씩 보일 곳. 순수 함수. iOS `FacilitySpots.list`(PR #317)를 옮겼다.
//
// - 칩을 누르면 그 시설 표식(화장실, 출입구)과 편의시설 부스 칸을 모아, 보고 있는 홀 안 것을 먼저(없으면 전체),
//   출발점에서 가까운 순으로 늘어놓는다. 카드는 이 순서대로 "1 / N"으로 하나씩 넘긴다.
// - 출발점(iOS와 같은 기준):
//   1. 다녀왔어요로 알려 주신 자리(방금 도착한 부스)가 있으면 그 자리.
//   2. 없으면 출입구. 보고 있는 홀 안 출입구가 있으면 그 가운데서, 없으면 모든 출입구 가운데서 고른다.
//      출입구가 여럿이면 그 시설들 가운데 가장 가까운 것까지의 거리가 가장 짧은 출입구 하나를 쓴다.
//      사람이 어느 문으로 들어왔는지 모르고(위치를 추적하지 않는다, 11-11) 가장 짧게 말하는 쪽을 고른 것이다.
//   3. 출입구도 없으면 도면 순서 그대로.
// - "걸어서 N분쯤"은 도면 축척(장소 unitsPerMeter)이 있을 때만, 출입구에서 시설까지 곧게 잰 거리로 낸다
//   (iOS `RouteGuide.walkMinutes`와 같은 계산: 선 m × 1.3 ÷ 1.2 m/s ÷ 60을 올림, 최소 1분).
//   축척이 없으면 분을 지어내지 않고 홀 이름만 남긴다.
// - 웹은 걸음 말을 출입구에서 잰 때만 쓴다(12-12 브랜드 검토: "걸어서 N분쯤"만 따로 쓰지 않는다). 알려 주신 자리에서
//   가까운 순으로 늘어놓은 때는 분을 빼고 홀 이름만 둔다. iOS는 이때 "걸어서 N분쯤"을 쓴다(헤더 보고 대상).
// 지도를 옮기는 일은 여기서 하지 않는다(지도는 사용자가 "길 안내"를 눌렀을 때만 움직인다, 11-27).
import type { Floorplan } from "@/lib/floorplans";
import type { RoutePt } from "@/lib/aisle-route";
import { shortHallName } from "@/lib/floorplan/hall-of";

export interface FacilityCardSpot {
  /** 배치도 좌표(칸 가운데 또는 표식 자리). */
  point: RoutePt;
  /** 편의시설 부스 칸이면 그 부스 id(길 안내 목적지 칸). 표식이면 없음. */
  boothId?: string;
  /** 이 자리가 든 배치도 홀 이름. */
  hall?: string;
  /** 카드에 쓸 짧은 홀 이름("A홀"). 홀이 여럿인 도면에서만. */
  hallName?: string;
  /** 출입구에서 걸어서 몇 분쯤. 축척이 없거나 출발점이 출입구가 아니면 없음. */
  walkMinutes?: number;
}

/** 선 길이를 실제 걸은 거리로 늘리는 배수와 걷는 속도. iOS `RouteGuide.walkDetour`, `walkSpeedMps`와 같은 값. */
const WALK_DETOUR = 1.3;
const WALK_SPEED_MPS = 1.2;

export function walkMinutes(
  path: RoutePt[],
  unitsPerMeter: number | null | undefined,
): number | undefined {
  if (!unitsPerMeter || unitsPerMeter <= 0 || path.length < 2) return undefined;
  let units = 0;
  for (let i = 1; i < path.length; i++)
    units += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  const meters = units / unitsPerMeter;
  return Math.max(1, Math.ceil((meters * WALK_DETOUR) / WALK_SPEED_MPS / 60));
}

function hallAt(fp: Floorplan, p: RoutePt): string | undefined {
  return fp.halls.find(
    (h) => p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h,
  )?.name;
}

const dist = (a: RoutePt, b: RoutePt) => Math.hypot(a.x - b.x, a.y - b.y);

export function facilitySpots(args: {
  floorplan: Floorplan;
  booths: { id: string; code?: string }[];
  /** 이 편의시설의 표식 자리(화장실 wc, 출입구 entrance). */
  points: RoutePt[];
  /** 이 편의시설로 갈린 편의시설 부스 칸 id. */
  boothIds: string[];
  /** 배치도 출입구 표식(출발점 후보). */
  entrances: RoutePt[];
  /** 지금 보고 있는 홀 이름(전체면 null). */
  hall: string | null;
  /** 다녀왔어요로 알려 주신 자리(방금 도착한 부스 칸). */
  from?: RoutePt;
  unitsPerMeter?: number | null;
}): FacilityCardSpot[] {
  const { floorplan: fp, hall, from } = args;
  const multi = fp.halls.length > 1;
  const cellById = new Map<string, RoutePt>();
  for (const b of args.booths) {
    if (!b.code) continue;
    const c = fp.booths.find((x) => x.code === b.code);
    if (c) cellById.set(b.id, { x: c.x + c.w / 2, y: c.y + c.h / 2 });
  }
  const all: FacilityCardSpot[] = [
    ...args.points.map((p) => ({
      point: { x: p.x, y: p.y },
      hall: hallAt(fp, p),
    })),
    ...args.boothIds.flatMap((id) => {
      const p = cellById.get(id);
      return p ? [{ point: p, boothId: id, hall: hallAt(fp, p) }] : [];
    }),
  ];
  if (!all.length) return [];
  const inHall = hall ? all.filter((s) => s.hall === hall) : [];
  const pool = inHall.length ? inHall : all;

  const nearestTo = (o: RoutePt) =>
    Math.min(...pool.map((s) => dist(s.point, o)));
  const hallEntrances = hall
    ? args.entrances.filter((e) => hallAt(fp, e) === hall)
    : [];
  const candidates = hallEntrances.length ? hallEntrances : args.entrances;
  const entrance = candidates.length
    ? candidates.reduce((a, b) => (nearestTo(b) < nearestTo(a) ? b : a))
    : undefined;
  const origin = from ?? entrance;
  const fromEntrance = !from && !!entrance;

  const sorted = origin
    ? [...pool].sort((a, b) => dist(a.point, origin) - dist(b.point, origin))
    : pool;
  return sorted.map((s) => ({
    ...s,
    hallName: multi && s.hall ? shortHallName(s.hall) : undefined,
    walkMinutes:
      fromEntrance && origin
        ? walkMinutes([origin, s.point], args.unitsPerMeter)
        : undefined,
  }));
}
