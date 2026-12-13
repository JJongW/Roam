// ---------------------------------------------------------------------------
// Aisle-aware route geometry. The walking line must follow the gaps *between*
// booth blocks — never cut straight through a booth rectangle. We rasterise the
// booths into an occupancy grid, then A* between consecutive stops through the
// free (aisle) cells, and finally string-pull the grid path back to a few clean
// segments. Booth rects come from the traced floorplan.
// ---------------------------------------------------------------------------

export interface RouteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface RoutePt {
  x: number;
  y: number;
}

const CELL = 16; // grid resolution (px). Fine enough to keep ~50px aisles open.
// Grow each booth's blocked footprint so the path keeps clear of booth edges
// and runs down the *centre* of the aisle (never tucked behind a booth box).
const MARGIN = 12;

interface Grid {
  cols: number;
  rows: number;
  blocked: Uint8Array;
}

/** Rasterise booth rects into a blocked/free occupancy grid. When `interior`
 *  rects are given, every cell whose centre falls outside their union is also
 *  blocked — this keeps the route inside the building (no piercing walls). */
export function buildGrid(
  rects: RouteRect[],
  width: number,
  height: number,
  interior?: RouteRect[],
): Grid {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const blocked = new Uint8Array(cols * rows);
  if (interior && interior.length) {
    const inside = (px: number, py: number) =>
      interior.some(
        (r) =>
          px >= r.x - r.w / 2 &&
          px <= r.x + r.w / 2 &&
          py >= r.y - r.h / 2 &&
          py <= r.y + r.h / 2,
      );
    for (let cy = 0; cy < rows; cy++) {
      const py = cy * CELL + CELL / 2;
      for (let cx = 0; cx < cols; cx++) {
        if (!inside(cx * CELL + CELL / 2, py)) blocked[cy * cols + cx] = 1;
      }
    }
  }
  for (const b of rects) {
    const x0 = b.x - b.w / 2 - MARGIN;
    const x1 = b.x + b.w / 2 + MARGIN;
    const y0 = b.y - b.h / 2 - MARGIN;
    const y1 = b.y + b.h / 2 + MARGIN;
    const cx0 = Math.max(0, Math.floor((x0 - CELL / 2) / CELL));
    const cx1 = Math.min(cols - 1, Math.ceil((x1 - CELL / 2) / CELL));
    const cy0 = Math.max(0, Math.floor((y0 - CELL / 2) / CELL));
    const cy1 = Math.min(rows - 1, Math.ceil((y1 - CELL / 2) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      const py = cy * CELL + CELL / 2;
      if (py < y0 || py > y1) continue;
      for (let cx = cx0; cx <= cx1; cx++) {
        const px = cx * CELL + CELL / 2;
        if (px < x0 || px > x1) continue;
        blocked[cy * cols + cx] = 1;
      }
    }
  }
  return { cols, rows, blocked };
}

const toCol = (x: number) => Math.round((x - CELL / 2) / CELL);
const toRow = (y: number) => Math.round((y - CELL / 2) / CELL);
const cellCenter = (c: number, r: number): RoutePt => ({
  x: c * CELL + CELL / 2,
  y: r * CELL + CELL / 2,
});

/** Nearest free cell to a world point (spiral search). Returns null if none. */
function snapFree(
  g: Grid,
  x: number,
  y: number,
): { c: number; r: number } | null {
  const c0 = Math.max(0, Math.min(g.cols - 1, toCol(x)));
  const r0 = Math.max(0, Math.min(g.rows - 1, toRow(y)));
  if (!g.blocked[r0 * g.cols + c0]) return { c: c0, r: r0 };
  for (let rad = 1; rad < Math.max(g.cols, g.rows); rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) continue;
        if (!g.blocked[r * g.cols + c]) return { c, r };
      }
    }
  }
  return null;
}

