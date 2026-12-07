"use client";

import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MARKER_COLOR, PHASE_LABEL, type FairPhaseKind, type SeriesPoint } from "@/lib/admin/fair-metrics";

/**
 * 지도 연 사람, 날짜별(시안 A). 구간은 개막 전, 기간 중, 끝난 뒤. 점은 우리가 한 일(카드뉴스 게시)과 바깥 변화(개막)를 색으로 나눈다.
 * 색은 토큰만 쓴다: 선 primary, 우리가 한 일 primary, 바깥 변화 warning, 기간 중 바탕 secondary.
 */
const md = (d: string) => `${d.slice(5, 7)}-${d.slice(8, 10)}`;

export function MapOpenChart({ series }: { series: SeriesPoint[] }) {
  const data = series.map((p) => ({ ...p, label: md(p.day) }));
  const span = (phase: FairPhaseKind) => {
    const xs = data.filter((p) => p.phase === phase);
    return xs.length ? { x1: xs[0].label, x2: xs[xs.length - 1].label } : null;
  };
  const during = span("during");
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ left: 0, right: 12, top: 20, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          {during && (
            <ReferenceArea
              x1={during.x1}
              x2={during.x2}
              fill="var(--secondary)"
              fillOpacity={0.9}
              label={{ value: PHASE_LABEL.during, position: "insideTop", fontSize: 11, fill: "var(--primary)" }}
            />
          )}
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis allowDecimals={false} width={32} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(v) => [`${v}명`, "지도 연 사람"]}
            labelFormatter={(l, payload) => {
              const p = payload?.[0]?.payload as (SeriesPoint & { label: string }) | undefined;
              const marks = p?.markers.map((m) => m.label).join(", ");
              return `${l}, ${p ? PHASE_LABEL[p.phase] : ""}${marks ? `. ${marks}` : ""}`;
            }}
            contentStyle={{ borderRadius: 12, border: "1px solid var(--border)", background: "var(--card)", fontSize: 12 }}
          />
          <Line type="monotone" dataKey="mapOpen" stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
          {data.flatMap((p) =>
            p.markers.map((m, i) => (
              <ReferenceDot key={`${p.day}-${i}`} x={p.label} y={p.mapOpen} r={5} fill={MARKER_COLOR[m.kind]} stroke="var(--card)" strokeWidth={2} />
            )),
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
