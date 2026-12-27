import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { ExhibitorGraph } from "@/lib/types";
import { withAppBoothFields } from "./app-fields";
import { withBrandIds } from "./brand-ids";
import { withBrandPhotos } from "@/lib/brands/booth-photos";
import { withShortLines } from "./short-lines";

const graph = () =>
  (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore
    .exhibitorGraph;

describe("withAppBoothFields", () => {
  const repo = new MockRepository();
  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    await repo.listExhibitions(); // 스토어 초기화
  });

  it("셋을 같이 불러도 차례로 붙일 때와 같은 부스를 준다", async () => {
    const booths = (await repo.listBooths("sif-2026", { limit: 20 })).data;
    const exhibitionId = booths[0].exhibitionId;
    const g = graph();
    g.exhibitors.push({ id: "ex-af", canonicalName: "꽃잠" });
    g.participants.push({ id: "pt-af", exhibitorId: "ex-af", exhibitionId, displayName: "꽃잠 부스" });
    g.assignments.push({ boothId: booths[0].id, participantId: "pt-af", role: "primary" });

    const sequential = await withShortLines(repo, await withBrandPhotos(repo, await withBrandIds(repo, booths)));
    const parallel = await withAppBoothFields(repo, booths);
    expect(JSON.parse(JSON.stringify(parallel))).toEqual(JSON.parse(JSON.stringify(sequential)));
    expect(parallel[0]).toMatchObject({ exhibitorId: "ex-af", exhibitorName: "꽃잠" });
  });

  it("빈 목록은 빈 목록", async () => {
    expect(await withAppBoothFields(repo, [])).toEqual([]);
  });
});
