"use client";

import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * 관리자 공용 선 그래프(2026-12-08 Ted PRD 인터뷰 15: 날짜별로 달라지는 지표는 막대 말고 선 그래프).
 * #293의 서버 SVG(line-chart-svg.tsx)와 겹친다. 둘 다 머지되면 그쪽에 점선, 점 표시, 구간 바탕을 더하고 이걸 지운다. 쓰는 쪽은 점(x)마다 값을 주고, 선 여러 개(겹치기 선은 dashed),
 * 점 표시(우리가 한 일 등), 구간 바탕(기간 중 등)을 고른다.
 * 390px에서도 읽히게: 세로축을 좁게, 가로축 글자는 겹치면 건너뛰고(minTickGap), 범례는 줄바꿈한다.
 * 색은 관리자가 쓰는 토큰(var(--primary) 등)만 넘긴다. 값이 null인 날은 선을 끊는다(0으로 그리지 않는다).
 */

export interface LineChartSeries {
  key: string;
  name: string;
  color: string;
  /** 겹치기 선(직전 행사 등)은 점선. */
  dashed?: boolean;
}

export interface LineChartPoint {
  /** 열쇠(날짜 등). 점 표시와 구간이 이 값으로 가리킨다. */
  x: string;
  /** 가로축 글자. */
  label: string;
  values: Record<string, number | null>;
}

export interface LineChartMarker {
  x: string;
  /** 어느 선 위에 찍나. */
  seriesKey: string;
  color: string;
  label: string;
}

export interface LineChartBand {
  from: string;
  to: string;
  label: string;
}

export interface LineChartLegendItem {
  label: string;
  color: string;
  shape: "dot" | "band";
}

export function AdminLineChart({
  points,
  series,
  markers = [],
  bands = [],
  legend = [],
  unit = "",
  height = 256,
  ariaLabel,
}: {
  points: LineChartPoint[];
  series: LineChartSeries[];
  markers?: LineChartMarker[];
  bands?: LineChartBand[];
  /** 선 말고 더 적을 범례(점 색, 구간). 선 범례는 series에서 만든다. */
  legend?: LineChartLegendItem[];
  unit?: string;
  height?: number;
  ariaLabel: string;
}) {
  const data = points.map((p) => ({ x: p.x, label: p.label, ...p.values }));
  const labelOf = new Map(points.map((p) => [p.x, p.label]));
  const notes = new Map<string, string[]>();
  for (const m of markers) notes.set(m.x, [...(notes.get(m.x) ?? []), m.label]);
  const valueAt = (x: string, key: string) => points.find((p) => p.x === x)?.values[key] ?? null;

  return (
    <figure className="grid gap-2" aria-label={ariaLabel}>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <svg width="16" height="6" aria-hidden>
              <line x1="0" y1="3" x2="16" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "4 3" : undefined} />
            </svg>
            {s.name}
          </span>
        ))}
        {legend.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <span className={l.shape === "dot" ? "size-2 rounded-full" : "h-2 w-3 rounded-sm"} style={{ background: l.color }} />
            {l.label}
          </span>
        ))}
      </div>
      <div className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ left: -8, right: 8, top: 20, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            {bands.map((b) => (
              <ReferenceArea
                key={`${b.from}-${b.to}`}
                x1={labelOf.get(b.from)}
                x2={labelOf.get(b.to)}
                fill="var(--secondary)"
                fillOpacity={0.9}
                label={{ value: b.label, position: "insideTop", fontSize: 11, fill: "var(--primary)" }}
              />
            ))}
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16} />
            <YAxis allowDecimals={false} width={36} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
            <Tooltip
              formatter={(v, name) => [v === null || v === undefined ? "기록 없음" : `${v}${unit}`, series.find((s) => s.key === name)?.name ?? String(name)]}
              labelFormatter={(l, payload) => {
                const x = (payload?.[0]?.payload as { x?: string } | undefined)?.x;
                const n = x ? notes.get(x) : undefined;
                return `${l}${n?.length ? `. ${n.join(", ")}` : ""}`;
              }}
              contentStyle={{ borderRadius: 12, border: "1px solid var(--border)", background: "var(--card)", fontSize: 12, maxWidth: 280, whiteSpace: "normal" }}
            />
            {series.map((s) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.key}
                stroke={s.color}
                strokeWidth={2}
                strokeDasharray={s.dashed ? "5 4" : undefined}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
            {markers.map((m, i) => {
              const y = valueAt(m.x, m.seriesKey);
              return y === null ? null : (
                <ReferenceDot key={`${m.x}-${i}`} x={labelOf.get(m.x)} y={y} r={5} fill={m.color} stroke="var(--card)" strokeWidth={2} />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
