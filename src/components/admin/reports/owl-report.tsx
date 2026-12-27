import { ratioText } from "@/lib/owl/format";
import type { OwlSnapshot, OwlSnapshotRow } from "@/lib/owl/snapshot";

/**
 * 지표부엉이 하루 리포트(스냅샷 v1). 봇 기획서 03 §5.1의 전체 지표 표(전날, 전주 대비), 열린 박람회별 상세, 측정 점검.
 * 저장된 숫자만 그린다. 인스타 상세, 주간, 회차 페이지는 부엉이 1차 이후.
 */
export function OwlReport({ snap, createdAt }: { snap: OwlSnapshot; createdAt: string }) {
  return (
    <div className="grid gap-5">
      <p className="text-xs text-muted-foreground">저장 {createdAt.slice(0, 16).replace("T", " ")} UTC. 그날 계산한 그대로예요.</p>

      <Section title="전체">
        <MetricTable rows={snap.overall} />
        <ul className="mt-3 grid gap-1 text-sm">
          {snap.retention.map((r) => (
            <li key={r.label}>
              {r.label}: 웹 {ratioText(r.web)}, iOS {ratioText(r.ios)}
            </li>
          ))}
          {snap.instagramLine && <li>{snap.instagramLine.replace(/^- /, "")}</li>}
        </ul>
      </Section>

      {snap.fairs.length ? (
        snap.fairs.map((f) => (
          <Section key={f.id} title={`${f.name}(${f.period}, ${f.phase})`}>
            <MetricTable rows={f.rows} />
          </Section>
        ))
      ) : (
        <Section title="열린 박람회">
          <p className="text-sm text-muted-foreground">이 날 열렸거나 7일 안에 열리는 박람회 없음</p>
        </Section>
      )}

      <Section title="측정 점검">
        <ul className="grid gap-1 text-sm">
          {snap.checks.map((c) => (
            <li key={c.platform}>
              {c.platform === "web" ? "웹" : "iOS"} 0건: {c.allZero ? "전부(받은 이벤트 0건)" : c.zero.length ? c.zero.join(", ") : "없음"}
              {c.unknown.length > 0 && <> / 목록에 없는 이름: {c.unknown.map((u) => `${u.name} ${u.count}건`).join(", ")}</>}
            </li>
          ))}
          {snap.todo && <li>할 일: {snap.todo}</li>}
        </ul>
      </Section>

      <Section title="슬랙에 보낸 글">
        <pre className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{snap.slackText}</pre>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card px-4 py-3">
      <b className="text-sm">{title}</b>
      <div className="mt-2">{children}</div>
    </section>
  );
}

const HEAD = ["항목", "웹", "웹 전날", "웹 전주", "iOS", "iOS 전날", "iOS 전주"];

function MetricTable({ rows }: { rows: OwlSnapshotRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-sm">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            {HEAD.map((h) => (
              <th key={h} scope="col" className="py-1 pr-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-border">
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                {r.label}
              </th>
              <td className="py-1 pr-3 tabular-nums">{r.cur.web}</td>
              <td className="py-1 pr-3 tabular-nums text-muted-foreground">{r.prev.web}</td>
              <td className="py-1 pr-3 tabular-nums text-muted-foreground">{r.week?.web ?? "-"}</td>
              <td className="py-1 pr-3 tabular-nums">{r.cur.ios}</td>
              <td className="py-1 pr-3 tabular-nums text-muted-foreground">{r.prev.ios}</td>
              <td className="py-1 pr-3 tabular-nums text-muted-foreground">{r.week?.ios ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
