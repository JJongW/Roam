import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, describeThresholds, parseThresholds, thresholdsSchema } from "./metric-thresholds";

describe("나빠짐 기준(metric-thresholds)", () => {
  it("기본값은 Ted 12-08 첫판: 실패 5%, 하트 30% 낮음, 최소 표본 30, 2시간 끊김", () => {
    expect(DEFAULT_THRESHOLDS).toMatchObject({ mapFailRate: 0.05, heartDrop: 0.3, minSample: 30, eventGapHours: 2 });
  });

  it("저장 값은 칸마다 읽고, 빠졌거나 범위를 벗어난 칸만 기본값", () => {
    expect(parseThresholds(null)).toEqual(DEFAULT_THRESHOLDS);
    expect(parseThresholds({ mapFailRate: 0.1, heartDrop: 7, minSample: "x" })).toEqual({ ...DEFAULT_THRESHOLDS, mapFailRate: 0.1 });
  });

  it("운영 시간이 끊김 시간보다 짧으면 받지 않는다", () => {
    expect(thresholdsSchema.safeParse({ ...DEFAULT_THRESHOLDS, openHour: 17, closeHour: 18 }).success).toBe(false);
    expect(thresholdsSchema.safeParse({ ...DEFAULT_THRESHOLDS, extra: 1 }).success).toBe(false);
    expect(parseThresholds({ ...DEFAULT_THRESHOLDS, openHour: 17, closeHour: 18 })).toEqual(DEFAULT_THRESHOLDS);
  });

  it("설명 문장은 해요체이고 가운뎃점과 전시가 없다", () => {
    const t = describeThresholds(DEFAULT_THRESHOLDS);
    expect(t).toContain("5%");
    expect(t).toContain("30%");
    expect(t).toContain("10시~18시");
    expect(t).not.toMatch(/·|전시/);
  });
});
