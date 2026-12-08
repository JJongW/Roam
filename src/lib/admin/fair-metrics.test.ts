import { describe, expect, it } from "vitest";
import type { AppEventStat } from "@/lib/types";
import { mapLoadFailure, peopleFunnel, topBoothsByHeartPeople } from "@/lib/owl/metrics";
import { eventsCsv } from "./metrics-csv";
import {
  compareDays,
  compareWithPrevious,
  alignPrevious,
  dailySeries,
  duringFair,
  eventGapWarning,
  firstSeenVersions,
  fairNumbers,
  fairWindow,
  metricWarnings,
  phaseOn,
  previousFair,
  stageText,
} from "./fair-metrics";

// 날짜는 KST 정오로 둔다(UTC 03:00).
const ev = (name: string, day: string, device: string, extra: Partial<AppEventStat> = {}): AppEventStat => ({
  name,
  platform: "ios",
  anonId: device,
  userId: null,
  exhibitionId: "f1",
  boothId: null,
  undo: false,
  loadOk: name === "map_load_result" ? true : null,
  createdAt: `${day}T03:00:00.000Z`,
  ...extra,
});

const FAIR = { id: "f1", name: "새해 준비상점", startDate: "2026-12-04", endDate: "2026-12-06" };
const PREV = { id: "f0", name: "서울디자인페스티벌", startDate: "2026-11-26", endDate: "2026-11-29" };

describe("사람 단위 퍼널(owl/metrics)", () => {
  it("같은 기기를 따라 센다. 하트 없이 다녀왔어요만 남긴 기기와 되돌린 하트는 빠진다", () => {
    const rows = [
      ev("map_load_result", "2026-12-04", "a"),
      ev("map_load_result", "2026-12-04", "a"),
      ev("heart_add", "2026-12-04", "a"),
      ev("heart_add", "2026-12-04", "a", { boothId: "b2" }),
      ev("visit_mark", "2026-12-04", "a"),
      ev("map_load_result", "2026-12-04", "b"),
      ev("visit_mark", "2026-12-04", "b"),
      ev("map_load_result", "2026-12-04", "c"),
      ev("heart_add", "2026-12-04", "c", { undo: true }),
      ev("heart_add", "2026-12-04", "d"), // 지도를 열지 않음
      ev("map_load_result", "2026-12-04", "a", { platform: "web" }), // 다른 플랫폼은 다른 기기
    ];
    expect(peopleFunnel(rows)).toEqual({ mapOpen: 4, heart: 1, visit: 1 });
  });

  it("지도 열기 실패 비율은 iOS 건수만, ok가 없는 옛 줄은 실패로 세지 않는다", () => {
    const rows = [
      ev("map_load_result", "2026-12-04", "a", { loadOk: false }),
      ev("map_load_result", "2026-12-04", "a"),
      ev("map_load_result", "2026-12-04", "b", { loadOk: null }),
      ev("map_load_result", "2026-12-04", "w", { platform: "web", loadOk: true }), // 웹은 분모에도 넣지 않는다
      ev("heart_add", "2026-12-04", "a"),
    ];
    expect(mapLoadFailure(rows)).toEqual({ num: 1, den: 3 });
  });

  it("부스 하트 순위는 사람 수", () => {
    const rows = [
      ev("heart_add", "2026-12-04", "a", { boothId: "b1" }),
      ev("heart_add", "2026-12-04", "a", { boothId: "b1" }),
      ev("heart_add", "2026-12-04", "b", { boothId: "b2" }),
      ev("heart_add", "2026-12-04", "c", { boothId: "b2" }),
    ];
    expect(topBoothsByHeartPeople(rows)).toEqual([
      { boothId: "b2", count: 2 },
      { boothId: "b1", count: 1 },
    ]);
  });
});

