import { describe, it, expect } from "vitest";
import { addDaysISO, buildFairPickerList, fairDateRange, matchesFairQuery } from "./fair-bar-order";

const f = (id: string, startDate: string, endDate: string, name = id, slug = id) => ({ id, slug, name, startDate, endDate });
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

const today = "2026-12-09";
const fairs = [
  f("y2027-late", "2027-05-01", "2027-05-03"),
  f("y2027-early", "2027-01-10", "2027-01-12"),
  f("newyear", "2026-12-04", "2026-12-06", "새해 준비상점", "newyear-store-2026"),
  f("live-long", "2026-12-01", "2026-12-20"),
  f("live-short", "2026-12-08", "2026-12-10"),
  f("edge-30", "2026-11-07", "2026-11-09"),
  f("edge-31", "2026-11-06", "2026-11-08"),
  f("old", "2026-10-01", "2026-10-03", "일러스트페어 가을", "illust-fall"),
  f("soon", "2026-12-12", "2026-12-14"),
];

describe("buildFairPickerList 기본 목록", () => {
  const { groups, hiddenEndedCount } = buildFairPickerList(fairs, { today });

  it("진행 중, 다가오는(가까운 순), 최근 끝난(최근 순)만 보인다", () => {
    expect(groups.map((g) => g.label)).toEqual(["진행 중", "다가오는", "최근 끝난"]);
    expect(ids(groups[0].fairs)).toEqual(["live-short", "live-long"]);
    expect(ids(groups[1].fairs)).toEqual(["soon", "y2027-early", "y2027-late"]);
    expect(ids(groups[2].fairs)).toEqual(["newyear", "edge-30"]);
  });

  it("끝난 지 30일 넘은 행사는 개수만 센다(KST 날짜 경계)", () => {
    expect(hiddenEndedCount).toBe(2);
  });

  it("시작일과 종료일 당일은 진행 중이다", () => {
    const r = buildFairPickerList([f("a", today, "2026-12-11"), f("b", "2026-12-07", today)], { today });
    expect(r.groups.map((g) => g.key)).toEqual(["live"]);
  });

  it("빈 묶음은 뺀다", () => {
    expect(buildFairPickerList([], { today })).toEqual({ groups: [], hiddenEndedCount: 0 });
  });
});

describe("buildFairPickerList 고른 행사", () => {
  it("기본 목록에 없는 고른 행사는 맨 위에 두고 개수에서 뺀다", () => {
    const r = buildFairPickerList(fairs, { today, selectedId: "old" });
    expect(r.groups[0].key).toBe("selected");
    expect(ids(r.groups[0].fairs)).toEqual(["old"]);
    expect(r.hiddenEndedCount).toBe(1);
  });

  it("기본 목록에 있는 고른 행사는 제자리에 둔다", () => {
    const r = buildFairPickerList(fairs, { today, selectedId: "newyear" });
    expect(r.groups.map((g) => g.key)).toEqual(["live", "upcoming", "recent"]);
  });
});

describe("buildFairPickerList 검색", () => {
  it("이름과 slug로 찾고 오래된 행사도 나온다", () => {
    expect(ids(buildFairPickerList(fairs, { today, query: "새해" }).groups.flatMap((g) => g.fairs))).toEqual(["newyear"]);
    const r = buildFairPickerList(fairs, { today, query: "ILLUST" });
    expect(r.groups.map((g) => g.label)).toEqual(["끝난"]);
    expect(ids(r.groups[0].fairs)).toEqual(["old"]);
    expect(r.hiddenEndedCount).toBe(0);
  });

  it("띄어쓰기를 보지 않는다", () => {
    expect(matchesFairQuery({ name: "새해 준비상점", slug: "x" }, "새해준비")).toBe(true);
    expect(matchesFairQuery({ name: "새해 준비상점", slug: "x" }, "  ")).toBe(true);
    expect(matchesFairQuery({ name: "새해 준비상점", slug: "x" }, "문구")).toBe(false);
  });

  it("검색 중엔 고른 행사를 따로 고정하지 않는다", () => {
    const r = buildFairPickerList(fairs, { today, query: "edge", selectedId: "old" });
    expect(r.groups.map((g) => g.key)).toEqual(["recent", "ended"]);
  });
});

describe("날짜 도우미", () => {
  it("addDaysISO는 달과 해를 넘긴다", () => {
    expect(addDaysISO("2026-12-09", -30)).toBe("2026-11-09");
    expect(addDaysISO("2027-01-05", -30)).toBe("2026-12-06");
    expect(addDaysISO("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("fairDateRange는 월-일만 보인다", () => {
    expect(fairDateRange("2026-12-04", "2026-12-06")).toBe("12-04~12-06");
    expect(fairDateRange("2026-12-04", "2026-12-04")).toBe("12-04");
  });
});
