import { describe, expect, it } from "vitest";
import { chartGeometry, niceTicks } from "./line-chart";
import { reachTrend } from "./ig-load";
import type { IgMediaSnapshot } from "@/lib/instagram/insights";

const BOX = { width: 100, height: 100, pad: { top: 0, right: 0, bottom: 0, left: 0 } };

describe("선 그래프 좌표", () => {
  it("y 눈금은 0부터 1, 2, 5 간격으로 위 끝을 덮는다", () => {
    expect(niceTicks(140)).toEqual([0, 50, 100, 150]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
  it("점이 없으면 empty, 점 하나는 가운데", () => {
    expect(chartGeometry([], BOX).empty).toBe(true);
    expect(chartGeometry([{ id: "a", label: "a", points: [] }], BOX).empty).toBe(true);
    const g = chartGeometry([{ id: "a", label: "a", points: [{ x: 5, y: 1 }] }], BOX);
    expect(g.lines[0].dots[0]).toMatchObject({ cx: 50, cy: 0 });
    expect(g.xTicks).toEqual([{ value: 5, px: 50 }]);
  });
  it("x는 최소와 최대 사이, y는 아래가 0. 순서가 섞여 와도 x순으로 잇는다", () => {
    const g = chartGeometry([{ id: "a", label: "a", points: [{ x: 10, y: 10 }, { x: 0, y: 0 }] }], BOX, [0, 24, 5]);
    expect(g.lines[0].d).toBe("M0 100 L100 0");
    // 범위(0~10) 밖 눈금 24는 뺀다.
    expect(g.xTicks.map((t) => t.value)).toEqual([0, 5]);
    // 범위 안 눈금이 하나도 없으면 양 끝과 가운데.
    expect(chartGeometry([{ id: "a", label: "a", points: [{ x: 1, y: 1 }, { x: 3, y: 2 }] }], BOX, [24]).xTicks.map((t) => t.value)).toEqual([1, 2, 3]);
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
