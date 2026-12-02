import { describe, expect, it } from "vitest";
import { gridRange, monthGrid, monthLabel, monthParam, shiftMonth } from "./calendar";

const TODAY = "2026-12-02";

describe("어드민 할 일 달력 칸", () => {
  it("달 읽기와 넘기기", () => {
    expect(monthParam("2027-01", TODAY)).toBe("2027-01");
    expect(monthParam("2027-13", TODAY)).toBe("2026-12");
    expect(monthParam("abc", TODAY)).toBe("2026-12");
    expect(monthParam(undefined, TODAY)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-03", -14)).toBe("2025-01");
    expect(monthLabel("2026-12")).toBe("2026년 12월");
  });

  it("2026년 12월은 11/29(일)부터 1/2(토)까지 5주", () => {
    expect(gridRange("2026-12")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
    const weeks = monthGrid("2026-12", TODAY, [], []);
    expect(weeks).toHaveLength(5);
    expect(weeks[0].days[0]).toMatchObject({ date: "2026-11-29", inMonth: false });
    expect(weeks[0].days[3]).toMatchObject({ date: "2026-12-02", day: 2, inMonth: true, isToday: true });
    expect(weeks[4].days[6]).toMatchObject({ date: "2027-01-02", inMonth: false });
  });

  it("1일이 일요일이고 끝날이 토요일이면 앞뒤 칸이 없다(2026년 2월은 4주)", () => {
    expect(gridRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthGrid("2026-02", TODAY, [], [])).toHaveLength(4);
  });

  it("할 일은 마감일 칸에, 달력 밖 마감은 싣지 않는다", () => {
    const tasks = [
      { id: "a", dueOn: "2026-12-10" },
      { id: "b", dueOn: "2026-12-10" },
      { id: "c", dueOn: "2026-11-30" },
      { id: "d", dueOn: "2027-02-01" },
    ];
    const weeks = monthGrid("2026-12", TODAY, [], tasks);
    const all = weeks.flatMap((w) => w.days);
    expect(all.find((d) => d.date === "2026-12-10")!.tasks.map((t) => t.id)).toEqual(["a", "b"]);
    expect(all.find((d) => d.date === "2026-11-30")!.tasks.map((t) => t.id)).toEqual(["c"]);
    expect(all.flatMap((d) => d.tasks).map((t) => t.id)).not.toContain("d");
  });

  it("박람회 막대는 주마다 자르고, 겹치면 줄을 나눈다", () => {
    const fairs = [
      { id: "long", name: "긴 페어", startDate: "2026-12-04", endDate: "2026-12-08" }, // 금~화, 주를 넘는다
      { id: "mid", name: "문구전", startDate: "2026-12-05", endDate: "2026-12-06" }, // 토~일, long과 겹친다
      { id: "late", name: "늦은 페어", startDate: "2026-12-09", endDate: "2026-12-09" }, // long이 끝난 뒤라 0줄을 다시 쓴다
    ];
    const weeks = monthGrid("2026-12", TODAY, fairs, []);
    // 1주(11/29~12/5)
    expect(weeks[0].bars).toEqual([
      { fairId: "long", name: "긴 페어", start: 5, end: 6, lane: 0, continuesBefore: false, continuesAfter: true },
      { fairId: "mid", name: "문구전", start: 6, end: 6, lane: 1, continuesBefore: false, continuesAfter: true },
    ]);
    expect(weeks[0].lanes).toBe(2);
    // 2주(12/6~12/12)
    expect(weeks[1].bars).toEqual([
      { fairId: "long", name: "긴 페어", start: 0, end: 2, lane: 0, continuesBefore: true, continuesAfter: false },
      { fairId: "mid", name: "문구전", start: 0, end: 0, lane: 1, continuesBefore: true, continuesAfter: false },
      { fairId: "late", name: "늦은 페어", start: 3, end: 3, lane: 0, continuesBefore: false, continuesAfter: false },
    ]);
    expect(weeks[2].bars).toEqual([]);
  });

  it("끝날이 비면 하루짜리로 본다", () => {
    const weeks = monthGrid("2026-12", TODAY, [{ id: "x", name: "하루", startDate: "2026-12-16T00:00:00", endDate: "" }], []);
    expect(weeks[2].bars[0]).toMatchObject({ start: 3, end: 3 });
  });
});
