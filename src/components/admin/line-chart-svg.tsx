import {
  chartGeometry,
  type LineBand,
  type LineMarker,
  type LineSeries,
  type YAxisFrom,
} from "@/lib/admin/line-chart";

/**
 * 관리자 선 그래프(서버에서 그림). 2026-12-08 PRD 인터뷰 15: 날짜나 시간에 따라 달라지는 숫자는 막대 말고 선으로.
 * 관리자 화면의 선 그래프는 이것 하나다. 12-08에 #295 개발 진행(components/admin/line-chart.tsx)의 "표로 보기"와 마지막 값,
 * #296 지표 화면(metrics/metrics-line-chart.tsx)의 점선, 점 표시, 구간 바탕, 값 없는 날 끊기를 여기로 옮기고 두 파일을 지웠다.
 * 선만 SVG(viewBox 0 0 100 100, 칸 폭에 맞춰 늘고 선 굵기는 vector-effect로 고정)이고, 점과 글자는 HTML이라
 * 390px 화면에서도 글자(11px)와 점 크기가 줄지 않는다(SVG 전체를 줄이면 글자가 6px까지 작아졌다, 12-08 검증).
 * 색은 토큰만 쓴다(선마다 color, 없으면 --chart-1부터 --chart-5). 점에 마우스를 올리면 값이 뜬다(title).
 */
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
export const LINE_CHART_MAX_SERIES = COLORS.length;

export interface LineLegendItem {
  label: string;
  color: string;
  shape: "dot" | "band";
}

export function LineChartSvg({
  series,
  ariaLabel,
  formatX,
  formatY = (v) => String(v),
  xTicks,
  yFrom = "zero",
  empty = "기록 없음",
  legend = series.length > 1,
  markers = [],
  bands = [],
  legendExtra = [],
  showLast = false,
  table = false,
  xName = "날짜",
}: {
  series: LineSeries[];
  ariaLabel: string;
  formatX: (x: number) => string;
  formatY?: (y: number) => string;
  xTicks?: number[];
  yFrom?: YAxisFrom;
  empty?: string;
  legend?: boolean;
  /** 선 위 점 표시(우리가 한 일 등). */
  markers?: LineMarker[];
  /** 구간 바탕(기간 중 등). */
  bands?: LineBand[];
  /** 선 말고 더 적을 범례(점 색, 구간). */
  legendExtra?: LineLegendItem[];
  /** 첫 선의 마지막 값을 끝에 굵게 적는다. */
  showLast?: boolean;
  /** "표로 보기"(접힘). 그래프를 못 읽는 사람과 정확한 숫자가 필요한 때. */
  table?: boolean;
  /** 표 첫 칸 이름(가로축). */
  xName?: string;
}) {
  const shown = series.slice(0, LINE_CHART_MAX_SERIES);
  const g = chartGeometry(shown, { xTicks, yFrom, markers, bands });
  if (g.empty) return <p className="rounded-lg bg-secondary px-3 py-6 text-center text-xs text-muted-foreground">{empty}</p>;
  const colorOf = new Map(shown.map((s, i) => [s.id, s.color ?? COLORS[i]]));
  const dashedOf = new Map(shown.map((s) => [s.id, !!s.dashed]));
  const last = showLast ? g.lines[0]?.dots.at(-1) : undefined;
  const xs = [...new Set(g.lines.flatMap((l) => l.dots.map((d) => d.x)))].sort((a, b) => a - b);
  const plotPad = showLast ? "mr-10 ml-1.5" : "mx-1.5";
  return (
    <figure className="grid gap-2">
      {(legend || legendExtra.length > 0) && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {legend &&
            g.lines.map((l) => (
              <span key={l.id} className="inline-flex items-center gap-1">
                <svg width="16" height="6" aria-hidden>
                  <line x1="0" y1="3" x2="16" y2="3" stroke={colorOf.get(l.id)} strokeWidth="2" strokeDasharray={dashedOf.get(l.id) ? "4 3" : undefined} />
                </svg>
                {l.label}
              </span>
            ))}
          {legendExtra.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1">
              <span className={l.shape === "dot" ? "size-2 rounded-full" : "h-2 w-3 rounded-sm"} style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
      )}
      {/* role="img"는 그림 칸에만. 범례, 표식 목록, "표로 보기"는 바깥이라 스크린 리더가 읽는다(#297 검증). */}
      <div
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2"
        role="img"
        aria-label={last ? `${ariaLabel}. 마지막 ${formatX(last.x)} ${formatY(last.y)}` : ariaLabel}
      >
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
        {/* 그림 칸. showLast면 오른쪽 여백이 마지막 값 글자 자리 */}
        <div className={`relative h-44 ${plotPad}`}>
          {g.bands.map((b) => (
            <div key={`b${b.band.from}-${b.band.to}`} className="absolute inset-y-0 bg-secondary" style={{ left: `${b.left}%`, width: `${b.width}%` }}>
              <span className="absolute inset-x-0 top-0.5 truncate text-center text-[11px] leading-none text-primary">{b.band.label}</span>
            </div>
          ))}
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
                  strokeDasharray={dashedOf.get(l.id) ? "5 4" : undefined}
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
          {g.markers.map((m, i) => (
            <span
              key={`m${i}`}
              title={`${formatX(m.marker.x)}: ${m.marker.label}`}
              className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card"
              style={{ left: `${m.left}%`, top: `${m.top}%`, background: m.marker.color }}
            />
          ))}
          {last && (
            <span
              className="absolute -translate-y-1/2 pl-2 text-[11px] font-bold tabular-nums leading-none text-foreground"
              style={{ left: `${last.left}%`, top: `${last.top}%` }}
            >
              {formatY(last.y)}
            </span>
          )}
        </div>
        {/* 가로 눈금 글자 */}
        <div />
        <div className={`relative h-5 ${plotPad}`}>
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
      {(g.markers.length > 0 || g.bands.length > 0) && (
        // 점 표시와 구간 이름을 글로도 적는다. title은 마우스에서만 떠서 터치와 키보드에선 볼 길이 없었다(#297 검증).
        <ul className="grid gap-0.5 text-[11px] text-muted-foreground" aria-label="그래프 표시">
          {g.bands.map((b) => (
            <li key={`lb${b.band.from}-${b.band.to}`} className="flex items-center gap-1.5">
              <span className="h-2 w-3 shrink-0 rounded-sm bg-secondary" aria-hidden />
              <span>
                {formatX(b.band.from)}~{formatX(b.band.to)} {b.band.label}
              </span>
            </li>
          ))}
          {g.markers.map((m, i) => (
            <li key={`lm${i}`} className="flex items-center gap-1.5">
              <span className="size-2 shrink-0 rounded-full" style={{ background: m.marker.color }} aria-hidden />
              <span>
                {formatX(m.marker.x)} {m.marker.label}
              </span>
            </li>
          ))}
        </ul>
      )}
      {table && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">표로 보기</summary>
          <table className="mt-1 w-full tabular-nums">
            <thead>
              <tr>
                <th scope="col" className="py-0.5 text-left font-normal">
                  {xName}
                </th>
                {g.lines.map((l) => (
                  <th key={l.id} scope="col" className="py-0.5 text-right font-normal">
                    {l.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {xs.map((x) => (
                <tr key={x}>
                  <td className="py-0.5">{formatX(x)}</td>
                  {g.lines.map((l) => {
                    const d = l.dots.find((p) => p.x === x);
                    return (
                      <td key={l.id} className="py-0.5 text-right">
                        {d ? formatY(d.y) : "기록 없음"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}
