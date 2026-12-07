// 소통 화면 할 일 버튼: 슬랙 버튼과 같은 함수로 하루 미루기, 다 했어요, 되돌리기.
import { describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { addDays } from "@/lib/tokki/dates";

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => "ted@roam.kr" };
});

import { POST } from "./route";

const post = (id: string, action: string) =>
  POST(new Request(`http://localhost/api/admin/slack/tasks/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }), {
    params: Promise.resolve({ id }),
  });

describe("POST /api/admin/slack/tasks/[id]", () => {
  it("하루 미루기, 다 했어요, 되돌리기", async () => {
    const repo = await getRepository();
    const today = todayISO();
    const [task] = await repo.createOpsTasks([{ title: "배치도 넣기", dueOn: today, exhibitionId: null, assignee: null, source: "manual" } as never]);
    const r1 = await (await post(task.id, "tomorrow")).json();
    expect(r1.data?.task?.dueOn ?? r1.task?.dueOn).toBe(addDays(today, 1));
    await post(task.id, "done");
    expect((await repo.getOpsTask(task.id))?.status).toBe("done");
    expect((await post(task.id, "tomorrow")).status).toBe(409);
    await post(task.id, "undo");
    expect((await repo.getOpsTask(task.id))?.status).toBe("open");
  });

  it("없는 할 일은 404, 모르는 동작은 400", async () => {
    expect((await post("nope", "done")).status).toBe(404);
    expect((await post("nope", "delete")).status).toBe(400);
  });
});