/** 4-connected A* between two free cells. Returns cell-center waypoints. */
function astar(
  g: Grid,
  s: { c: number; r: number },
  t: { c: number; r: number },
): RoutePt[] | null {
  const n = g.cols * g.rows;
  const idx = (c: number, r: number) => r * g.cols + c;
  const open: number[] = [idx(s.c, s.r)];
  const came = new Int32Array(n).fill(-1);
  const gScore = new Float64Array(n).fill(Infinity);
  const fScore = new Float64Array(n).fill(Infinity);
  const inOpen = new Uint8Array(n);
  const start = idx(s.c, s.r);
  const goal = idx(t.c, t.r);
  const h = (i: number) =>
    Math.abs((i % g.cols) - t.c) + Math.abs(Math.floor(i / g.cols) - t.r);
  gScore[start] = 0;
  fScore[start] = h(start);
  inOpen[start] = 1;
  while (open.length) {
    // pop lowest f (linear scan — grids here are small, legs are few).
    let bi = 0;
    for (let k = 1; k < open.length; k++)
      if (fScore[open[k]] < fScore[open[bi]]) bi = k;
    const cur = open[bi];
    open.splice(bi, 1);
    inOpen[cur] = 0;
    if (cur === goal) {
      const path: RoutePt[] = [];
      let p = cur;
      while (p !== -1) {
        path.push(cellCenter(p % g.cols, Math.floor(p / g.cols)));
        p = came[p];
      }
      return path.reverse();
    }
    const cc = cur % g.cols;
    const cr = Math.floor(cur / g.cols);
    const nb = [
      [cc + 1, cr],
      [cc - 1, cr],
      [cc, cr + 1],
      [cc, cr - 1],
    ];
    for (const [nc, nr] of nb) {
      if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
      const ni = idx(nc, nr);
      if (g.blocked[ni] && ni !== goal) continue;
      const tentative = gScore[cur] + 1;
      if (tentative < gScore[ni]) {
        came[ni] = cur;
        gScore[ni] = tentative;
        fScore[ni] = tentative + h(ni);
        if (!inOpen[ni]) {
          open.push(ni);
          inOpen[ni] = 1;
        }
      }
    }
  }
  return null;
}

/**
 * Collapse collinear runs so only the corners remain. The A* path moves on a
 * 4-connected grid, so every segment is already horizontal or vertical — this
 * keeps the route strictly orthogonal (right-angle bends, no diagonals).
 */
function simplify(pts: RoutePt[]): RoutePt[] {
  if (pts.length <= 2) return pts;
  const out: RoutePt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const p = pts[i];
    const c = pts[i + 1];
    const collinear =
      (a.x === p.x && p.x === c.x) || (a.y === p.y && p.y === c.y);
    if (!collinear) out.push(p);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Interior cells of a horizontal/vertical segment are all free (endpoints,
 * which may sit inside a booth, are ignored). */
function segClear(g: Grid, a: RoutePt, b: RoutePt): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist / (CELL / 2)));
  for (let i = 1; i < steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    const c = toCol(x);
    const r = toRow(y);
    if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return false;
    if (g.blocked[r * g.cols + c]) return false;
  }
  return true;
}

/** Replace any diagonal segment (e.g. a booth-center → aisle stub) with an
 * L-shaped right-angle bend so the whole line stays orthogonal. */
function orthogonalize(g: Grid, pts: RoutePt[]): RoutePt[] {
  if (pts.length < 2) return pts;
  const out: RoutePt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    if (a.x !== b.x && a.y !== b.y) {
      const e1 = { x: b.x, y: a.y };
      const e2 = { x: a.x, y: b.y };
      const ok1 = segClear(g, a, e1) && segClear(g, e1, b);
      const ok2 = segClear(g, a, e2) && segClear(g, e2, b);
      out.push(ok1 || !ok2 ? e1 : e2);
    }
    out.push(b);
  }
  return out;
}

