import { describe, expect, it, vi } from "vitest";
import { createMemoryMetricAlertStore } from "@/lib/admin/metric-alert-store";
import type { MetricWarning } from "@/lib/admin/fair-metrics";
import type { MetricAnalysis } from "@/lib/admin/metric-analysis";
import { fairsToAnalyze, formatAlert, sendMetricAlerts, writeFairAnalyses } from "./alerts";

const W: MetricWarning = { fairId: "f1", kind: "map-fail", text: "새해 준비상점 지도 열기 실패 비율이 7.0%예요(<기준> 5%)" };

describe("바로 알림(sendMetricAlerts)", () => {
  it("같은 경고는 하루 한 번. 다음 날은 다시 보낸다", async () => {
    const store = createMemoryMetricAlertStore();
    const post = vi.fn(async () => ({}));
    const base = { store, post, appUrl: "https://roam.ai.kr", dryRun: false };
    expect(await sendMetricAlerts({ ...base, warnings: [W], day: "2026-12-05" })).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(await sendMetricAlerts({ ...base, warnings: [W], day: "2026-12-05" })).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(await sendMetricAlerts({ ...base, warnings: [{ ...W, kind: "event-gap" }], day: "2026-12-05" })).toMatchObject({ sent: 1 });
    expect(await sendMetricAlerts({ ...base, warnings: [W], day: "2026-12-06" })).toMatchObject({ sent: 1 });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("보내기에 실패하면 잡은 것을 풀어 다음 회차에 다시 보낸다", async () => {
    const store = createMemoryMetricAlertStore();
    const base = { store, appUrl: "https://roam.ai.kr", dryRun: false, warnings: [W], day: "2026-12-05" };
    expect(await sendMetricAlerts({ ...base, post: async () => Promise.reject(new Error("ratelimited")) })).toMatchObject({ failed: 1 });
    expect(await sendMetricAlerts({ ...base, post: async () => ({}) })).toMatchObject({ sent: 1 });
  });

  it("잡기 실패는 보내지 않고, 풀기 실패는 로그를 남긴다", async () => {
    const store = createMemoryMetricAlertStore();
    const log = vi.fn();
    const base = { appUrl: "x", dryRun: false, warnings: [W], day: "2026-12-05", log };
    const post = vi.fn(async () => ({}));
    expect(await sendMetricAlerts({ ...base, post, store: { ...store, claimAlert: async () => Promise.reject(new Error("db")) } })).toMatchObject({ failed: 1, sent: 0 });
    expect(post).not.toHaveBeenCalled();
    const r = await sendMetricAlerts({
      ...base,
      post: async () => Promise.reject(new Error("slack")),
      store: { ...store, releaseAlert: async () => Promise.reject(new Error("db")) },
    });
    expect(r).toMatchObject({ failed: 1 });
    expect(log.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([expect.stringContaining("풀지 못했어요")]));
  });

  it("dry-run은 잡지 않는다", async () => {
    const store = createMemoryMetricAlertStore();
    await sendMetricAlerts({ store, post: async () => ({}), appUrl: "x", dryRun: true, warnings: [W], day: "2026-12-05" });
    expect(store.sent.size).toBe(0);
  });

  it("메시지: 종류, 슬랙 글자 막기, 관리자 지표 링크", () => {
    const t = formatAlert(W, "https://roam.ai.kr");
    expect(t.split("\n")).toEqual([
      "나빠짐: 지도 열기 실패",
      "새해 준비상점 지도 열기 실패 비율이 7.0%예요(&lt;기준&gt; 5%)",
      "<https://roam.ai.kr/admin/metrics?fair=f1|관리자 지표에서 보기>",
    ]);
    expect(t).not.toMatch(/·|전시/);
  });
});

describe("분석 문장 회차(writeFairAnalyses)", () => {
  const fair = (id: string, end: string) => ({ id, name: id, startDate: end, endDate: end });
  const made = (fairId: string): MetricAnalysis => ({ fairId, status: "hold", sentences: [], facts: [], reason: "r", dropped: 0, writtenAt: "t" });

  it("끝난 지 14일 안, 오늘 끝나지 않은 행사만", () => {
    expect(fairsToAnalyze([fair("a", "2026-12-07"), fair("b", "2026-12-08"), fair("c", "2026-11-24"), fair("d", "2026-11-23")], "2026-12-08").map((f) => f.id)).toEqual(["a", "c"]);
  });

  it("한 번만 쓴다. 숫자를 못 읽거나 쓰기가 실패하면 저장하지 않고 다음에 다시", async () => {
    const store = createMemoryMetricAlertStore();
    const make = vi.fn(async (i: { fair: { id: string } }) => made(i.fair.id));
    const fairs = [fair("a", "2026-12-07"), fair("b", "2026-12-07"), fair("c", "2026-12-07")];
    const build = async (f: { id: string; name: string; startDate: string; endDate: string }) => (f.id === "b" ? null : ({ fair: f } as never));
    const r1 = await writeFairAnalyses({
      fairs,
      today: "2026-12-08",
      store,
      build,
      make: async (i) => (i.fair.id === "c" ? Promise.reject(new Error("claude")) : make(i)),
      dryRun: false,
    });
    expect(r1).toMatchObject({ existing: 0, failed: 2 });
    expect(r1.written.map((a) => a.fairId)).toEqual(["a"]);
    const r2 = await writeFairAnalyses({ fairs, today: "2026-12-08", store, build, make, dryRun: false });
    expect(r2).toMatchObject({ existing: 1, failed: 1 });
    expect(r2.written.map((a) => a.fairId)).toEqual(["c"]);
  });

  it("분석 읽기 오류는 그 행사만 실패로 세고 던지지 않는다", async () => {
    const store = createMemoryMetricAlertStore();
    const r = await writeFairAnalyses({
      fairs: [fair("a", "2026-12-07"), fair("b", "2026-12-07")],
      today: "2026-12-08",
      store: { ...store, getAnalysis: async (id: string) => (id === "a" ? Promise.reject(new Error("db")) : null) },
      build: async (f) => ({ fair: f }) as never,
      make: async (i) => made(i.fair.id),
      dryRun: false,
    });
    expect(r).toMatchObject({ failed: 1 });
    expect(r.written.map((a) => a.fairId)).toEqual(["b"]);
  });

  it("dry-run은 저장하지 않는다", async () => {
    const store = createMemoryMetricAlertStore();
    await writeFairAnalyses({ fairs: [fair("a", "2026-12-07")], today: "2026-12-08", store, build: async (f) => ({ fair: f }) as never, make: async () => made("a"), dryRun: true });
    expect(store.analyses.size).toBe(0);
  });
});
