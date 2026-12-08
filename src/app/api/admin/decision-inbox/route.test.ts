// 결정으로 넘어온 것(0096): 넘기기는 관리자(edit), 닫기는 승인자만, 문서로 옮김 표시는 정한 것에만.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDecisionInboxStore } from "@/lib/admin/decision-inbox-store";

const h = vi.hoisted(() => ({
  admin: true,
  approver: true,
  actor: "ted@roam.kr" as string | null,
  store: null as unknown as ReturnType<typeof createMemoryDecisionInboxStore>,
}));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (h.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => h.actor,
  };
});
vi.mock("@/lib/admin/access-server", () => ({ isApproverActor: async () => h.approver }));
vi.mock("@/lib/admin/decision-inbox-server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/admin/decision-inbox-server")>();
  return { ...mod, getDecisionInboxStore: () => h.store };
});

import { POST as move } from "./route";
import { POST as answer } from "./[id]/answer/route";
import { POST as documented } from "./[id]/documented/route";

const req = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const VOC_ID = "11111111-2222-4333-8444-555555555555";

const moveVoc = () => move(req("/api/admin/decision-inbox", { sourceKind: "voc", sourceRef: VOC_ID, title: "길 안내가 헷갈렸어요", body: "길 안내가 헷갈렸어요" }));

beforeEach(() => {
  h.admin = true;
  h.approver = true;
  h.actor = "ted@roam.kr";
  h.store = createMemoryDecisionInboxStore();
});

describe("POST /api/admin/decision-inbox (결정으로 넘기기)", () => {
  it("관리자가 아니면 401이고 줄이 생기지 않아요", async () => {
    h.admin = false;
    expect((await moveVoc()).status).toBe(401);
    expect(h.store.rows).toHaveLength(0);
  });

  it("VOC를 넘기면 열린 줄 하나, 링크는 서버가 출처로 만들고 넘긴 사람을 남겨요", async () => {
    const res = await moveVoc();
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.state).toBe("created");
    expect(data.item).toMatchObject({ status: "open", sourceKind: "voc", sourceHref: `/admin/voc?id=${VOC_ID}`, movedBy: "ted@roam.kr" });
  });

  it("같은 출처를 두 번 넘기면 새 줄 없이 already", async () => {
    await moveVoc();
    const { data } = await (await moveVoc()).json();
    expect(data.state).toBe("already");
    expect(h.store.rows).toHaveLength(1);
  });

  it("지표 경고는 <행사>:<종류>:<날> 열쇠와 지표 화면 링크", async () => {
    const res = await move(req("/api/admin/decision-inbox", { sourceKind: "metric_alert", sourceRef: "exh_a:map-fail:2026-12-08", title: "지도 열기 실패 7%" }));
    const { data } = await res.json();
    expect(data.item.sourceHref).toBe("/admin/metrics?fair=exh_a");
  });

  it("출처 열쇠가 틀리면 400, 주소를 직접 보내도 쓰지 않아요", async () => {
    expect((await move(req("/api/admin/decision-inbox", { sourceKind: "voc", sourceRef: "nope", title: "x" }))).status).toBe(400);
    expect((await move(req("/api/admin/decision-inbox", { sourceKind: "metric_alert", title: "x" }))).status).toBe(400);
    const res = await move(req("/api/admin/decision-inbox", { sourceKind: "other", title: "기타", sourceHref: "https://evil.example" }));
    expect((await res.json()).data.item.sourceHref).toBeNull();
  });
});

describe("POST /api/admin/decision-inbox/[id]/answer (닫기)", () => {
  it("승인자가 아니면 403이고 열린 채로 남아요", async () => {
    const { data } = await (await moveVoc()).json();
    h.approver = false;
    expect((await answer(req("/x", { result: "decided", answer: "고쳐요" }), ctx(data.item.id))).status).toBe(403);
    expect(h.store.rows[0].status).toBe("open");
  });

  it("정함은 답이 있어야 하고, 답하면 누가 언제와 함께 닫혀요. 두 번째는 409", async () => {
    const { data } = await (await moveVoc()).json();
    expect((await answer(req("/x", { result: "decided" }), ctx(data.item.id))).status).toBe(400);
    const res = await answer(req("/x", { result: "decided", answer: "다음 배포에서 문구를 고쳐요" }), ctx(data.item.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data.item).toMatchObject({ status: "decided", answer: "다음 배포에서 문구를 고쳐요", answeredBy: "ted@roam.kr" });
    expect((await answer(req("/x", { result: "dropped" }), ctx(data.item.id))).status).toBe(409);
  });

  it("안 함은 답 없이도 닫혀요. 닫히면 같은 출처를 다시 넘길 수 있어요", async () => {
    const { data } = await (await moveVoc()).json();
    const res = await answer(req("/x", { result: "dropped" }), ctx(data.item.id));
    expect((await res.json()).data.item.status).toBe("dropped");
    expect((await (await moveVoc()).json()).data.state).toBe("created");
  });

  it("없는 id는 404", async () => {
    expect((await answer(req("/x", { result: "dropped" }), ctx("00000000-0000-4000-8000-999999999999"))).status).toBe(404);
  });
});

describe("POST /api/admin/decision-inbox/[id]/documented (문서로 옮김)", () => {
  it("열린 것과 안 함엔 409, 정한 것엔 표시와 경로, 지우기도 돼요", async () => {
    const { data } = await (await moveVoc()).json();
    const id = data.item.id;
    expect((await documented(req("/x", { documented: true }), ctx(id))).status).toBe(409);
    await answer(req("/x", { result: "decided", answer: "정했어요" }), ctx(id));
    const res = await documented(req("/x", { documented: true, docPath: "docs/decisions/2026-12-09_길-안내-문구.md" }), ctx(id));
    expect((await res.json()).data.item).toMatchObject({ docPath: "docs/decisions/2026-12-09_길-안내-문구.md", documentedBy: "ted@roam.kr" });
    const off = await documented(req("/x", { documented: false }), ctx(id));
    expect((await off.json()).data.item.documentedAt).toBeNull();
  });
});
