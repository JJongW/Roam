import { describe, expect, it } from "vitest";
import type { AppEventStat, NewAccount } from "@/lib/types";
import { createMemoryReportSnapshotStore, isDay, isReportBot, reportPath } from "@/lib/reports/snapshot-store";
import { formatDailyReport, type DailyInput } from "./format";
import { buildOwlSnapshot, OWL_SNAPSHOT_VERSION, parseOwlSnapshot } from "./snapshot";

const at = (kst: string) => new Date(`${kst}+09:00`).toISOString();
let seq = 0;
const ev = (over: Partial<AppEventStat> & { name: string; createdAt: string }): AppEventStat => ({
  platform: "web",
  anonId: `dev-${++seq}`,
  userId: null,
  exhibitionId: null,
  boothId: null,
  undo: false,
  ...over,
});

const input: DailyInput = {
  day: "2026-12-01",
  isYesterday: true,
  events: [
    ev({ name: "map_load_result", anonId: "w1", exhibitionId: "ex1", createdAt: at("2026-12-01T10:00:00") }),
    ev({ name: "map_load_result", anonId: "w2", createdAt: at("2026-12-01T10:00:00") }),
    ev({ name: "map_load_result", anonId: "w1", createdAt: at("2026-11-30T10:00:00") }),
    ev({ name: "map_load_result", anonId: "w3", createdAt: at("2026-11-24T10:00:00") }),
    ev({ name: "heart_add", anonId: "w1", exhibitionId: "ex1", boothId: "b1", createdAt: at("2026-12-01T10:01:00") }),
  ],
  accounts: [{ id: "u1", provider: "google", createdAt: at("2026-12-01T11:00:00") }] as NewAccount[],
  fairs: [{ id: "ex1", slug: "newyear", name: "새해 준비상점", startDate: "2026-12-04", endDate: "2026-12-06" }],
};

describe("지표부엉이 하루 스냅샷", () => {
  it("슬랙 보고와 같은 숫자에 전주 칸과 열린 박람회, 점검을 싣는다", () => {
    const report = formatDailyReport(input);
    const snap = buildOwlSnapshot(input, report);
    const row = (label: string) => snap.overall.find((r) => r.label === label)!;
    expect(row("지도 연 사람")).toEqual({ label: "지도 연 사람", cur: { web: 2, ios: 0 }, prev: { web: 1, ios: 0 }, week: { web: 1, ios: 0 } });
    expect(row("새 사용자")).toMatchObject({ cur: { web: 1, ios: 0 }, week: null });
    expect(snap.fairs).toHaveLength(1);
    expect(snap.fairs[0]).toMatchObject({ name: "새해 준비상점", period: "12/4~12/6", phase: "3일 남음" });
    expect(snap.fairs[0].rows.find((r) => r.label === "하트")?.cur).toEqual({ web: 1, ios: 0 });
    expect(snap.checks.find((c) => c.platform === "ios")?.allZero).toBe(true);
    expect(snap.todo).toBe(report.todo);
    expect(snap.slackText).toBe(report.text);
    // 저장한 JSON을 다시 읽어도 같다.
    expect(parseOwlSnapshot(OWL_SNAPSHOT_VERSION, JSON.parse(JSON.stringify(snap)))).toEqual(snap);
  });

  it("모르는 버전이나 모양은 읽지 않는다", () => {
    expect(parseOwlSnapshot(2, {})).toBeNull();
    expect(parseOwlSnapshot(1, { v: 1 })).toBeNull();
  });
});

describe("리포트 스냅샷 저장소", () => {
  it("처음 넣은 날은 덮지 않는다(과거 스냅샷 불변)", async () => {
    const store = createMemoryReportSnapshotStore();
    expect(await store.insert({ bot: "owl", day: "2026-12-01", version: 1, data: { a: 1 } })).toBe(true);
    expect(await store.insert({ bot: "owl", day: "2026-12-01", version: 1, data: { a: 2 } })).toBe(false);
    await store.insert({ bot: "owl", day: "2026-12-03", version: 1, data: {} });
    await store.insert({ bot: "chamsae", day: "2026-12-02", version: 1, data: {} });
    expect((await store.get("owl", "2026-12-01"))?.data).toEqual({ a: 1 });
    expect(await store.listDays("owl")).toEqual(["2026-12-03", "2026-12-01"]);
    expect(await store.get("chamsae", "2026-12-01")).toBeNull();
  });

  it("주소와 입력 검사", () => {
    expect(reportPath("owl", "2026-12-22")).toBe("/reports/owl/2026-12-22");
    expect(isReportBot("owl")).toBe(true);
    expect(isReportBot("tokki")).toBe(false);
    expect(isDay("2026-12-22")).toBe(true);
    expect(isDay("2026-13-40")).toBe(false);
    expect(isDay("../x")).toBe(false);
  });
});
