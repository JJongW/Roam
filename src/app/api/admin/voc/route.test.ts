// 인스타 DM 붙여 넣기(PRD 인터뷰 16): 관리자만, 출처 인스타 DM, 붙여 넣은 사람, 원문 그대로.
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

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/voc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  h.admin = true;
});

describe("POST /api/admin/voc 인스타 DM 붙여 넣기", () => {
  it("관리자가 아니면 401", async () => {
    h.admin = false;
    expect((await post({ text: "안녕하세요" })).status).toBe(401);
  });

  it("원문 그대로, 출처 인스타 DM, 붙여 넣은 사람과 계정을 남긴다", async () => {
    const res = await post({ text: "  앱에서 부스 검색이\n안 돼요  ", author: "visitor_kim" });
    expect(res.status).toBe(200);
    const voc = await (await getRepository()).listVocFeedback({ limit: 5 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc[0]).toMatchObject({ source: "instagram_dm", text: "앱에서 부스 검색이\n안 돼요", addedBy: "ted@roam.kr", author: "@visitor_kim" });
    expect(voc[0].sourceRef).toMatch(/^paste:/);
  });

  it("빈 글은 400", async () => {
    expect((await post({ text: "   " })).status).toBe(400);
  });
});
