import { describe, expect, it } from "vitest";
import { addDays, daysBetween, kstToday, resolveMonthDay } from "./dates";
import { recommendTasks, TOKKI_RECIPE } from "./recipe";

describe("날짜 계산", () => {
  it("달과 해를 넘어 더하고 뺀다", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(daysBetween("2026-12-02", "2027-01-01")).toBe(30);
  });

  it("KST로 오늘을 정한다(UTC 15시 = KST 다음 날 0시)", () => {
    expect(kstToday(Date.parse("2026-12-02T14:59:00Z"))).toBe("2026-12-02");
    expect(kstToday(Date.parse("2026-12-02T15:00:00Z"))).toBe("2026-12-03");
  });

  it("해 없는 날짜: 60일 넘게 지났으면 다음 해, 아니면 올해", () => {
    expect(resolveMonthDay(12, 10, "2026-12-02")).toBe("2026-12-10");
    expect(resolveMonthDay(11, 30, "2026-12-02")).toBe("2026-11-30");
    expect(resolveMonthDay(1, 5, "2026-12-20")).toBe("2027-01-05");
    expect(resolveMonthDay(2, 30, "2026-12-02")).toBeNull();
    expect(resolveMonthDay(13, 1, "2026-12-02")).toBeNull();
  });
});

describe("추천 틀", () => {
  const fair = { id: "ex1", startDate: "2027-01-15", endDate: "2027-01-18" };

  it("D-n은 첫날, D+2는 마지막 날 기준으로 잡는다", () => {
    const { tasks, skipped } = recommendTasks(fair, "2026-12-01");
    expect(skipped).toEqual([]);
    expect(tasks.map((t) => [t.recipeKey, t.dueOn])).toEqual([
      ["D-30", "2026-12-16"],
      ["D-21", "2026-12-25"],
      ["D-10", "2027-01-05"],
      ["D-7", "2027-01-08"],
      ["D-3", "2027-01-12"],
      ["D-day", "2027-01-15"],
      ["D+2", "2027-01-20"],
    ]);
    expect(tasks.every((t) => t.source === "auto" && t.exhibitionId === "ex1")).toBe(true);
    expect(tasks[0].title).toBe("참가 브랜드 인입");
  });

  it("마감이 지난 단계는 빼고 알린다. 오늘 마감은 남긴다", () => {
    const { tasks, skipped } = recommendTasks(fair, "2027-01-05");
    expect(skipped.map((s) => s.key)).toEqual(["D-30", "D-21"]);
    expect(tasks[0]).toMatchObject({ recipeKey: "D-10", dueOn: "2027-01-05" });
  });

  it("틀을 바꾸면 그대로 만든다(Ted가 고칠 곳은 상수 한 곳)", () => {
    const { tasks } = recommendTasks(fair, "2026-12-01", [{ key: "D-5", title: "굿즈 확인", from: "start", offset: -5 }]);
    expect(tasks).toEqual([{ title: "굿즈 확인", dueOn: "2027-01-10", exhibitionId: "ex1", source: "auto", recipeKey: "D-5", assignee: null }]);
    expect(TOKKI_RECIPE.map((s) => s.key)).toEqual(["D-30", "D-21", "D-10", "D-7", "D-3", "D-day", "D+2"]);
  });
});