/**
 * Full walking polyline through aisles for an ordered list of stops
 * (entrance, booths…, exit). Falls back to a direct segment for any leg the
 * grid can't route. Returns [] when fewer than two stops.
 */
export function aisleRoute(
  stops: RoutePt[],
  rects: RouteRect[],
  width: number,
  height: number,
  interior?: RouteRect[],
): RoutePt[] {
  if (stops.length < 2) return [];
  const g = buildGrid(rects, width, height, interior);
  // Each stop's access point is the nearest aisle cell — we route between those,
  // never into the booth centre. Going to the centre and back would draw an
  // in-and-out spike at every stop (the "tangle"); staying in the aisle and
  // passing the booth avoids it entirely.
  const access = stops.map((s) => snapFree(g, s.x, s.y));
  const poly: RoutePt[] = [stops[0]];
  for (let i = 1; i < stops.length; i++) {
    const a = access[i - 1];
    const b = access[i];
    let leg: RoutePt[] | null = null;
    if (a && b) {
      const grid = astar(g, a, b);
      if (grid) leg = simplify(grid);
    }
    if (leg && leg.length) {
      for (const p of leg) poly.push(p);
    } else {
      poly.push(stops[i]); // fallback: straight (rare)
    }
  }
  poly.push(stops[stops.length - 1]);
  // force strictly orthogonal bends, then collapse near-duplicate points
  const ortho = simplify(orthogonalize(g, poly));
  return ortho.filter(
    (p, i) =>
      i === 0 || Math.hypot(p.x - ortho[i - 1].x, p.y - ortho[i - 1].y) > 1,
  );
}

// ---------------------------------------------------------------------------
// UI 9 길 안내 선(iOS `RouteGuide.path` 와 같은 규칙, Roam-ios #329, 2026-12-13 Ted "선 그리는 거 왜 이러냐").
// 4방향 A*(곧게 한 칸 10, 꺾을 때 +30)로 어느 통로로 갈지 정하고, 꺾이는 점 사이 구간마다 양옆 부스(벽) 사이
// 가운데로 옮긴다(폭 6m 이하일 때. 더 넓은 빈 곳은 부스에서 반 칸만 더 띄운다). 끝은 도착 부스 면 가운데 앞 통로,
// 부스에서 출발하면 출발도 면 가운데 앞. 출입구에서 출발하면 홀 안쪽으로 곧게 들어가 한 칸 반 뒤에 꺾는다.
// 출발과 도착 부스도 막고, 그 부스 바로 바깥 통로 칸 전부를 출발(도착) 후보로 둔다. 근거는 Roam-ios
// docs/decisions/2026-12-13_길-안내-선-직각과-통로-가운데.md, 이 레포 docs/decisions/2026-12-13_웹-길-안내-선-iOS와-맞춤.md.
// 좌표는 도면 단위, 상자는 왼쪽 위 / 오른쪽 아래(x0, y0, x1, y1).
// ---------------------------------------------------------------------------

export interface RouteBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 가운데 기준 칸 → 상자. */
export const boxOfRect = (r: RouteRect): RouteBox => ({
  x0: r.x - r.w / 2,
  y0: r.y - r.h / 2,
  x1: r.x + r.w / 2,
  y1: r.y + r.h / 2,
});

const boxHas = (b: RouteBox, p: RoutePt) => p.x >= b.x0 && p.x < b.x1 && p.y >= b.y0 && p.y < b.y1;
const sameBox = (a: RouteBox, b: RouteBox) => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;

/** 도착 면 앞 통로가 이보다 좁으면 그 면으로 가지 않는다(iOS `minArrivalWidthMeters`, 12-10 Ted 승인). */
export const MIN_ARRIVAL_WIDTH_M = 2;
/** 선을 통로 가운데로 옮기는 통로 폭 상한(iOS `wideAisleMeters`). */
export const WIDE_AISLE_M = 6;
/** 한 번 꺾을 때 더하는 값(곧게 한 칸 = 10). */
export const TURN_PENALTY = 30;