describe("행사 지표", () => {
  it("단계와 읽을 기간", () => {
    expect(phaseOn(FAIR, "2026-12-03")).toBe("before");
    expect(phaseOn(FAIR, "2026-12-06")).toBe("during");
    expect(phaseOn(FAIR, "2026-12-07")).toBe("after");
    expect(stageText(FAIR, "2026-12-07")).toBe("끝난 지 1일이에요");
    expect(stageText(FAIR, "2026-12-05")).toBe("기간 중 2일째예요");
    expect(stageText(FAIR, "2026-12-01")).toBe("개막까지 3일 남았어요");
    expect(fairWindow(FAIR, "2026-12-07")).toEqual({ from: "2026-11-27", to: "2026-12-07" });
    expect(fairWindow(FAIR, "2026-12-20")).toEqual({ from: "2026-11-27", to: "2026-12-09" });
  });

  it("직전 행사는 개막 전에 가장 늦게 끝난 것, 비교 날수는 지난 날수와 직전 기간 중 짧은 쪽", () => {
    const later = { id: "f2", name: "홈테이블데코페어", startDate: "2026-12-17", endDate: "2026-12-20" };
    expect(previousFair(FAIR, [PREV, FAIR, later])?.id).toBe("f0");
    expect(previousFair(PREV, [PREV, FAIR])).toBeNull();
    expect(compareDays(FAIR, PREV, "2026-12-03")).toBeNull();
    expect(compareDays(FAIR, PREV, "2026-12-05")).toBe(2);
    expect(compareDays(FAIR, PREV, "2026-12-10")).toBe(3);
    expect(compareDays(PREV, FAIR, "2026-12-10")).toBe(3);
  });

  it("날짜별 추이는 구간과 점(개막은 바깥 변화, 카드뉴스 게시는 우리가 한 일)", () => {
    const rows = [ev("map_load_result", "2026-12-04", "a"), ev("map_load_result", "2026-12-04", "b"), ev("map_load_result", "2026-12-02", "a")];
    const s = dailySeries(rows, FAIR, "2026-12-07", [{ title: "#12", postedAt: "2026-12-02T09:00:00.000Z" }]);
    expect(s[0].day).toBe("2026-11-27");
    expect(s.at(-1)?.day).toBe("2026-12-07");
    const open = s.find((p) => p.day === "2026-12-04")!;
    expect(open).toMatchObject({ phase: "during", mapOpen: 2, markers: [{ kind: "outside", label: "개막" }] });
    expect(s.find((p) => p.day === "2026-12-02")).toMatchObject({ phase: "before", mapOpen: 1, markers: [{ kind: "ours", label: "카드뉴스 게시: #12" }] });
  });

  it("나빠짐: 실패 비율 5% 넘음, 하트 비율이 직전보다 30% 넘게 낮음", () => {
    const devs = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
    const cur = [
      ...devs("c", 40).map((d) => ev("map_load_result", "2026-12-04", d)),
      ...devs("c", 3).map((d) => ev("map_load_result", "2026-12-04", d, { loadOk: false })),
      ...devs("c", 4).map((d) => ev("heart_add", "2026-12-04", d)),
    ];
    const prev = [
      ...devs("p", 40).map((d) => ev("map_load_result", "2026-11-26", d, { exhibitionId: "f0" })),
      ...devs("p", 16).map((d) => ev("heart_add", "2026-11-26", d, { exhibitionId: "f0" })),
    ];
    const today = "2026-12-04";
    const cmp = compareWithPrevious(FAIR, cur, PREV, prev, today);
    expect(cmp?.days).toBe(1);
    const w = metricWarnings(FAIR, fairNumbers(duringFair(cur, FAIR, today)), cmp);
    expect(w.map((x) => x.kind)).toEqual(["map-fail", "heart-drop"]);
    expect(w[0].text).toContain("7.0%");
    expect(w[0].text).toContain("실패는 iOS 기록만");
    expect(w[1].text).toContain("직전 행사 서울디자인페스티벌 40.0%");
    // 기준 안이면 뜨지 않는다.
    const fine = [...devs("c", 40).map((d) => ev("map_load_result", "2026-12-04", d)), ...devs("c", 15).map((d) => ev("heart_add", "2026-12-04", d))];
    expect(metricWarnings(FAIR, fairNumbers(fine), compareWithPrevious(FAIR, fine, PREV, prev, today))).toEqual([]);
  });

  it("최소 표본: 시도 30번 미만이면 실패 경고 없음, 어느 쪽이든 지도 연 사람 30명 미만이면 하트 비교 없음", () => {
    const devs = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
    const few = [...devs("c", 20).map((d) => ev("map_load_result", "2026-12-04", d, { loadOk: false })), ev("heart_add", "2026-12-04", "c0")];
    // 웹 시도는 최소 표본 30번에 세지 않는다: iOS 20번(다 실패) + 웹 40번이어도 실패 경고 없음.
    const withWeb = [...few, ...devs("w", 40).map((d) => ev("map_load_result", "2026-12-04", d, { platform: "web", loadOk: true }))];
    expect(fairNumbers(withWeb).mapFail).toEqual({ num: 20, den: 20 });
    expect(metricWarnings(FAIR, fairNumbers(withWeb), null)).toEqual([]);
    const prev = [
      ...devs("p", 40).map((d) => ev("map_load_result", "2026-11-26", d, { exhibitionId: "f0" })),
      ...devs("p", 30).map((d) => ev("heart_add", "2026-11-26", d, { exhibitionId: "f0" })),
    ];
    const today = "2026-12-04";
    expect(metricWarnings(FAIR, fairNumbers(few), compareWithPrevious(FAIR, few, PREV, prev, today))).toEqual([]);
  });

  it("문구에 가운뎃점과 전시가 없다", () => {
    const w = metricWarnings(FAIR, fairNumbers([ev("map_load_result", "2026-12-04", "a", { loadOk: false })]), null);
    expect(JSON.stringify(w)).not.toMatch(/·|전시/);
  });
});

