import { AdminLineChart } from "@/components/admin/metrics/metrics-line-chart";
import { MARKER_COLOR, PHASE_LABEL, type SeriesPoint } from "@/lib/admin/fair-metrics";

/**
 * 지도 연 사람, 날짜별(시안 A, 2026-12-08 Ted PRD 인터뷰 15). 공용 선 그래프(components/admin/metrics/metrics-line-chart.tsx)를 쓴다.
 * - 이 행사 선(primary)과 직전 행사 선(점선, 개막 후 같은 날수로 맞춘 값)
 * - 점: 우리가 한 일(카드뉴스 게시, iOS 새 버전 처음 보임)은 primary, 바깥 변화(개막, 폐막)는 warning
 * - 바탕: 개막부터 폐막까지 기간 중
 * 색은 토큰만 쓴다.
 */
const md = (d: string) => `${d.slice(5, 7)}-${d.slice(8, 10)}`;

export function MapOpenChart({ series, prevName }: { series: SeriesPoint[]; prevName: string | null }) {
  const hasPrev = !!prevName && series.some((p) => p.prevMapOpen !== null);
  const during = series.filter((p) => p.phase === "during");
  return (
    <AdminLineChart
      ariaLabel="지도 연 사람, 날짜별"
      unit="명"
      points={series.map((p) => ({ x: p.day, label: md(p.day), values: { cur: p.mapOpen, ...(hasPrev ? { prev: p.prevMapOpen } : {}) } }))}
      series={[
        { key: "cur", name: "이 행사", color: "var(--primary)" },
        ...(hasPrev ? [{ key: "prev", name: `직전 행사 ${prevName}(개막 후 같은 날수)`, color: "var(--muted-foreground)", dashed: true }] : []),
      ]}
      markers={series.flatMap((p) => p.markers.map((m) => ({ x: p.day, seriesKey: "cur", color: MARKER_COLOR[m.kind], label: m.label })))}
      bands={during.length ? [{ from: during[0].day, to: during[during.length - 1].day, label: PHASE_LABEL.during }] : []}
      legend={[
        { label: "우리가 한 일(카드뉴스 게시, iOS 새 버전)", color: MARKER_COLOR.ours, shape: "dot" },
        { label: "바깥 변화(개막, 폐막)", color: MARKER_COLOR.outside, shape: "dot" },
        { label: "기간 중", color: "var(--secondary)", shape: "band" },
      ]}
    />
  );
}
