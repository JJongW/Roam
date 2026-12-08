import { describe, expect, it } from "vitest";
import { chartGeometry, dayX, niceRangeTicks, niceTicks, xDay } from "./line-chart";
import { reachTrend } from "./ig-load";
import type { IgMediaSnapshot } from "@/lib/instagram/insights";

describe("선 그래프 좌표(백분율)", () => {
  it("y 눈금은 0부터 1, 2, 5 간격으로 위 끝을 덮는다", () => {
    expect(niceTicks(140)).toEqual([0, 50, 100, 150]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
  it("범위 축은 값 범위만 덮고, 값이 하나면 위아래로 한 칸, 간격은 1 이상", () => {
    expect(niceRangeTicks(1203, 1218)).toEqual([1200, 1205, 1210, 1215, 1220]);
    expect(niceRangeTicks(50, 50)).toEqual([49, 50, 51]);
    expect(niceRangeTicks(10, 11)).toEqual([10, 11]);
  });
  it("점이 없으면 empty, 점 하나는 가운데", () => {
    expect(chartGeometry([]).empty).toBe(true);
    expect(chartGeometry([{ id: "a", label: "a", points: [] }]).empty).toBe(true);
    const g = chartGeometry([{ id: "a", label: "a", points: [{ x: 5, y: 1 }] }]);
    expect(g.lines[0].dots[0]).toMatchObject({ left: 50, top: 0 });
    expect(g.xTicks).toEqual([{ value: 5, left: 50 }]);
  });
  it("x는 최소와 최대 사이, y는 아래가 0. 순서가 섞여 와도 x순으로 잇는다", () => {
    const g = chartGeometry([{ id: "a", label: "a", points: [{ x: 10, y: 10 }, { x: 0, y: 0 }] }], { xTicks: [0, 24, 5] });
    expect(g.lines[0].d).toBe("M0 100 L100 0");
    expect(g.xTicks.map((t) => t.value)).toEqual([0, 5]);
    expect(chartGeometry([{ id: "a", label: "a", points: [{ x: 1, y: 1 }, { x: 3, y: 2 }] }], { xTicks: [24] }).xTicks.map((t) => t.value)).toEqual([1, 2, 3]);
  });
  it("팔로워처럼 큰 값의 작은 변화는 범위 축에서 높이 차이가 보인다", () => {
    const pts = [{ x: 0, y: 1203 }, { x: 1, y: 1218 }];
    const zero = chartGeometry([{ id: "f", label: "f", points: pts }]).lines[0].dots;
    const range = chartGeometry([{ id: "f", label: "f", points: pts }], { yFrom: "range" }).lines[0].dots;
    expect(zero[0].top - zero[1].top).toBeLessThan(2);
    expect(range[0].top - range[1].top).toBe(75);
  });
});

describe("합친 기능: 값 없는 날 끊기, 점 표시, 구간 바탕, 날짜 축", () => {
  it("null인 날은 0으로 그리지 않고 선을 끊는다", () => {
    const g = chartGeometry([{ id: "p", label: "p", points: [{ x: 0, y: 10 }, { x: 1, y: null }, { x: 2, y: 10 }, { x: 3, y: 0 }] }]);
    expect(g.lines[0].d).toBe("M0 0 M66.67 0 L100 100");
    expect(g.lines[0].dots).toHaveLength(3);
  });
  it("점 표시는 그 선 값 위에, 값이 없으면 안 찍는다. 구간 바탕은 범위 안으로 자른다", () => {
    const series = [{ id: "cur", label: "c", points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }];
    const g = chartGeometry(series, {
      markers: [
        { x: 10, seriesId: "cur", color: "var(--primary)", label: "게시" },
        { x: 5, seriesId: "cur", color: "var(--primary)", label: "없는 날" },
      ],
      bands: [{ from: 5, to: 20, label: "기간 중" }],
    });
    expect(g.markers).toEqual([{ left: 100, top: 0, marker: expect.objectContaining({ label: "게시" }) }]);
    expect(g.bands[0]).toMatchObject({ left: 50, width: 50 });
  });
  it("dayX와 xDay는 서로 돌아온다", () => {
    expect(xDay(dayX("2026-12-08"))).toBe("2026-12-08");
    expect(dayX("2026-12-09") - dayX("2026-12-08")).toBe(1);
  });
});

describe("게시물별 도달 추이", () => {
  const snap = (mediaId: string, ageHours: number, reach: number | null, err: string | null = null): IgMediaSnapshot => ({
    mediaId,
    fetchedAt: `2026-12-0${Math.min(9, 1 + Math.floor(ageHours / 24))}T04:30:00Z`,
    postedAt: "2026-12-01T03:00:00Z",
    mediaType: "CAROUSEL_ALBUM",
    permalink: null,
    captionHead: null,
    ageHours,
    metrics: reach === null ? {} : { reach },
    insightsError: err,
  });
  it("읽기 실패와 도달 없는 줄은 빼고, 점 없는 게시물은 선을 안 만들고, posts 순서와 개수를 지킨다", () => {
    const posts = [
      { mediaId: "a", postedAt: "2026-12-01T03:00:00Z", captionHead: "첫 줄", episode: { id: "e", exhibitionId: "f", label: "새해 준비상점 6편", title: "t" } },
      { mediaId: "b", postedAt: "2026-12-02T03:00:00Z", captionHead: null, episode: null },
      { mediaId: "c", postedAt: "2026-12-03T03:00:00Z", captionHead: "셋째", episode: null },
    ];
    const series = reachTrend(posts, [snap("a", 50, 120), snap("a", 25, 80), snap("a", 26, null, "읽기 실패"), snap("b", 25, null), snap("c", 30, 9)], 5);
    expect(series.map((s) => s.label)).toEqual(["새해 준비상점 6편", "셋째"]);
    expect(series[0].points).toEqual([{ x: 25, y: 80 }, { x: 50, y: 120 }]);
    expect(reachTrend(posts, [snap("a", 25, 1), snap("c", 25, 2)], 1).map((s) => s.id)).toEqual(["a"]);
  });
});
