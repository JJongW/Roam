// 지표부엉이 바로 알림과 분석 문장 쓰기(2026-12-08 Ted PRD 인터뷰 14). 맥 worker/owl.ts가 부른다.
//
// 바로 알림(npm run owl -- --watch, launchd kr.roam.owl-watch 30분마다):
//   홈 경고 줄과 같은 판정(loadHomeMetricWarnings)을 #지표로 보낸다. 같은 경고(행사, 종류, KST 날)는 하루 한 번 —
//   metric_alert_sent(0094)에 먼저 넣어 잡고, 보내기에 실패하면 푼다.
// 분석 문장(하루 한 번 9시 회차): 끝난 지 ANALYSIS_LOOKBACK_DAYS일 안의 행사 가운데 분석이 없는 것만 한 번 쓴다.
// 결정 기록: docs/decisions/2026-12-08_지표-분석-문장과-나빠짐-알림.md
import { slackEscape } from "@/lib/articles/slack";
import { addDays } from "@/lib/tokki/dates";
import type { MetricWarning } from "@/lib/admin/fair-metrics";
import type { MetricAlertStore } from "@/lib/admin/metric-alert-store";
import type { AnalysisInput, MetricAnalysis } from "@/lib/admin/metric-analysis";

export const ALERT_LABEL: Record<MetricWarning["kind"], string> = {
  "map-fail": "지도 열기 실패",
  "heart-drop": "하트 비율 낮음",
  "event-gap": "앱 이벤트 끊김",
};

export function formatAlert(w: MetricWarning, appUrl: string): string {
  const link = `${appUrl}/admin/metrics?fair=${encodeURIComponent(w.fairId)}`;
  return [`나빠짐: ${ALERT_LABEL[w.kind]}`, slackEscape(w.text), `<${link}|관리자 지표에서 보기>`].join("\n");
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface AlertRunResult {
  sent: number;
  /** 오늘 이미 보낸 경고. */
  skipped: number;
  failed: number;
}

/** 경고마다 하루 한 번 보낸다. dryRun이면 잡지 않고 찍기만 한다(post가 찍는다). */
export async function sendMetricAlerts(input: {
  warnings: MetricWarning[];
  day: string;
  store: MetricAlertStore;
  post: (text: string) => Promise<unknown>;
  appUrl: string;
  dryRun: boolean;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}): Promise<AlertRunResult> {
  const out: AlertRunResult = { sent: 0, skipped: 0, failed: 0 };
  for (const w of input.warnings) {
    const key = { fairId: w.fairId, kind: w.kind, day: input.day };
    const text = formatAlert(w, input.appUrl);
    if (input.dryRun) {
      await input.post(text);
      out.sent += 1;
      continue;
    }
    let claimed: boolean;
    try {
      claimed = await input.store.claimAlert(key, w.text);
    } catch (e) {
      out.failed += 1;
      input.log?.("바로 알림 기록을 잡지 못해 보내지 않았어요. 다음 회차에 다시 봐요", { fairId: w.fairId, kind: w.kind, error: errText(e) });
      continue;
    }
    if (!claimed) {
      out.skipped += 1;
      continue;
    }
    try {
      await input.post(text);
      out.sent += 1;
    } catch (e) {
      out.failed += 1;
      input.log?.("바로 알림을 보내지 못했어요. 잡은 줄을 풀고 다음 회차에 다시 보내요", { fairId: w.fairId, kind: w.kind, error: errText(e) });
      try {
        await input.store.releaseAlert(key);
      } catch (re) {
        // 풀지 못하면 그날 그 경고는 다시 가지 않는다. 사람이 metric_alert_sent 그 줄을 지우면 다음 회차에 간다.
        input.log?.("잡은 줄을 풀지 못했어요. 오늘 이 경고는 다시 가지 않아요(metric_alert_sent 그 줄을 지우면 다시 가요)", {
          fairId: w.fairId,
          kind: w.kind,
          day: input.day,
          error: errText(re),
        });
      }
    }
  }
  return out;
}

/** 끝난 지 며칠 안의 행사까지 분석을 쓰나. 맥이 며칠 꺼져 있어도 따라잡게 둔 여유. */
export const ANALYSIS_LOOKBACK_DAYS = 14;

/** 분석을 쓸 행사: 끝난 날이 [today - 14, today - 1] 안. 이미 쓴 행사는 저장소에서 거른다. */
export function fairsToAnalyze<T extends { endDate: string; startDate: string }>(fairs: T[], today: string): T[] {
  const from = addDays(today, -ANALYSIS_LOOKBACK_DAYS);
  return fairs.filter((f) => {
    const end = (f.endDate || f.startDate).slice(0, 10);
    return end >= from && end < today;
  });
}

export interface AnalysisRunResult {
  written: MetricAnalysis[];
  /** 이미 쓴 행사 수. */
  existing: number;
  failed: number;
}

/**
 * 분석이 없는 끝난 행사마다 한 번 쓴다. build는 숫자(AnalysisInput)를, make는 분석 하나를 만든다(표본이 적으면 모델을 부르지 않음).
 * dryRun이면 저장하지 않는다. make가 던지면(claude 실패) 저장하지 않고 다음 회차에 다시 쓴다.
 */
export async function writeFairAnalyses<T extends { id: string; name: string; endDate: string; startDate: string }>(input: {
  fairs: T[];
  today: string;
  store: MetricAlertStore;
  build: (fair: T) => Promise<AnalysisInput | null>;
  make: (input: AnalysisInput) => Promise<MetricAnalysis>;
  dryRun: boolean;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}): Promise<AnalysisRunResult> {
  const out: AnalysisRunResult = { written: [], existing: 0, failed: 0 };
  for (const fair of fairsToAnalyze(input.fairs, input.today)) {
    try {
      // 읽기 오류도 이 행사만 실패로 세고 넘어간다(9시 회차 지표는 이미 보낸 뒤라 회차 전체를 실패로 끝내지 않는다).
      if (await input.store.getAnalysis(fair.id)) {
        out.existing += 1;
        continue;
      }
      const numbers = await input.build(fair);
      if (!numbers) {
        out.failed += 1;
        input.log?.("앱 기록을 읽지 못해 분석을 미뤄요", { fair: fair.name });
        continue;
      }
      const a = await input.make(numbers);
      if (!input.dryRun && !(await input.store.insertAnalysis(a))) {
        out.existing += 1;
        continue;
      }
      out.written.push(a);
    } catch (e) {
      out.failed += 1;
      input.log?.("분석을 쓰지 못했어요. 다음 회차에 다시 써요", { fair: fair.name, error: errText(e) });
    }
  }
  return out;
}
