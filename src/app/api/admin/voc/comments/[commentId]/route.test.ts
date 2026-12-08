// VOC로 안 간 인스타 댓글을 사람이 다시 골라 올린다(PRD 인터뷰 16). 관리자만, 원문 그대로, 옮긴 사람을 남긴다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";

const h = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (h.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => "ted@roam.kr",
  };
});

import { POST } from "./route";

const post = (commentId: string) =>
  POST(new Request(`http://localhost/api/admin/voc/comments/${commentId}`, { method: "POST" }), {
    params: Promise.resolve({ commentId }),
  });

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  h.admin = true;
  const repo = await getRepository();
  await repo.saveIgComment({ commentId: "17900000001", text: "몇 시까지 하나요?", fromUsername: "visitor_kim" });
});

describe("POST /api/admin/voc/comments/[commentId]", () => {
  it("관리자가 아니면 401이고 VOC에 없다", async () => {
    h.admin = false;
    expect((await post("17900000001")).status).toBe(401);
    expect(await (await getRepository()).listVocFeedback({ limit: 5 })).toEqual([]);
  });

  it("원문 그대로 올리고 옮긴 사람을 남긴다. 두 번 눌러도 한 줄", async () => {
    const res = await post("17900000001");
    expect(res.status).toBe(200);
    expect((await res.json()).data.created).toBe(true);
    expect((await (await post("17900000001")).json()).data.created).toBe(false);
    const repo = await getRepository();
    const voc = await repo.listVocFeedback({ limit: 5 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc).toHaveLength(1);
    expect(voc[0]).toMatchObject({ source: "instagram", text: "몇 시까지 하나요?", addedBy: "ted@roam.kr", author: "@visitor_kim" });
    expect(await repo.getIgComment("17900000001")).toMatchObject({ vocFeedbackId: voc[0].id, pickedBy: "ted@roam.kr" });
  });

  it("없는 댓글은 404", async () => {
    expect((await post("nope")).status).toBe(404);
    expect((await post("../x")).status).toBe(404);
  });
});
