import { chartGeometry, type LineSeries, type YAxisFrom } from "@/lib/admin/line-chart";

/**
 * 관리자 선 그래프(서버에서 그림). 2026-12-08 PRD 인터뷰 15: 날짜나 시간에 따라 달라지는 숫자는 막대 말고 선으로.
 * 선만 SVG(viewBox 0 0 100 100, 칸 폭에 맞춰 늘고 선 굵기는 vector-effect로 고정)이고, 점과 눈금 글자는 HTML이라
 * 390px 화면에서도 글자와 점 크기가 줄지 않는다(SVG 전체를 줄이면 글자가 6px까지 작아졌다, 12-08 검증).
 * 색은 토큰만 쓴다(--chart-1부터 --chart-5, 선이 다섯을 넘으면 앞 다섯만). 점에 마우스를 올리면 값이 뜬다(title).
 * 범례는 둥근 점과 이름. 같은 일을 하는 컴포넌트가 다른 PR에서 생기면 하나로 합친다.
 */
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
export const LINE_CHART_MAX_SERIES = COLORS.length;

export function LineChartSvg({
  series,
  ariaLabel,
  formatX,
  formatY = (v) => String(v),
  xTicks,
  yFrom = "zero",
  empty = "기록 없음",
  legend = series.length > 1,
}: {
  series: LineSeries[];
  ariaLabel: string;
  formatX: (x: number) => string;
  formatY?: (y: number) => string;
  xTicks?: number[];
  yFrom?: YAxisFrom;
  empty?: string;
  legend?: boolean;
}) {
  const shown = series.slice(0, LINE_CHART_MAX_SERIES);
  const g = chartGeometry(shown, { xTicks, yFrom });
  if (g.empty) return <p className="rounded-lg bg-secondary px-3 py-6 text-center text-xs text-muted-foreground">{empty}</p>;
  const colorOf = new Map(shown.map((s, i) => [s.id, COLORS[i]]));
  return (
    <figure className="grid gap-2" role="img" aria-label={ariaLabel}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        {/* 세로 눈금 글자 */}
        <div className="relative h-44 min-w-8">
          {g.yTicks.map((t) => (
            <span
              key={`y${t.value}`}
              className="absolute right-0 -translate-y-1/2 text-[11px] tabular-nums leading-none text-muted-foreground"
              style={{ top: `${t.top}%` }}
            >
              {formatY(t.value)}
            </span>
          ))}
        </div>
        {/* 그림 칸 */}
        <div className="relative mx-1.5 h-44">
          {g.yTicks.map((t) => (
            <div key={`g${t.value}`} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${t.top}%` }} />
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {g.lines.map((l) =>
              l.dots.length > 1 ? (
                <path
                  key={l.id}
                  d={l.d}
                  fill="none"
                  stroke={colorOf.get(l.id)}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null,
            )}
          </svg>
          {g.lines.flatMap((l) =>
            l.dots.map((d, i) => (
              <span
                key={`${l.id}-${i}`}
                title={`${l.label}, ${formatX(d.x)}: ${formatY(d.y)}`}
                className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ left: `${d.left}%`, top: `${d.top}%`, background: colorOf.get(l.id) }}
              />
            )),
          )}
        </div>
        {/* 가로 눈금 글자 */}
        <div />
        <div className="relative mx-1.5 h-5">
          {g.xTicks.map((t) => (
            <span
              key={`x${t.value}`}
              className="absolute top-1 -translate-x-1/2 whitespace-nowrap text-[11px] tabular-nums leading-none text-muted-foreground"
              style={{ left: `${t.left}%` }}
            >
              {formatX(t.value)}
            </span>
          ))}
        </div>
      </div>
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