/** 격자 한 칸(iOS `cellSize`): 가장 작은 부스 변의 1/3(최소 4), 큰 도면은 긴 변 220칸까지. */
export function guideCellSize(boothSides: number[], area: RouteBox): number {
  const sides = boothSides.filter((n) => n > 0);
  const smallest = sides.length ? Math.min(...sides) : 40;
  const base = Math.max(4, smallest / 3);
  return Math.max(base, Math.max(area.x1 - area.x0, area.y1 - area.y0) / 220);
}

class MinHeap {
  private items: [number, number][] = [];
  push(priority: number, value: number) {
    const items = this.items;
    items.push([priority, value]);
    let i = items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (items[p][0] <= items[i][0]) break;
      [items[p], items[i]] = [items[i], items[p]];
      i = p;
    }
  }
  pop(): [number, number] | undefined {
    const items = this.items;
    if (!items.length) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && items[l][0] < items[m][0]) m = l;
        if (r < items.length && items[r][0] < items[m][0]) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i], items[m]];
        i = m;
      }
    }
    return top;
  }
}

/** 같은 방향으로 이어지는 점을 지운다(꺾이는 점만). iOS `simplify`. */
function keepCorners(pts: RoutePt[]): RoutePt[] {
  if (pts.length <= 2) return pts;
  const out: RoutePt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) > 0.001) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export interface GuidePathInput {
  /** 격자를 까는 영역(보통 도착 홀을 8 넓힌 상자). */
  area: RouteBox;
  /** 막는 부스 칸(출발, 도착 부스 포함). */
  obstacles: RouteBox[];
  /** 걸을 수 있는 바닥. 칸 가운데가 이 밖이면 막는다. 없으면 영역 전체. */
  hallShape?: RouteBox[];
  /** 출발 점(부스 가운데나 출입구). */
  from: RoutePt;
  /** 출발 부스 칸. 없으면 점(출입구)에서 출발. */
  fromRect?: RouteBox;
  to: RoutePt;
  toRect?: RouteBox;
  cell: number;
  /** 도면 단위로 잰 값. 축척이 없으면 비운다. */
  minArrivalWidth?: number;
  wideAisle?: number;
}

/**
 * 통로를 따라 직각으로 꺾는 선(꺾이는 점만). 모든 구간이 가로나 세로이고 부스(1/4칸 여유)와 바닥 밖을 지나지 않는다.
 * 옮긴 선이 어긋나면 격자 길 그대로 돌려준다. 길이 없으면 null. iOS `RouteGuide.path(in:...)` 를 옮겼다(이어 그리기 `startAt` 은 웹에 없다).
 */
