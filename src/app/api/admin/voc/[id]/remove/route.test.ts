// VOC에서 빼기(PRD 인터뷰 16): 관리자만, 지우지 않고 뺀 사람을 남김, 앱 안 의견은 못 뺌, 댓글은 "VOC로 안 간 댓글"로 돌아감.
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

const post = (id: string) => POST(new Request(`http://localhost/api/admin/voc/${id}/remove`, { method: "POST" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  h.admin = true;
});

async function seedComment() {
  const repo = await getRepository();
  await repo.saveIgComment({ commentId: "c1", text: "몇 시까지 하나요?" });
  const added = await repo.addVocItem({ source: "instagram", text: "몇 시까지 하나요?", sourceRef: "c1", addedBy: "ai" });
  if (added === "not-ready") throw new Error("not-ready");
  await repo.linkIgCommentToVoc("c1", added.feedback.id, "ai");
  return added.feedback.id;
}

describe("POST /api/admin/voc/[id]/remove", () => {
  it("관리자가 아니면 401이고 그대로다", async () => {
    const id = await seedComment();
    h.admin = false;
    expect((await post(id)).status).toBe(401);
    expect(await (await getRepository()).listVocFeedback({ limit: 5 })).toHaveLength(1);
  });

  it("빼면 받은함에서 사라지고 뺀 사람이 남는다. 댓글은 VOC로 안 간 댓글로 돌아간다. 다시 올리면 되살아난다", async () => {
    const id = await seedComment();
    expect((await post(id)).status).toBe(200);
    const repo = await getRepository();
    expect(await repo.listVocFeedback({ limit: 5 })).toEqual([]);
    expect(await repo.getVocFeedback(id)).toMatchObject({ removedBy: "ted@roam.kr" });
    expect(await repo.getIgComment("c1")).toMatchObject({ vocFeedbackId: null });
    const back = await repo.addVocItem({ source: "instagram", text: "몇 시까지 하나요?", sourceRef: "c1", addedBy: "ted@roam.kr" });
    if (back === "not-ready") throw new Error("not-ready");
    expect(back.feedback.id).toBe(id);
    expect(await repo.listVocFeedback({ limit: 5 })).toHaveLength(1);
  });

  it("앱 안 의견은 빼지 않는다(409), 없는 id는 404", async () => {
    const repo = await getRepository();
    await repo.insertVocFeedback({ entry: "romi", platform: "ios", text: "길 안내가 헷갈렸어요" });
    const list = await repo.listVocFeedback({ limit: 1 });
    if (list === "not-ready") throw new Error("not-ready");
    expect((await post(list[0].id)).status).toBe(409);
    expect((await post("11111111-1111-4111-8111-111111111111")).status).toBe(404);
  });
});

describe("메일 빼기", () => {
  it("메일을 빼면 메일 후보 잇기도 풀린다", async () => {
    const repo = await getRepository();
    await repo.saveVocMail({ sender: "v@gmail.com", subject: null, body: "지도가 안 열려요", channel: "C", ts: "1" });
    const mail = (globalThis as unknown as { __roamStore: { vocMail: { id: string; vocFeedbackId: string | null }[] } }).__roamStore.vocMail[0];
    const added = await repo.addVocItem({ source: "mail", text: "지도가 안 열려요", sourceRef: mail.id, addedBy: "ai" });
    if (added === "not-ready") throw new Error("not-ready");
    await repo.linkVocMailToVoc(mail.id, added.feedback.id);
    expect((await post(added.feedback.id)).status).toBe(200);
    expect(mail.vocFeedbackId).toBeNull();
  });
});
