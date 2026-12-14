// UI 9 길 안내 계산. 순수(iOS `RouteGuide.swift`를 옮겼다).
//
// 결정(11-11): 추적 없음, GPS 없음. 지금 자리는 "근처에 보이는 부스 이름"으로 묻고 선은 한 번만 그린다.
// 헷갈리면 다시 묻는다. 여러 곳을 한 번에 잇지 않고 다음 한 곳씩.
// 선은 부스 칸 사이 통로로만 간다(`guidePath`, iOS와 같은 규칙 2026-12-13). 도착 부스가 있는 홀 바닥 밖은 막는다(벽을 뚫지 않게).
// 기기에서 계산하고 메모리에만 둔다. 길을 못 찾으면 null이고 화면은 자리만 표시한다.
import {
  boxOfRect,
  guideCellSize,
  guidePath,
  MIN_ARRIVAL_WIDTH_M,
  WIDE_AISLE_M,
  type RouteBox,
  type RoutePt,
  type RouteRect,
} from "@/lib/aisle-route";
import type { Floorplan, FloorplanHall } from "@/lib/floorplans";

export interface RouteBooth {
  id: string;
  code?: string;
  name: string;
}

/** 부스 칸(가운데 기준). 배치도에 없으면 undefined. */
export function cellOf(
  fp: Floorplan,
  code: string | undefined,
): RouteRect | undefined {
  if (!code) return undefined;
  const b = fp.booths.find((x) => x.code === code);
  return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : undefined;
}

/** 칸이 들어 있는 배치도 홀(왼쪽 위 기준). */
export function hallOfCell(
  fp: Floorplan,
  c: RouteRect | undefined,
): FloorplanHall | undefined {
  if (!c) return undefined;
  return fp.halls.find(
    (h) => c.x >= h.x && c.x <= h.x + h.w && c.y >= h.y && c.y <= h.y + h.h,
  );
}

function inHall(h: FloorplanHall | undefined, p: RoutePt): boolean {
  return !h || (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h);
}

/** 도착 칸에서 가장 가까운 출입구. 같은 홀 안 출입구를 먼저 본다. */
export function nearestEntrance(fp: Floorplan, to: RouteRect): RoutePt | undefined {
  const decor = fp.decor
    .filter((d) => d.type === "entrance")
    .map((d) => ({ x: d.x, y: d.y }));
  const pts: RoutePt[] = decor.length
    ? decor
    : fp.gates?.length
      ? fp.gates.filter((g) => g.kind === "in").map((g) => ({ x: g.x, y: g.y }))
      : fp.entrance
        ? [fp.entrance]
        : [];
  if (!pts.length) return undefined;
  const hall = hallOfCell(fp, to);
  // 출입구 표식은 벽 바깥에 붙어 있을 수 있어 홀 상자를 조금 넓혀 본다.
  const near = hall
    ? pts.filter((p) =>
        inHall({ ...hall, x: hall.x - 120, y: hall.y - 120, w: hall.w + 240, h: hall.h + 240 }, p),
      )
    : [];
  const pool = near.length ? near : pts;
  const d = (p: RoutePt) => (p.x - to.x) ** 2 + (p.y - to.y) ** 2;
  return pool.reduce((a, b) => (d(b) < d(a) ? b : a));
}

/**
 * 출발 칸에서 도착 칸까지 통로를 따라가는 선(iOS `RouteGuide.path` 와 같은 규칙, 2026-12-13).
 * 4방향 직각, 꺾임 벌점, 구간마다 통로 가운데(폭 6m 이하), 끝은 도착 부스 면 가운데 앞 통로.
 * `fromCode`가 없으면 도착 칸에서 가장 가까운 출입구에서(홀 안쪽으로 곧게 들어간 뒤 꺾는다).
 * `unitsPerMeter`(장소 축척)가 없으면 도착 면 폭은 거르지 않고 가운데 옮기기 상한은 8칸이다(iOS와 같음). 못 그리면 null.
 */
export function routePath(
  fp: Floorplan,
  fromCode: string | undefined,
  toCode: string | undefined,
  unitsPerMeter?: number,
): RoutePt[] | null {
  const to = cellOf(fp, toCode);
  if (!to) return null;
  return routePathTo(fp, fromCode, to, toCode, unitsPerMeter);
}

/**
 * 도착이 부스 칸이 아닐 때(7-05 편의시설 표식처럼 점 하나)도 같은 규칙으로 긋는다. 점은 작은 칸(4)으로 본다
 * (iOS `routeTarget`의 표식 칸과 같음). `toCode`는 도착 칸을 장애물에서 빼는 데만 쓴다.
 */
