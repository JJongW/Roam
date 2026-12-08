// 관리자 공용 선 그래프(2026-12-08 PRD 인터뷰 15: 날짜별로 달라지는 지표는 막대 말고 선 그래프). 가벼운 SVG, 서버에서 그린다.
// 개발 진행이 처음 쓰고, 지표와 인스타 성과도 같은 컴포넌트를 쓰도록 두었다(다른 PR과 합칠 때 이 파일 하나로).
// 선 하나만 그린다. 단위가 다른 두 값은 그래프를 둘로 나눈다(축 둘 금지). 이름은 제목이 말하고 범례 상자는 두지 않는다.
// 색은 관리자 토큰(primary, border, muted-foreground)만 쓴다. 점마다 마우스를 올리면 날짜와 값이 뜬다(<title>).

export interface LinePoint {
  /** YYYY-MM-DD */
  date: string;
  value: number;
}

const W = 600;
const H = 180;
const PAD = { top: 16, right: 40, bottom: 26, left: 32 };

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export function LineChart({
  title,
  points,
  unit = "",
  empty = "기록 없음",
}: {
  title: string;
  points: LinePoint[];
  unit?: string;
  empty?: string;
}) {
  if (points.length === 0) {
    return (
      <figure className="grid gap-2">
        <figcaption className="text-sm font-bold">{title}</figcaption>
        <p className="text-xs text-muted-foreground">{empty}</p>
      </figure>
    );
  }
  const max = Math.max(1, ...points.map((p) => p.value));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  const ticks = [0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const xLabels = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <figure className="grid gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs text-muted-foreground">
          {md(points[0].date)} ~ {md(last.date)}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-primary" role="img" aria-label={`${title}. 마지막 ${md(last.date)} ${last.value}${unit}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground" fontSize={11}>
              {t}
            </text>
          </g>
        ))}
        {xLabels.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground" fontSize={11}>
            {md(points[i].date)}
          </text>
        ))}
        <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(points.length - 1)} cy={y(last.value)} r={4} fill="currentColor" className="stroke-card" strokeWidth={2} />
        <text x={x(points.length - 1) + 8} y={y(last.value)} dy="0.32em" className="fill-foreground" fontSize={12} fontWeight={700}>
          {last.value}
          {unit}
        </text>
        {points.map((p, i) => (
          // 보이지 않는 넓은 칸: 마우스를 올리면 그날 값이 뜬다.
          <rect key={p.date} x={x(i) - iw / points.length / 2} y={PAD.top} width={Math.max(4, iw / points.length)} height={ih} fill="transparent">
            <title>{`${md(p.date)} ${p.value}${unit}`}</title>
          </rect>
        ))}
      </svg>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">표로 보기</summary>
        <table className="mt-1 w-full tabular">
          <tbody>
            {points
              .filter((p) => p.value > 0 || p === last)
              .map((p) => (
                <tr key={p.date}>
                  <td className="py-0.5">{md(p.date)}</td>
                  <td className="py-0.5 text-right">
                    {p.value}
                    {unit}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
