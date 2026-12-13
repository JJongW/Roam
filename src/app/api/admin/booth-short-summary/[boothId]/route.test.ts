// 부스 짧은 요약(0104, 12-11 Ted 16번): 어드민에서 고치고 숨기면 부스 API의 shortLine이 따라 바뀐다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";

const h = vi.hoisted(() => ({ admin: true }));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (h.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => "ted@roam.kr",
  };
});

import { PATCH } from "./route";
import { GET as boothDetail } from "@/app/api/booths/[id]/route";
import { GET as boothList } from "@/app/api/exhibitions/[slug]/booths/route";

const patch = (boothId: string, body: unknown) =>
  PATCH(
    new Request("http://localhost/api/admin/booth-short-summary/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ boothId }) },
  );
const detail = async (id: string) =>
  (await (await boothDetail(new Request("http://localhost"), { params: Promise.resolve({ id }) })).json()).data;

describe("PATCH /api/admin/booth-short-summary/[boothId]", () => {
  const repo = new MockRepository();
  let boothId: string;
  let categoryName: string;

  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    h.admin = true;
    const booths = (await repo.listBooths("sibf-2026")).data.filter((b) => b.kind !== "facility");
    boothId = booths[0].id;
    categoryName = (await repo.getBoothDetail(boothId))!.category.name;
  });

  it("줄이 없으면 부스 상세는 분류 이름으로 태그 한 줄을 낸다", async () => {
    expect((await detail(boothId)).booth.shortLine).toEqual({ text: categoryName, kind: "tags" });
  });

  it("고친 요약은 저장되고 부스 상세와 목록에 summary로 나간다", async () => {
    const res = await patch(boothId, { text: "  손으로 빚은 도자기 그릇을 만들어요.  " });
    expect(res.status).toBe(200);
    const saved = (await res.json()).data.summary;
    expect(saved).toMatchObject({ text: "손으로 빚은 도자기 그릇을 만들어요.", origin: "edited", hidden: false, updatedBy: "ted@roam.kr" });
    expect((await detail(boothId)).booth.shortLine).toEqual({ text: "손으로 빚은 도자기 그릇을 만들어요.", kind: "summary" });

    const list = await (await boothList(new Request("http://localhost/api/exhibitions/sibf-2026/booths?limit=500"), { params: Promise.resolve({ slug: "sibf-2026" }) })).json();
    const row = list.data.data.find((b: { id: string }) => b.id === boothId);
    expect(row.shortLine).toEqual({ text: "손으로 빚은 도자기 그릇을 만들어요.", kind: "summary" });

    const changes = await repo.listChanges({ entity: "booth_short_summary", entityId: boothId });
    expect(changes[0]?.fieldDiffs.text?.after).toBe("손으로 빚은 도자기 그릇을 만들어요.");
  });

  it("규칙에 걸리는 글은 422로 막고 저장하지 않는다", async () => {
    const res = await patch(boothId, { text: "작품을 전시하는 공방입니다." });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.message).toContain("전시");
    expect(await repo.listBoothShortSummaries([boothId])).toEqual([]);
  });

  it("숨기면 요약 대신 태그 한 줄, 다시 보이면 요약", async () => {
    await patch(boothId, { text: "손으로 빚은 도자기 그릇을 만들어요." });
    await patch(boothId, { hidden: true });
    expect((await detail(boothId)).booth.shortLine).toEqual({ text: categoryName, kind: "tags" });
    await patch(boothId, { hidden: false });
    expect((await detail(boothId)).booth.shortLine?.kind).toBe("summary");
  });

  it("관리자가 아니면 401", async () => {
    h.admin = false;
    expect((await patch(boothId, { hidden: true })).status).toBe(401);
  });

  it("없는 부스는 404, 모르는 칸은 400", async () => {
    expect((await patch("no-such-booth", { hidden: true })).status).toBe(404);
    expect((await patch(boothId, { text: "그릇이에요.", hidden: true })).status).toBe(400);
  });
});