export function routePathTo(
  fp: Floorplan,
  fromCode: string | undefined,
  to: RouteRect,
  toCode?: string,
  unitsPerMeter?: number,
): RoutePt[] | null {
  const from = cellOf(fp, fromCode);
  const start: RoutePt | undefined = from ?? nearestEntrance(fp, to);
  if (!start) return null;
  const hall = hallOfCell(fp, to);
  // 다른 홀에서 출발하면 홀 하나로 가두지 않는다(건물 안 통로 전체, 없으면 막지 않음).
  const sameHall = !from || hallOfCell(fp, from) === hall;
  const oneHall = hall && sameHall;
  const area: RouteBox = oneHall
    ? { x0: hall.x - 8, y0: hall.y - 8, x1: hall.x + hall.w + 8, y1: hall.y + hall.h + 8 }
    : { x0: 0, y0: 0, x1: fp.width, y1: fp.height };
  const hallShape: RouteBox[] | undefined = oneHall
    ? [{ x0: hall.x, y0: hall.y, x1: hall.x + hall.w, y1: hall.y + hall.h }]
    : fp.interior?.length
      ? fp.interior.map(boxOfRect)
      : undefined;
  const obstacles = fp.booths
    .filter((b) => !oneHall || inHall(hall, b))
    .map((b) => boxOfRect(b));
  const upm = unitsPerMeter && unitsPerMeter > 0 ? unitsPerMeter : undefined;
  return guidePath({
    area,
    obstacles,
    hallShape,
    from: { x: start.x, y: start.y },
    fromRect: from ? boxOfRect(from) : undefined,
    to: { x: to.x, y: to.y },
    toRect: boxOfRect(to),
    cell: guideCellSize(fp.booths.map((b) => Math.min(b.w, b.h)), area),
    minArrivalWidth: upm ? upm * MIN_ARRIVAL_WIDTH_M : undefined,
    wideAisle: upm ? upm * WIDE_AISLE_M : undefined,
  });
}

function segDistance(p: RoutePt, a: RoutePt, b: RoutePt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 9-03 "가는 길에 하트 남긴 'X'도 있어요" — 선 가까이 있는 하트 부스 하나(출발, 도착 제외). */
export function heartedOnTheWay(
  fp: Floorplan,
  path: RoutePt[],
  hearted: RouteBooth[],
  excluding: Set<string>,
): RouteBooth | undefined {
  if (path.length < 2) return undefined;
  const sizes = fp.booths.map((b) => Math.min(b.w, b.h)).filter((n) => n > 0);
  const near = (sizes.length ? Math.min(...sizes) : 40) * 1.2;
  return hearted.find((b) => {
    if (excluding.has(b.id)) return false;
    const c = cellOf(fp, b.code);
    if (!c) return false;
    return path
      .slice(1)
      .some((q, i) => segDistance(c, path[i], q) - Math.max(c.w, c.h) / 2 < near);
  });
}

/** 도착 뒤 다음 한 곳: 같은 홀에서 아직 안 다녀온 하트 부스 중 가장 가까운 곳. 없으면 다른 홀에서. */
export function nextStop(
  fp: Floorplan,
  after: RouteBooth,
  pool: RouteBooth[],
): RouteBooth | undefined {
  const here = cellOf(fp, after.code);
  if (!here) return undefined;
  const hall = hallOfCell(fp, here);
  const placed = pool
    .filter((b) => b.id !== after.id)
    .map((b) => ({ b, c: cellOf(fp, b.code) }))
    .filter((x): x is { b: RouteBooth; c: RouteRect } => !!x.c);
  const same = placed.filter((x) => hallOfCell(fp, x.c) === hall);
  const list = same.length ? same : placed;
  if (!list.length) return undefined;
  const d = (c: RouteRect) => (c.x - here.x) ** 2 + (c.y - here.y) ** 2;
  return list.reduce((a, x) => (d(x.c) < d(a.c) ? x : a)).b;
}

/** 9-01 하트 남긴 곳을 홀별로(배치도 홀 순서, 그 안은 이름 순). 홀을 모르면 맨 뒤 한 묶음. */
export function heartedByHall(
  fp: Floorplan | undefined,
  hearted: RouteBooth[],
): { hall: string | null; booths: RouteBooth[] }[] {
  const byName = (a: RouteBooth, b: RouteBooth) => a.name.localeCompare(b.name, "ko");
  if (!fp) return hearted.length ? [{ hall: null, booths: [...hearted].sort(byName) }] : [];
  const groups = new Map<string | null, RouteBooth[]>();
  for (const b of hearted) {
    const h = hallOfCell(fp, cellOf(fp, b.code))?.name ?? null;
    groups.set(h, [...(groups.get(h) ?? []), b]);
  }
  const order = [...fp.halls.map((h) => h.name), null];
  return order
    .filter((h) => groups.has(h))
    .map((h) => ({ hall: h, booths: groups.get(h)!.sort(byName) }));
}
