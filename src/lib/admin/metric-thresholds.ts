// 지표 나빠짐 기준과 분석 문장 표본 기준을 모은 곳(2026-12-08 Ted PRD 인터뷰 14). 순수.
//
// 기준 숫자는 여기 한 곳에만 둔다. 지표 화면, 홈 경고 줄, 지표부엉이 바로 알림, 분석 문장이 모두 이 값을 쓴다.
// 관리자(지표 > 행사별 맨 아래 "나빠짐 기준")에서 바꾸면 metric_alert_setting(0093)에 한 줄로 남고, 없으면 기본값이다.
// 결정 기록: docs/decisions/2026-12-08_지표-분석-문장과-나빠짐-알림.md
import { z } from "zod";

export interface MetricThresholds {
  /** 지도 열기 실패 비율(iOS 실패 / iOS 지도 연 시도)이 이 값을 넘으면 나빠짐. 0.05 = 5%. */
  mapFailRate: number;
  /** 하트 남긴 비율이 직전 행사(개막 후 같은 날수)보다 이 비율 넘게 낮으면 나빠짐. 0.3 = 30%. */
  heartDrop: number;
  /**
   * 최소 표본. 실패 비율은 iOS 지도 연 시도가, 하트 비교는 두 행사 모두 지도 연 사람이, 이벤트 끊김은 그 행사 지도 연 사람이
   * 이만큼 있어야 본다. 분석 문장도 지도 연 사람이 이보다 적으면 "판단 보류"로 둔다.
   */
  minSample: number;
  /** 행사 운영 시간 안에 이 시간 동안 그 행사 앱 이벤트가 0건이면 나빠짐(이벤트 끊김). */
  eventGapHours: number;
  /** 행사 운영 시간(KST 시). 행사 표에 운영 시간이 없어 모든 행사에 같은 값을 쓴다. */
  openHour: number;
  closeHour: number;
}

export const DEFAULT_THRESHOLDS: MetricThresholds = {
  mapFailRate: 0.05,
  heartDrop: 0.3,
  minSample: 30,
  eventGapHours: 2,
  openHour: 10,
  closeHour: 18,
};

/** 관리자에서 받는 모양. 비율은 0~1. 운영 끝은 시작보다 늦어야 하고 끊김 시간이 그 사이에 들어가야 한다. */
const thresholdsShape = z
  .object({
    mapFailRate: z.number().min(0.01).max(0.5),
    heartDrop: z.number().min(0.05).max(0.9),
    minSample: z.number().int().min(5).max(1000),
    eventGapHours: z.number().int().min(1).max(12),
    openHour: z.number().int().min(0).max(23),
    closeHour: z.number().int().min(1).max(24),
  })
  .strict();
export const thresholdsSchema = thresholdsShape.refine((t) => t.closeHour - t.openHour >= t.eventGapHours, { message: "운영 시간이 끊김 시간보다 짧아요" });

/** 저장된 값을 읽는다. 칸이 빠졌거나 범위를 벗어나면 그 칸만 기본값으로 둔다(저장한 다른 칸은 살린다). */
export function parseThresholds(raw: unknown): MetricThresholds {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_THRESHOLDS };
  const shape = thresholdsShape.shape;
  for (const k of Object.keys(DEFAULT_THRESHOLDS) as (keyof MetricThresholds)[]) {
    const v = shape[k].safeParse(r[k]);
    if (v.success) out[k] = v.data;
  }
  return thresholdsSchema.safeParse(out).success ? out : { ...DEFAULT_THRESHOLDS };
}

const p100 = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** 화면 아래 기준 설명 한 줄(해요체). */
export function describeThresholds(t: MetricThresholds): string {
  return (
    `지도 열기 실패 비율 ${p100(t.mapFailRate)} 넘음(iOS 지도 연 시도 ${t.minSample}번 이상일 때만, 분자와 분모 모두 iOS만. 웹은 성공만 보내요), ` +
    `하트 남긴 비율이 직전 행사보다 ${p100(t.heartDrop)} 넘게 낮음(개막 후 같은 날수, 두 행사 모두 지도 연 사람 ${t.minSample}명 이상일 때만), ` +
    `운영 시간 ${t.openHour}시~${t.closeHour}시 안에 ${t.eventGapHours}시간 동안 그 행사 앱 이벤트 0건(지도 연 사람 ${t.minSample}명 이상인 행사만)`
  );
}
