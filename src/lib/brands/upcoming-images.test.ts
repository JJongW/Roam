// 다가오는 참가의 부스 사진은 열린 박람회 것만(Ted 12-08). 로그인 응답 /api/me/reentry, /api/me/brand-hearts가 쓴다.
import { describe, expect, it } from "vitest";
import { withOpenFairBoothImages } from "./upcoming-images";
import { brandHeartViews } from "./hearts";
import type { Repository } from "@/lib/repositories/types";
import type { UpcomingParticipation } from "@/lib/types";

const up = (fairId: string, images?: string[]): UpcomingParticipation => ({
  exhibitorId: "a",
  participantId: `a-${fairId}`,
  displayName: "에이",
  exhibition: { id: fairId, slug: fairId, name: `${fairId} 페어`, venue: "코엑스", startDate: "2026-12-20", endDate: "2026-12-21" },
  booth: { id: `b-${fairId}`, code: "A07", name: "에이", ...(images ? { images } : {}) },
});

describe("withOpenFairBoothImages", () => {
  it("진행 예정(열리지 않은) 박람회는 부스 사진만 빼고 참가와 부스 번호는 그대로", async () => {
    const asked: string[][] = [];
    const repo = { openExhibitionIds: async (ids: string[]) => (asked.push(ids), new Set(["open"])) };
    const out = await withOpenFairBoothImages(repo, [up("open", ["https://img/o.jpg"]), up("dim", ["https://img/d.jpg"])]);
    expect(out[0].booth).toEqual({ id: "b-open", code: "A07", name: "에이", images: ["https://img/o.jpg"] });
    expect(out[1].booth).toEqual({ id: "b-dim", code: "A07", name: "에이" });
    expect(asked).toEqual([["open", "dim"]]);
  });

  it("사진이 실린 참가가 없으면 묻지 않는다", async () => {
    const repo = { openExhibitionIds: async () => { throw new Error("묻지 않아야 해요"); } };
    const list = [up("dim")];
    expect(await withOpenFairBoothImages(repo, list)).toBe(list);
  });

  it("브랜드 하트 응답에도 걸린다", async () => {
    const repo = {
      listBrandHearts: async () => [{ userId: "u", exhibitorId: "a", createdAt: "t" }],
      getExhibitorNames: async () => ({ a: "에이" }),
      listUpcomingParticipations: async () => [up("dim", ["https://img/d.jpg"])],
      openExhibitionIds: async () => new Set<string>(),
    } as unknown as Repository;
    const [view] = await brandHeartViews(repo, "u", "2026-12-08");
    expect(view.upcoming[0].booth).not.toHaveProperty("images");
  });
});