describe("선 그래프 겹치기와 점(인터뷰 15)", () => {
  it("폐막 점, 직전 행사 선은 개막 후 같은 날수로 맞춘다", () => {
    const cur = dailySeries([], FAIR, "2026-12-07", []);
    expect(cur.find((p) => p.day === "2026-12-06")?.markers).toEqual([{ kind: "outside", label: "폐막" }]);
    const prevRows = [ev("map_load_result", "2026-11-26", "p1", { exhibitionId: "f0" }), ev("map_load_result", "2026-11-27", "p1", { exhibitionId: "f0" }), ev("map_load_result", "2026-11-27", "p2", { exhibitionId: "f0" })];
    const prevSeries = dailySeries(prevRows, PREV, "2026-12-07", []);
    const aligned = alignPrevious(cur, FAIR, prevSeries, PREV);
    // 개막 날(12-04)에는 직전 행사 개막 날(11-26), 둘째 날(12-05)에는 11-27.
    expect(aligned.find((p) => p.day === "2026-12-04")?.prevMapOpen).toBe(1);
    expect(aligned.find((p) => p.day === "2026-12-05")?.prevMapOpen).toBe(2);
    // 직전 행사 범위(개막 7일 전부터 끝난 뒤 3일) 밖이면 null.
    expect(alignPrevious(cur, FAIR, prevSeries.slice(0, 3), PREV).find((p) => p.day === "2026-12-07")?.prevMapOpen).toBeNull();
  });

  it("iOS 새 버전은 처음 보인 날에 점. 읽은 첫날에 이미 있던 버전은 빼요", () => {
    const rows = [
      ev("map_load_result", "2026-11-27", "a", { appVersion: "1.0.1" }),
      ev("map_load_result", "2026-12-05", "b", { appVersion: "1.0.2" }),
      ev("map_load_result", "2026-12-06", "c", { appVersion: "1.0.2" }),
      ev("map_load_result", "2026-12-05", "w", { platform: "web", appVersion: "web-9" }),
    ];
    const rel = firstSeenVersions(rows, "2026-11-27");
    expect(rel).toEqual([{ day: "2026-12-05", label: "iOS 1.0.2 처음 보임" }]);
    const s = dailySeries(rows, FAIR, "2026-12-07", [], rel);
    expect(s.find((p) => p.day === "2026-12-05")?.markers).toEqual([{ kind: "ours", label: "iOS 1.0.2 처음 보임" }]);
  });
});

describe("이벤트 끊김(인터뷰 14)", () => {
  const devs = (n: number) => Array.from({ length: n }, (_, i) => ev("map_load_result", "2026-12-05", `d${i}`, { createdAt: "2026-12-05T01:30:00.000Z" }));
  const kst = (hhmm: string) => Date.parse(`2026-12-05T${hhmm}:00+09:00`);
  const rows = devs(30); // KST 10:30에 30명
  const during = fairNumbers(rows);

  it("운영 시간 안 2시간 동안 0건이면 뜬다", () => {
    const w = eventGapWarning(FAIR, rows, during, kst("13:00"));
    expect(w?.kind).toBe("event-gap");
    expect(w?.text).toContain("2시간 동안 0건");
    expect(w?.text).toContain("오늘 마지막 기록 10:30");
    expect(w?.text).not.toMatch(/·|전시/);
  });

  it("2시간 안에 기록이 있거나, 운영 시간 밖이거나, 표본이 적거나, 기간이 아니면 안 뜬다", () => {
    expect(eventGapWarning(FAIR, rows, during, kst("12:00"))).toBeNull();
    expect(eventGapWarning(FAIR, rows, during, kst("11:30"))).toBeNull(); // 9:30부터라 운영 시작 전이 섞임
    expect(eventGapWarning(FAIR, rows, during, kst("18:30"))).toBeNull();
    expect(eventGapWarning(FAIR, rows.slice(0, 29), fairNumbers(rows.slice(0, 29)), kst("13:00"))).toBeNull();
    expect(eventGapWarning(FAIR, rows, during, Date.parse("2026-12-08T13:00:00+09:00"))).toBeNull();
  });

  it("기준은 관리자에서 바꾼 값을 쓴다", () => {
    const t = { mapFailRate: 0.05, heartDrop: 0.3, minSample: 10, eventGapHours: 1, openHour: 9, closeHour: 20 };
    expect(eventGapWarning(FAIR, rows, during, kst("12:00"), t)?.text).toContain("1시간 동안 0건");
    expect(metricWarnings(FAIR, fairNumbers([ev("map_load_result", "2026-12-04", "a", { loadOk: false })]), null, { ...t, minSample: 1 })[0]?.kind).toBe("map-fail");
  });
});

describe("원본 기록", () => {
  it("칸 이름, 부스 이름, 수식 막기, 계정 id 없음", () => {
    const csv = eventsCsv([ev("heart_add", "2026-12-04", "a", { boothId: "b1", userId: "u1" })], new Map([["b1", "=감도, 공방"]]));
    const [head, row] = csv.replace(/^﻿/, "").trim().split("\n");
    expect(head).toBe("received_at,kst_day,name,platform,device,booth_id,booth_name,undo,load_ok");
    expect(row).toContain(`"'=감도, 공방"`);
    expect(csv).not.toContain("u1");
  });
});
