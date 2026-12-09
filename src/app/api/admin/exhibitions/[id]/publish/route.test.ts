// 서비스에 올리기, 내리기(0101, Ted 12-09): approve 열쇠 + 승인자 확인, change_log 한 줄, 0101 전에는 503.
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ admin: true, actor: "ted@example.com" as string | null, approver: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async (key: string) => {
      if (key !== "approve") throw new Error(`열쇠가 달라요: ${key}`);
      return auth.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요");
    },
    getAdminActor: async () => auth.actor,
  };
});
vi.mock("@/lib/admin/access-server", () => ({ isApproverActor: async () => auth.approver }));

import { getRepository } from "@/lib/repositories";
import { PublishGateNotReadyError } from "@/lib/exhibition/publish";
import { POST } from "./route";

const call = (id: string, body: unknown) =>
  POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), {
    params: Promise.resolve({ id }),
  });

let fairId = "";
beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  Object.assign(auth, { admin: true, actor: "ted@example.com", approver: true });
  const repo = await getRepository();
  fairId = (
    await repo.createExhibition({ slug: "momsholic-baby-2027-01", name: "베이비페어", venue: "코엑스", description: "", startDate: "2027-01-08", endDate: "2027-01-11", mapWidth: 1000, mapHeight: 700, tips: {} })
  ).id;
});

describe("POST /api/admin/exhibitions/[id]/publish", () => {
  it("관리자가 아니면 401, 승인자가 아니면 403이고 아무것도 바뀌지 않는다", async () => {
    auth.admin = false;
    expect((await call(fairId, { published: true })).status).toBe(401);
    auth.admin = true;
    auth.approver = false;
    const res = await call(fairId, { published: true });
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toMatch(/승인자만/);
    auth.approver = true;
    auth.actor = null;
    expect((await call(fairId, { published: true })).status).toBe(403);
    const repo = await getRepository();
    expect((await repo.publishedExhibitionIds([fairId])).size).toBe(0);
    expect(await repo.listChanges({ entity: "exhibition", entityId: fairId })).toHaveLength(0);
  });

  it("승인자가 올리면 서비스에 보이고 change_log에 남고, 내리면 다시 안 보인다", async () => {
    const repo = await getRepository();
    const up = await call(fairId, { published: true });
    expect(up.status).toBe(200);
    const body = (await up.json()).data;
    expect(body.changed).toBe(true);
    expect(body.publish).toMatchObject({ id: fairId, publishedBy: "ted@example.com" });
    expect((await repo.listExhibitions({ limit: 500 })).data.map((e) => e.id)).toContain(fairId);
    const [log] = await repo.listChanges({ entity: "exhibition", entityId: fairId });
    expect(log).toMatchObject({ source: "admin", actor: "ted@example.com", reason: "서비스에 올리기" });
    expect(log.fieldDiffs.publishedAt.before).toBeNull();

    // 같은 쪽으로 다시 누르면 기록이 늘지 않는다.
    expect((await (await call(fairId, { published: true })).json()).data.changed).toBe(false);
    expect(await repo.listChanges({ entity: "exhibition", entityId: fairId })).toHaveLength(1);

    const down = await call(fairId, { published: false });
    expect((await down.json()).data.publish.publishedAt).toBeNull();
    expect((await repo.listExhibitions({ limit: 500 })).data.map((e) => e.id)).not.toContain(fairId);
    expect(await repo.listChanges({ entity: "exhibition", entityId: fairId })).toHaveLength(2);
  });

  it("없는 행사는 404, 잘못된 몸은 400", async () => {
    expect((await call("exh_none", { published: true })).status).toBe(404);
    expect((await call(fairId, { published: "yes" })).status).toBe(400);
    expect((await call(fairId, { published: true, extra: 1 })).status).toBe(400);
  });

  it("0101 적용 전이면 503으로 알리고 바꾸지 않는다", async () => {
    const repo = await getRepository();
    const spy = vi.spyOn(repo, "setExhibitionPublished").mockRejectedValueOnce(new PublishGateNotReadyError());
    const res = await call(fairId, { published: true });
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toMatch(/0101 적용 전/);
    spy.mockRestore();
  });
});
