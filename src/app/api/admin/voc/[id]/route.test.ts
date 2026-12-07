// VOC 상태 바꾸기: 관리자만, 새 의견 → 읽음 → 처리함, 원문은 그대로.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";

const h = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (h.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
  };
});

import { POST } from "./route";

const post = (id: string, body: unknown) =>
  POST(
    new Request(`http://localhost/api/admin/voc/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

async function seedOne() {
  const repo = await getRepository();
  await repo.insertVocFeedback({ entry: "romi", platform: "ios", text: "길 안내가 헷갈렸어요" });
  const list = await repo.listVocFeedback({ limit: 1 });
  if (list === "not-ready") throw new Error("not-ready");
  return list[0];
}

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  h.admin = true;
});

describe("POST /api/admin/voc/[id]", () => {
  it("관리자가 아니면 401, 상태가 그대로다", async () => {
    const row = await seedOne();
    h.admin = false;
    expect((await post(row.id, { status: "read" })).status).toBe(401);
    const list = await (await getRepository()).listVocFeedback({ limit: 1 });
    expect(list !== "not-ready" && list[0].status).toBe("new");
  });

  it("새 의견 → 읽음 → 처리함, 원문은 바뀌지 않는다", async () => {
    const row = await seedOne();
    const read = await post(row.id, { status: "read" });
    expect(read.status).toBe(200);
    expect((await read.json()).data.feedback.status).toBe("read");
    const done = await post(row.id, { status: "done" });
    const body = (await done.json()).data.feedback;
    expect(body.status).toBe("done");
    expect(body.text).toBe("길 안내가 헷갈렸어요");
  });

  it("모르는 상태는 400, 없는 id는 404", async () => {
    const row = await seedOne();
    expect((await post(row.id, { status: "archived" })).status).toBe(400);
    expect((await post("00000000-0000-4000-8000-000000000000", { status: "read" })).status).toBe(404);
  });

  it("표가 없으면 409로 알린다(500 아님)", async () => {
    const repo = await getRepository();
    vi.spyOn(repo, "setVocFeedbackStatus").mockResolvedValueOnce("not-ready");
    expect((await post("00000000-0000-4000-8000-000000000000", { status: "read" })).status).toBe(409);
  });
});
