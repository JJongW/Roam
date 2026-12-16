// 참가 옮기기 라우트(2026-12-16). mock은 저장소 행동을 흉내 내지 않는다(CLAUDE.md) — 흐름 모양과 계획대로 쓰는지만 고정한다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import type { Repository } from "@/lib/repositories/types";

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (auth.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => "ted@example.com",
  };
});

import { GET, POST } from "./route";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  auth.admin = true;
});

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/brands/move", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

/** V.22 백상아 모양: 부스는 엉뚱한 브랜드(빠뻬뜨히)의 참가에, 백상아 브랜드엔 부스 없는 같은 행사 참가와 빠뻬뜨히로 묻는 후보. */
async function setup() {
  const repo = (await getRepository()) as Repository;
  const ex = (await repo.listExhibitions({ limit: 50 })).data[0];
  const [l28, m18, k24] = await repo.listBoothsByExhibitionId(ex.id);
  const made = await repo.applyExhibitorPlan({
    exhibitors: [
      { key: "new:pap", canonicalName: "빠뻬뜨히 아뜰리에" },
      { key: "new:baek", canonicalName: "백상아" },
      { key: "new:choco", canonicalName: "쪼꼬지 패밀리" },
    ],
    participants: [
      { key: "pt:pap", exhibitorRef: { new: "new:pap" }, exhibitionId: ex.id, displayName: "백상아" },
      { key: "pt:baek", exhibitorRef: { new: "new:baek" }, exhibitionId: ex.id, displayName: "백상아" },
      { key: "pt:choco", exhibitorRef: { new: "new:choco" }, exhibitionId: ex.id, displayName: "달리" },
    ],
    assignments: [
      { boothId: l28.id, participantRef: { new: "pt:pap" }, role: "primary" },
      { boothId: m18.id, participantRef: { new: "pt:choco" }, role: "primary" },
      { boothId: k24.id, participantRef: { new: "pt:choco" }, role: "primary" },
    ],
    candidates: [{ participantRef: { new: "pt:baek" }, target: { new: "new:pap" }, reason: "인스타나 도메인이 같아요" }],
  });
  return { repo, ex, l28, m18, k24, ids: made.ids };
}

describe("/api/admin/brands/move", () => {
  it("GET은 참가의 부스와 이름으로 찾은 브랜드(같은 행사 참가 포함)를 준다", async () => {
    const { ids, l28 } = await setup();
    const res = await GET(new Request(`http://localhost/api/admin/brands/move?participantId=${ids.participants["pt:pap"]}&q=백상`));
    const { data } = await res.json();
    expect(data.from.name).toBe("빠뻬뜨히 아뜰리에");
    expect(data.booths.map((b: { id: string }) => b.id)).toEqual([l28.id]);
    expect(data.brands).toEqual([
      expect.objectContaining({ exhibitorId: ids.exhibitors["new:baek"], sameFair: expect.objectContaining({ booths: 0 }) }),
    ]);
  });

  it("미리보기는 쓰지 않고, 옮기기는 부스를 백상아의 참가로 옮기고 빠뻬뜨히 쪽 참가를 지우고 후보를 반려로 닫는다", async () => {
    const { repo, ids, l28 } = await setup();
    const body = { participantId: ids.participants["pt:pap"], target: { exhibitorId: ids.exhibitors["new:baek"] } };
    const before = await repo.loadExhibitorGraph();
    const preview = await (await post(body)).json();
    expect(preview.data.plan.action).toBe("merge");
    expect(preview.data.applied).toBeNull();
    expect(await repo.loadExhibitorGraph()).toEqual(before);

    const done = await (await post({ ...body, apply: true })).json();
    expect(done.data.applied).toEqual({ exhibitorId: ids.exhibitors["new:baek"], participantId: ids.participants["pt:baek"] });
    const g = await repo.loadExhibitorGraph();
    expect(g.participants.some((p) => p.id === ids.participants["pt:pap"])).toBe(false);
    expect(g.assignments.find((a) => a.boothId === l28.id)?.participantId).toBe(ids.participants["pt:baek"]);
    expect(g.candidates).toEqual([expect.objectContaining({ participantId: ids.participants["pt:baek"], status: "rejected" })]);
    const log = await repo.listChanges({ entity: "exhibition_participant" });
    expect(log.map((c) => c.entityId).sort()).toEqual([ids.participants["pt:baek"], ids.participants["pt:pap"]].sort());

    // 다시 누르면 참가가 없어 막힌다.
    expect((await post({ ...body, apply: true })).status).toBe(404);
  });

  it("부스 일부만 새 브랜드로 떼면 새 브랜드와 참가가 생기고 나머지는 남는다", async () => {
    const { repo, ids, m18, k24 } = await setup();
    const res = await post({
      participantId: ids.participants["pt:choco"],
      boothIds: [k24.id],
      target: { newBrand: { name: "아코, 아이콩", instagramUrl: "https://www.instagram.com/xas2ko", websiteUrl: "" } },
      apply: true,
    });
    const { data } = await res.json();
    expect(data.plan.action).toBe("split");
    const g = await repo.loadExhibitorGraph();
    expect(g.exhibitors.find((e) => e.id === data.applied.exhibitorId)).toMatchObject({ canonicalName: "아코, 아이콩", instagramUrl: "https://www.instagram.com/xas2ko" });
    expect(g.assignments.find((a) => a.boothId === k24.id)?.participantId).toBe(data.applied.participantId);
    expect(g.assignments.find((a) => a.boothId === m18.id)?.participantId).toBe(ids.participants["pt:choco"]);
  });

  it("권한이 없으면 막는다", async () => {
    const { ids } = await setup();
    auth.admin = false;
    const res = await post({ participantId: ids.participants["pt:pap"], target: { exhibitorId: ids.exhibitors["new:baek"] }, apply: true });
    expect(res.status).toBe(401);
  });
});
