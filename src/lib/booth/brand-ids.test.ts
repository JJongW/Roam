import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { ExhibitorGraph } from "@/lib/types";
import { withBrandIds } from "./brand-ids";

const graph = () =>
  (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore
    .exhibitorGraph;

describe("withBrandIds", () => {
  const repo = new MockRepository();
  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    await repo.listExhibitions(); // 스토어 초기화
  });

  it("대표 참가의 브랜드 id와 이름을 붙이고, 배정 없는 부스는 그대로 둔다", async () => {
    const g = graph();
    g.exhibitors.push({ id: "ex1", canonicalName: "꽃잠 " });
    g.participants.push({ id: "pt1", exhibitorId: "ex1", exhibitionId: "e", displayName: "A" });
    g.participants.push({ id: "pt2", exhibitorId: "ex2", exhibitionId: "e", displayName: "B" });
    g.assignments.push({ boothId: "b1", participantId: "pt1", role: "primary" });
    g.assignments.push({ boothId: "b1", participantId: "pt2", role: "co_exhibitor" });
    const out = await withBrandIds(repo, [{ id: "b1" }, { id: "b2" }]);
    expect(out[0]).toEqual({ id: "b1", exhibitorId: "ex1", participantId: "pt1", exhibitorName: "꽃잠" });
    expect(out[1]).toEqual({ id: "b2" });
  });

  it("brandNames는 부를 때만 붙고 API 기본 응답에는 없다", async () => {
    const g = graph();
    g.exhibitors.push({ id: "ex9", canonicalName: "오수빈 (폴스킨터)", aliases: ["Subeen Oh (Polskinter)"] });
    g.participants.push({ id: "pt9", exhibitorId: "ex9", exhibitionId: "e", displayName: "오수빈 (폴스킨터)" });
    g.assignments.push({ boothId: "b9", participantId: "pt9", role: "primary" });
    const [plain] = await withBrandIds(repo, [{ id: "b9" }]);
    expect(plain).not.toHaveProperty("brandNames");
    const [withNames] = await withBrandIds(repo, [{ id: "b9" }], { brandNames: true });
    expect(withNames.brandNames).toEqual(["Subeen Oh (Polskinter)", "오수빈 (폴스킨터)"]);
  });

  it("조회가 실패해도 부스는 그대로 돌려준다", async () => {
    const broken = { listPrimaryBrandLinks: async () => { throw new Error("x"); } };
    const out = await withBrandIds(broken as never, [{ id: "b1" }]);
    expect(out).toEqual([{ id: "b1" }]);
  });

  it("배정은 있는데 브랜드 이름을 못 읽으면 이름은 null이다", async () => {
    const g = graph();
    g.participants.push({ id: "pt3", exhibitorId: "ex-missing", exhibitionId: "e", displayName: "C" });
    g.assignments.push({ boothId: "b3", participantId: "pt3", role: "primary" });
    const out = await withBrandIds(repo, [{ id: "b3" }]);
    expect(out).toEqual([{ id: "b3", exhibitorId: "ex-missing", participantId: "pt3", exhibitorName: null }]);
  });

  it("빈 이름은 null이다", async () => {
    const half = {
      listPrimaryBrandLinks: async () => ({ b1: { exhibitorId: "ex1", participantId: "pt1", exhibitorName: "  " } }),
    };
    const out = await withBrandIds(half as never, [{ id: "b1" }]);
    expect(out).toEqual([{ id: "b1", exhibitorId: "ex1", participantId: "pt1", exhibitorName: null }]);
  });

  it("부스가 몇 곳이든 저장소 조회는 연결 한 번뿐이다(N+1 없음)", async () => {
    let calls = 0;
    const counting = {
      listPrimaryBrandLinks: async (ids: string[]) => {
        calls += 1;
        return Object.fromEntries(ids.map((id) => [id, { exhibitorId: `ex-${id}`, participantId: `pt-${id}`, exhibitorName: id }]));
      },
      getExhibitorNames: async () => { throw new Error("부르면 안 된다"); },
    };
    const booths = Array.from({ length: 500 }, (_, i) => ({ id: `b${i}` }));
    const out = await withBrandIds(counting as never, booths);
    expect(calls).toBe(1);
    expect(out[499].exhibitorName).toBe("b499");
  });
});
