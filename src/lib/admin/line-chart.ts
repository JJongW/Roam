// 관리자 선 그래프의 좌표 계산(2026-12-08 PRD 인터뷰 15: 날짜나 시간에 따라 달라지는 숫자는 선 그래프로). 순수, I/O 없음.
// 그리기는 src/components/admin/line-chart-svg.tsx(가벼운 SVG). 지표 화면이 recharts를 쓰는 것과 달리 서버에서 그려
// 클라이언트 번들을 늘리지 않는다. 다른 화면이 같은 일을 하는 컴포넌트를 만들면 하나로 합친다(PR 본문에 적음).

export interface LinePoint {
  x: number;
  y: number;
}

export interface LineSeries {
  id: string;
  label: string;
  points: LinePoint[];
}

export interface ChartBox {
  width: number;
  height: number;
  /** 왼쪽은 y 눈금 글자 자리, 아래는 x 눈금 글자 자리. */
  pad: { top: number; right: number; bottom: number; left: number };
}

export interface ChartGeometry {
  lines: { id: string; label: string; d: string; dots: { cx: number; cy: number; x: number; y: number }[] }[];
  xTicks: { value: number; px: number }[];
  yTicks: { value: number; py: number }[];
  /** 그릴 점이 하나도 없으면 true(화면은 "기록 없음"). */
  empty: boolean;
}

/** 0부터 올라가는 보기 좋은 위 끝과 눈금(1, 2, 5 × 10^n 간격). */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/**
 * 선 여럿의 좌표. x 범위는 모든 점의 최소와 최대(하나뿐이면 가운데), y는 0부터 위로 보기 좋은 끝까지.
 * xTicks를 주면 그 값 가운데 범위 안의 것만 쓰고, 안 주거나 범위 안에 없으면 양 끝과 가운데 셋.
 */
export function chartGeometry(series: LineSeries[], box: ChartBox, xTicks?: number[]): ChartGeometry {
  const all = series.flatMap((s) => s.points).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const yVals = niceTicks(Math.max(0, ...all.map((p) => p.y)));
  if (!all.length) return { lines: [], xTicks: [], yTicks: [], empty: true };
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const yTop = yVals[yVals.length - 1];
  const innerW = box.width - box.pad.left - box.pad.right;
  const innerH = box.height - box.pad.top - box.pad.bottom;
  const px = (x: number) => (maxX === minX ? box.pad.left + innerW / 2 : box.pad.left + ((x - minX) / (maxX - minX)) * innerW);
  const py = (y: number) => box.pad.top + innerH - (y / yTop) * innerH;
  const r = (n: number) => Math.round(n * 10) / 10;
  const lines = series
    .map((s) => {
      const pts = s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
      const dots = pts.map((p) => ({ cx: r(px(p.x)), cy: r(py(p.y)), x: p.x, y: p.y }));
      return { id: s.id, label: s.label, d: dots.map((d, i) => `${i ? "L" : "M"}${d.cx} ${d.cy}`).join(" "), dots };
    })
    .filter((l) => l.dots.length > 0);
  // 준 눈금이 범위 안에 하나도 없으면(예: 게시 뒤 하루가 안 된 게시물만) 양 끝과 가운데로 바꾼다.
  const auto = maxX === minX ? [minX] : [minX, (minX + maxX) / 2, maxX];
  const given = (xTicks ?? []).filter((v) => v >= minX && v <= maxX);
  const xs = given.length ? given : auto;
  return {
    lines,
    xTicks: xs.map((value) => ({ value, px: r(px(value)) })),
    yTicks: yVals.map((value) => ({ value, py: r(py(value)) })),
    empty: false,
  };
}
