import { chartGeometry, type ChartBox, type LineSeries } from "@/lib/admin/line-chart";

/**
 * 관리자 선 그래프(가벼운 SVG, 서버에서 그림). 2026-12-08 PRD 인터뷰 15: 날짜나 시간에 따라 달라지는 숫자는 막대 말고 선으로.
 * 색은 토큰만 쓴다(--chart-1부터 --chart-5, 선이 다섯을 넘으면 부르는 쪽이 줄인다). 점마다 SVG title로 값이 뜬다.
 * 범례는 둥근 점과 이름. 같은 일을 하는 컴포넌트가 다른 PR에서 생기면 하나로 합친다.
 */
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
export const LINE_CHART_MAX_SERIES = COLORS.length;

const BOX: ChartBox = { width: 600, height: 220, pad: { top: 12, right: 16, bottom: 28, left: 44 } };

export function LineChartSvg({
  series,
  ariaLabel,
  formatX,
  formatY = (v) => String(v),
  xTicks,
  empty = "기록 없음",
  legend = series.length > 1,
}: {
  series: LineSeries[];
  ariaLabel: string;
  formatX: (x: number) => string;
  formatY?: (y: number) => string;
  xTicks?: number[];
  empty?: string;
  legend?: boolean;
}) {
  const shown = series.slice(0, LINE_CHART_MAX_SERIES);
  const g = chartGeometry(shown, BOX, xTicks);
  if (g.empty) return <p className="rounded-lg bg-secondary px-3 py-6 text-center text-xs text-muted-foreground">{empty}</p>;
  const colorOf = new Map(shown.map((s, i) => [s.id, COLORS[i]]));
  const bottom = BOX.height - BOX.pad.bottom;
  return (
    <figure className="grid gap-2">
      <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} role="img" aria-label={ariaLabel} className="h-auto w-full">
        {g.yTicks.map((t) => (
          <g key={`y${t.value}`}>
            <line x1={BOX.pad.left} x2={BOX.width - BOX.pad.right} y1={t.py} y2={t.py} stroke="var(--border)" strokeDasharray="3 3" />
            <text x={BOX.pad.left - 6} y={t.py + 4} textAnchor="end" fontSize={11} fill="var(--muted-foreground)">
              {formatY(t.value)}
            </text>
          </g>
        ))}
        {g.xTicks.map((t) => (
          <text key={`x${t.value}`} x={t.px} y={bottom + 18} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">
            {formatX(t.value)}
          </text>
        ))}
        {g.lines.map((l) => (
          <g key={l.id}>
            {l.dots.length > 1 && <path d={l.d} fill="none" stroke={colorOf.get(l.id)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
            {l.dots.map((d) => (
              <circle key={`${d.x}`} cx={d.cx} cy={d.cy} r={3} fill={colorOf.get(l.id)}>
                <title>{`${l.label}, ${formatX(d.x)}: ${formatY(d.y)}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      {legend && (
        <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {g.lines.map((l) => (
            <span key={l.id} className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: colorOf.get(l.id) }} />
              {l.label}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