export function guidePath(input: GuidePathInput): RoutePt[] | null {
  const { area, obstacles, hallShape, from: a, fromRect, to: b, toRect, cell, minArrivalWidth } = input;
  const wideAisle = input.wideAisle ?? cell * 8;
  const cols = Math.ceil((area.x1 - area.x0) / cell);
  const rows = Math.ceil((area.y1 - area.y0) / cell);
  if (cols <= 1 || rows <= 1 || cols * rows >= 400_000) return null;
  const blocked = new Uint8Array(cols * rows);
  const idx = (c: number, r: number) => r * cols + c;
  const center = (c: number, r: number): RoutePt => ({
    x: area.x0 + (c + 0.5) * cell,
    y: area.y0 + (r + 0.5) * cell,
  });
  // 부스 칸을 반 칸 넓혀, 칸 가운데가 그 안이면 막는다(선이 칸 가장자리에 붙지 않고 좁은 통로도 열린다).
  const margin = cell * 0.5;
  const span = (o: RouteBox) => ({
    c0: Math.ceil((o.x0 - margin - area.x0) / cell - 0.5),
    c1: Math.floor((o.x1 + margin - area.x0) / cell - 0.5),
    r0: Math.ceil((o.y0 - margin - area.y0) / cell - 0.5),
    r1: Math.floor((o.y1 + margin - area.y0) / cell - 0.5),
  });
  for (const o of obstacles) {
    const sp = span(o);
    const c0 = Math.max(0, sp.c0);
    const c1 = Math.min(cols - 1, sp.c1);
    const r0 = Math.max(0, sp.r0);
    const r1 = Math.min(rows - 1, sp.r1);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) blocked[idx(c, r)] = 1;
  }
  if (hallShape) {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const m = center(c, r);
        if (!hallShape.some((h) => boxHas(h, m))) blocked[idx(c, r)] = 1;
      }
  }
  const cellOfPt = (p: RoutePt): [number, number] => [
    Math.min(cols - 1, Math.max(0, Math.trunc((p.x - area.x0) / cell))),
    Math.min(rows - 1, Math.max(0, Math.trunc((p.y - area.y0) / cell))),
  ];
  /** 막힌 칸이면 가장 가까운 빈 칸으로. */
  const nearestFree = (p: RoutePt): [number, number] | null => {
    const [c, r] = cellOfPt(p);
    if (!blocked[idx(c, r)]) return [c, r];
    for (let radius = 1; radius < Math.max(cols, rows); radius++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dr = -radius; dr <= radius; dr++)
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.abs(dr) !== radius && Math.abs(dc) !== radius) continue;
          const cc = c + dc;
          const rr = r + dr;
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows || blocked[idx(cc, rr)]) continue;
          const m = center(cc, rr);
          const d = Math.hypot(m.x - p.x, m.y - p.y);
          if (d < bestD) {
            bestD = d;
            best = [cc, rr];
          }
        }
      if (best) return best;
      if (radius > 60) break;
    }
    return null;
  };
  /** 부스 `rect` 한 면(0 위, 1 아래, 2 왼쪽, 3 오른쪽) 앞 통로 폭. 그 면 앞 통로 칸마다 재서 가장 넓은 값. */
  const frontWidth = (rect: RouteBox, face: number, cellIdx: number[]): number => {
    const wall =
      hallShape?.find((h) => h.x0 < rect.x1 && rect.x0 < h.x1 && h.y0 < rect.y1 && rect.y0 < h.y1) ?? area;
    let best = 0;
    for (const i of cellIdx) {
      const m = center(i % cols, Math.floor(i / cols));
      let d =
        face === 0 ? rect.y0 - wall.y0 : face === 1 ? wall.y1 - rect.y1 : face === 2 ? rect.x0 - wall.x0 : wall.x1 - rect.x1;
      for (const o of obstacles) {
        if (sameBox(o, rect)) continue;
        if (face === 0 && o.x0 < m.x && m.x < o.x1 && o.y1 <= rect.y0 + 0.5) d = Math.min(d, rect.y0 - o.y1);
        else if (face === 1 && o.x0 < m.x && m.x < o.x1 && o.y0 >= rect.y1 - 0.5) d = Math.min(d, o.y0 - rect.y1);
        else if (face === 2 && o.y0 < m.y && m.y < o.y1 && o.x1 <= rect.x0 + 0.5) d = Math.min(d, rect.x0 - o.x1);
        else if (face === 3 && o.y0 < m.y && m.y < o.y1 && o.x0 >= rect.x1 - 0.5) d = Math.min(d, o.x0 - rect.x1);
      }
      best = Math.max(best, d);
    }
    return best;
  };
  /** 부스 바로 바깥 통로 칸(모서리 빼고). 면 범위 안 칸을 먼저, 좁은 면(`minWidth`)은 뺀다. 없으면 가장 가까운 빈 칸. */
  const ends = (p: RoutePt, rect: RouteBox | undefined, minWidth?: number): number[] => {
    if (rect) {
      const sp = span(rect);
      const facing: number[][] = [[], [], [], []];
      const edge: number[] = [];
      const add = (c: number, r: number, face: number) => {
        if (c < 0 || r < 0 || c >= cols || r >= rows || blocked[idx(c, r)]) return;
        const m = center(c, r);
        const within = face < 2 ? m.x >= rect.x0 && m.x <= rect.x1 : m.y >= rect.y0 && m.y <= rect.y1;
        (within ? facing[face] : edge).push(idx(c, r));
      };
      const cs = Math.max(0, sp.c0);
      const ce = Math.max(cs, Math.min(cols - 1, sp.c1));
      for (let c = cs; c <= ce; c++) {
        add(c, sp.r0 - 1, 0);
        add(c, sp.r1 + 1, 1);
      }
      const rs = Math.max(0, sp.r0);
      const re = Math.max(rs, Math.min(rows - 1, sp.r1));
      for (let r = rs; r <= re; r++) {
        add(sp.c0 - 1, r, 2);
        add(sp.c1 + 1, r, 3);
      }
      if (minWidth !== undefined) {
        const wide = [0, 1, 2, 3].filter(
          (f) => facing[f].length > 0 && frontWidth(rect, f, facing[f]) >= minWidth,
        );
        if (wide.length) return wide.flatMap((f) => facing[f]);
      }
      const all = facing.flat();
      if (all.length) return all;
      if (edge.length) return edge;
    }
    const n = nearestFree(p);
    return n ? [idx(n[0], n[1])] : [];
  };
  const starts = ends(a, fromRect);
  const goals = new Set(ends(b, toRect, minArrivalWidth));
  if (!starts.length || !goals.size) return null;
  const gcs = [...goals].map((g) => g % cols);
  const grs = [...goals].map((g) => Math.floor(g / cols));
  const gc0 = Math.min(...gcs);
  const gc1 = Math.max(...gcs);
  const gr0 = Math.min(...grs);
  const gr1 = Math.max(...grs);
  const h = (c: number, r: number) => 10 * (Math.max(gc0 - c, 0, c - gc1) + Math.max(gr0 - r, 0, r - gr1));
  // 상태 = 칸 × 들어온 방향(0 오른쪽, 1 왼쪽, 2 아래, 3 위, 4 처음). 꺾을 때마다 벌점.
  const moves: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const n = cols * rows;
  const came = new Int32Array(n * 5).fill(-1);
  const gScore = new Float64Array(n * 5).fill(Infinity);
  const heap = new MinHeap();
  // 출입구(점)에서 시작하면 가까운 벽에서 수직으로, 홀 안쪽으로 곧게 들어가는 방향으로 시작한다.
  const floor = hallShape?.find((s) => boxHas(s, a)) ?? hallShape?.[0] ?? area;
  let inward = 4;
  if (!fromRect) {
    const dx = (floor.x0 + floor.x1) / 2 - a.x;
    const dy = (floor.y0 + floor.y1) / 2 - a.y;
    const ex = Math.min(Math.abs(a.x - floor.x0), Math.abs(a.x - floor.x1));
    const ey = Math.min(Math.abs(a.y - floor.y0), Math.abs(a.y - floor.y1));
    inward = ey <= ex ? (dy > 0 ? 2 : 3) : dx > 0 ? 0 : 1;
  }
  for (const s of starts) {
    if (gScore[s * 5 + inward] === 0) continue;
    gScore[s * 5 + inward] = 0;
    heap.push(h(s % cols, Math.floor(s / cols)), s * 5 + inward);
  }
  let goalState = -1;
  for (let top = heap.pop(); top; top = heap.pop()) {
    const [f, st] = top;
    const cur = Math.floor(st / 5);
    const d = st % 5;
    const c = cur % cols;
    const r = Math.floor(cur / cols);
    if (f > gScore[st] + h(c, r)) continue;
    if (goals.has(cur)) {
      goalState = st;
      break;
    }
    for (let k = 0; k < 4; k++) {
      if (d < 4 && k === (d ^ 1)) continue; // 되돌아가지 않는다
      const nc = c + moves[k][0];
      const nr = r + moves[k][1];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || blocked[idx(nc, nr)]) continue;
      const ns = idx(nc, nr) * 5 + k;
      const t = gScore[st] + 10 + (d < 4 && d !== k ? TURN_PENALTY : 0);
      if (t < gScore[ns]) {
        gScore[ns] = t;
        came[ns] = st;
        heap.push(t + h(nc, nr), ns);
      }
    }
  }
  if (goalState < 0) return null;
  const cells: number[] = [Math.floor(goalState / 5)];
  for (let st = goalState; came[st] >= 0; ) {
    st = came[st];
    cells.push(Math.floor(st / 5));
  }
  cells.reverse();
  const raw = keepCorners(cells.map((i) => center(i % cols, Math.floor(i / cols))));
  let pts = raw.map((p) => ({ ...p }));

  const clear = cell * 0.25;
  /** 곧은 구간이 부스(사방 1/4칸 여유)와 바닥 밖을 지나지 않는지. */
  const free = (p: RoutePt, q: RoutePt): boolean => {
    const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (cell * 0.25)));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const pt = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      if (!boxHas(area, pt)) return false;
      if (hallShape && !hallShape.some((s) => boxHas(s, pt))) return false;
      if (obstacles.some((o) => pt.x > o.x0 - clear && pt.x < o.x1 + clear && pt.y > o.y0 - clear && pt.y < o.y1 + clear))
        return false;
    }
    return true;
  };
  const horizontal = (p: RoutePt, q: RoutePt) => Math.abs(p.y - q.y) < 0.001;
  /** 구간 k 를 가로지르는 쪽으로 `v` 까지 옮긴다. 이웃 구간이 뒤집히거나 부스에 닿으면 안 옮긴다. */
  const move = (k: number, v: number): boolean => {
    const out = pts.map((p) => ({ ...p }));
    const hz = horizontal(out[k], out[k + 1]);
    if (hz) {
      out[k].y = v;
      out[k + 1].y = v;
    } else {
      out[k].x = v;
      out[k + 1].x = v;
    }
    const sign = (p: RoutePt, q: RoutePt) => {
      const dd = hz ? q.y - p.y : q.x - p.x;
      return dd > 0.001 ? 1 : dd < -0.001 ? -1 : 0;
    };
    if (k > 0 && sign(pts[k - 1], pts[k]) * sign(out[k - 1], out[k]) < 0) return false;
    if (k + 2 < pts.length && sign(pts[k + 1], pts[k + 2]) * sign(out[k + 1], out[k + 2]) < 0) return false;
    for (let j = Math.max(0, k - 1); j <= Math.min(out.length - 2, k + 1); j++) if (!free(out[j], out[j + 1])) return false;
    pts = out;
    return true;
  };
  /** 구간이 지나는 칸마다 가로지르는 쪽으로 빈 칸을 이어 재고, 모두 겹치는 범위(빈 칸 가운데 기준). */
  const corridor = (p: RoutePt, q: RoutePt): [number, number] | null => {
    const hz = horizontal(p, q);
    const [pc, pr] = cellOfPt(p);
    const [qc, qr] = cellOfPt(q);
    let lo = -Infinity;
    let hi = Infinity;
    const from = hz ? Math.min(pc, qc) : Math.min(pr, qr);
    const to = hz ? Math.max(pc, qc) : Math.max(pr, qr);
    for (let along = from; along <= to; along++) {
      const at = (x: number) => (hz ? idx(along, x) : idx(x, along));
      let lo2 = hz ? pr : pc;
      if (blocked[at(lo2)]) return null;
      const limit = hz ? rows : cols;
      let hi2 = lo2;
      while (lo2 - 1 >= 0 && !blocked[at(lo2 - 1)]) lo2--;
      while (hi2 + 1 < limit && !blocked[at(hi2 + 1)]) hi2++;
      const ca = hz ? center(along, lo2).y : center(lo2, along).x;
      const cb = hz ? center(along, hi2).y : center(hi2, along).x;
      lo = Math.max(lo, ca);
      hi = Math.min(hi, cb);
    }
    return lo <= hi ? [lo, hi] : null;
  };
  // 첫 점이 고정이면(출입구) 한 칸 반 곧게 나온 뒤에 꺾게: 첫 구간을 짧은 꼬리와 나머지로 나누고 길이 0 꺾임 자리를 둔다.
  const pinnedStart = !fromRect;
  if (pinnedStart && pts.length >= 2) {
    const [p, q] = [pts[0], pts[1]];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > cell * 3) {
      const t = (cell * 1.5) / len;
      const s = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      pts.splice(1, 0, { ...s }, { ...s });
    }
  }
  // 통로 가운데로: 꺾이는 점 사이 구간마다 양옆 부스(벽) 사이 가운데로. 넓은 빈 곳은 부스에서 반 칸만 더 띄운다.
  if (pts.length >= 2) {
    for (let pass = 0; pass < 2; pass++) {
      for (let k = pinnedStart ? 1 : 0; k < pts.length - 1; k++) {
        if (pts[k].x === pts[k + 1].x && pts[k].y === pts[k + 1].y) continue;
        const cor = corridor(pts[k], pts[k + 1]);
        if (!cor) continue;
        const [lo, hi] = cor;
        const cur = horizontal(pts[k], pts[k + 1]) ? pts[k].y : pts[k].x;
        const v = hi - lo <= wideAisle ? (lo + hi) / 2 : Math.min(Math.max(cur, lo + cell * 0.5), hi - cell * 0.5);
        if (Math.abs(v - cur) > 0.01) move(k, v);
      }
    }
  }
  /** 부스 면 가운데 앞에서 끝나게(`last`) 또는 시작하게. 면은 끝점이 부스의 어느 쪽에 있는지로. */
  const faceMid = (rect: RouteBox, last: boolean) => {
    if (pts.length < 2) return;
    const i = last ? pts.length - 1 : 0;
    const j = last ? pts.length - 2 : 1;
    const e = pts[i];
    const facesHorizontal = e.y < rect.y0 || e.y > rect.y1;
    const target = facesHorizontal ? (rect.x0 + rect.x1) / 2 : (rect.y0 + rect.y1) / 2;
    const hz = horizontal(pts[j], pts[i]);
    if (hz === facesHorizontal) {
      // 면과 나란히 오는 구간: 끝점만 면 가운데 앞으로(방향이 뒤집히면 안 한다).
      const ne = facesHorizontal ? { x: target, y: e.y } : { x: e.x, y: target };
      const before = facesHorizontal ? e.x - pts[j].x : e.y - pts[j].y;
      const after = facesHorizontal ? ne.x - pts[j].x : ne.y - pts[j].y;
      if (before * after > 0 && free(pts[j], ne)) pts[i] = ne;
    } else {
      // 면으로 곧장 들어오는 구간: 구간 전체를 면 가운데 줄로.
      move(last ? pts.length - 2 : 0, target);
    }
  };
  if (toRect) faceMid(toRect, true);
  if (fromRect && !pinnedStart) faceMid(fromRect, false);
  pts = keepCorners(pts);
  const ok = pts
    .slice(1)
    .every(
      (q, k) => (Math.abs(pts[k].x - q.x) < 0.001 || Math.abs(pts[k].y - q.y) < 0.001) && free(pts[k], q),
    );
  if (!ok) pts = raw;
  // 두 부스가 같은 통로 칸을 나눠 쓰면 선이 점 하나다 — 그 칸을 두 번 둔다.
  return pts.length >= 2 ? pts : [pts[0], pts[0]];
}
