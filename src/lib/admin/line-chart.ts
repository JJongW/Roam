// 관리자 선 그래프의 좌표 계산(2026-12-08 PRD 인터뷰 15: 날짜나 시간에 따라 달라지는 숫자는 선 그래프로). 순수, I/O 없음.
// 그리기는 src/components/admin/line-chart-svg.tsx. 좌표는 그림 칸 안의 백분율(0~100, 위가 0)이라 화면 폭이 달라도 같다.
// 지표 화면이 recharts를 쓰는 것과 달리 서버에서 그려 클라이언트 번들을 늘리지 않는다.
// 다른 화면이 같은 일을 하는 컴포넌트를 만들면 하나로 합친다(PR 본문에 적음).

export interface LinePoint {
  x: number;
  y: number;
}

export interface LineSeries {
  id: string;
  label: string;
  points: LinePoint[];
}

export interface ChartGeometry {
  /** d는 viewBox 0 0 100 100 기준 경로, dots의 left/top은 백분율. */
  lines: { id: string; label: string; d: string; dots: { left: number; top: number; x: number; y: number }[] }[];
  xTicks: { value: number; left: number }[];
  yTicks: { value: number; top: number }[];
  /** 그릴 점이 하나도 없으면 true(화면은 "기록 없음"). */
  empty: boolean;
}

/** 세로축: zero는 0부터 위로(도달처럼 0에서 크는 값), range는 값 범위에 맞춤(팔로워처럼 큰 값의 작은 변화). */
export type YAxisFrom = "zero" | "range";

/** 1, 2, 5 × 10^n 가운데 raw 이상인 가장 작은 간격. */
function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
}

const clean = (v: number) => Math.round(v * 1e6) / 1e6;

/** 0부터 올라가는 보기 좋은 위 끝과 눈금. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const step = niceStep(max / count);
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(clean(v));
  return out;
}

/** 값 범위(min~max)를 덮는 보기 좋은 눈금. 값이 하나뿐이면 그 값 위아래로 한 칸씩. 간격은 1 이상(사람 수, 도달 수). */
export function niceRangeTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const step = Math.max(1, niceStep(Math.max(max - min, 1) / count));
  let lo = Math.floor(min / step) * step;
  let hi = Math.ceil(max / step) * step;
  if (lo === hi) {
    lo -= step;
    hi += step;
  }
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(clean(v));
  return out;
}

/**
 * 선 여럿의 좌표(백분율). x 범위는 모든 점의 최소와 최대(하나뿐이면 가운데).
 * xTicks를 주면 그 값 가운데 범위 안의 것만 쓰고, 안 주거나 범위 안에 없으면 양 끝과 가운데 셋.
 */
export function chartGeometry(series: LineSeries[], opts: { xTicks?: number[]; yFrom?: YAxisFrom } = {}): ChartGeometry {
  const all = series.flatMap((s) => s.points).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!all.length) return { lines: [], xTicks: [], yTicks: [], empty: true };
  const ys = all.map((p) => p.y);
  const yVals = opts.yFrom === "range" ? niceRangeTicks(Math.min(...ys), Math.max(...ys)) : niceTicks(Math.max(0, ...ys));
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const yLo = yVals[0];
  const yHi = yVals[yVals.length - 1];
  const r = (n: number) => Math.round(n * 100) / 100;
  const left = (x: number) => r(maxX === minX ? 50 : ((x - minX) / (maxX - minX)) * 100);
  const top = (y: number) => r(100 - ((y - yLo) / (yHi - yLo)) * 100);
  const lines = series
    .map((s) => {
      const pts = s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
      const dots = pts.map((p) => ({ left: left(p.x), top: top(p.y), x: p.x, y: p.y }));
      return { id: s.id, label: s.label, d: dots.map((d, i) => `${i ? "L" : "M"}${d.left} ${d.top}`).join(" "), dots };
    })
    .filter((l) => l.dots.length > 0);
  // 준 눈금이 범위 안에 하나도 없으면(예: 게시 뒤 하루가 안 된 게시물만) 양 끝과 가운데로 바꾼다.
  const auto = maxX === minX ? [minX] : [minX, (minX + maxX) / 2, maxX];
  const given = (opts.xTicks ?? []).filter((v) => v >= minX && v <= maxX);
  const xs = given.length ? given : auto;
  return {
    lines,
    xTicks: xs.map((value) => ({ value, left: left(value) })),
    yTicks: yVals.map((value) => ({ value, top: top(value) })),
    empty: false,
  };
}
