import { Card } from "@/components/ui/card";
import { phaseOn } from "@/lib/admin/fair-metrics";
import type { AnalysisLoad } from "@/lib/admin/metrics-load";
import type { AnalysisFact } from "@/lib/admin/metric-analysis";
import type { Exhibition } from "@/lib/types";

/**
 * 분석 카드(2026-12-08 Ted PRD 인터뷰 14). 행사가 끝난 뒤 한 번, 지표부엉이가 맥의 Claude로 쓴 문장을 보인다.
 * 문장마다 기댄 근거 숫자를 바로 아래 붙인다. 표본이 적으면 "판단 보류."와 숫자, 이유만 보인다(추측 문장 없음).
 * 참고 화면(moamoa)의 분석 카드처럼 판정 한 마디를 굵게 먼저 쓴다.
 */
const kstDate = (iso: string) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
};

function FactList({ facts }: { facts: AnalysisFact[] }) {
  if (facts.length === 0) return null;
  return (
    <ul className="grid gap-1 text-xs text-muted-foreground">
      {facts.map((f) => (
        <li key={f.key} className="rounded-md bg-secondary px-2 py-1">
          {f.text}
        </li>
      ))}
    </ul>
  );
}

function Head() {
  return (
    <div className="flex items-center gap-2">
      <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">AI</span>
      <h2 className="text-base font-extrabold">분석</h2>
    </div>
  );
}

export function AnalysisCard({ fair, today, analysis, minSample }: { fair: Exhibition; today: string; analysis: AnalysisLoad; minSample: number }) {
  const ended = phaseOn(fair, today) === "after";
  let body: React.ReactNode;
  if (analysis.state === "missing") {
    body = <p className="text-sm text-muted-foreground">분석 표(0094)가 아직 운영에 없어서 읽지 못해요.</p>;
  } else if (analysis.state === "error") {
    body = <p className="text-sm text-muted-foreground">분석 문장을 읽지 못했어요.</p>;
  } else if (analysis.state === "none") {
    body = (
      <p className="text-sm text-muted-foreground">
        {ended
          ? "아직 안 썼어요. 지표부엉이가 다음 아침 9시 회차에 한 번 써요(맥이 꺼져 있으면 늦어요)."
          : `행사가 끝난 다음 날 아침 9시에 지표부엉이가 한 번 써요. 지도 연 사람이 ${minSample}명보다 적으면 판단 보류로 숫자만 남겨요.`}
      </p>
    );
  } else {
    const a = analysis.analysis;
    const byKey = new Map(a.facts.map((f) => [f.key, f]));
    body = (
      <div className="grid gap-3">
        {a.status === "ok" ? (
          <ul className="grid gap-3">
            {a.sentences.map((s, i) => (
              <li key={i} className="grid gap-1.5">
                <p className="text-sm leading-relaxed">{s.text}</p>
                <FactList facts={s.facts.flatMap((k) => (byKey.has(k) ? [byKey.get(k)!] : []))} />
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="text-sm leading-relaxed">
              <strong className="font-extrabold">{a.status === "hold" ? "판단 보류." : "문장 없음."}</strong> {a.reason}
            </p>
            <FactList facts={a.facts} />
          </>
        )}
        <p className="text-xs text-muted-foreground">
          {kstDate(a.writtenAt)}에 썼어요. 숫자는 이 화면과 같은 계산이고, 근거 숫자가 없거나 근거에 없는 숫자가 든 문장은 저장 전에 걸렀어요
          {a.dropped > 0 ? `(걸러 낸 문장 ${a.dropped}개)` : ""}.
        </p>
      </div>
    );
  }
  return (
    <Card className="grid content-start gap-3 p-5">
      <Head />
      {body}
    </Card>
  );
}
