// 역할 표 라우트: 승인자가 아니면 403, 마지막 승인자와 자기 "권한 바꾸기"는 409, 변경 이력 줄에서 되돌리기, 표가 없으면 503.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";

const h = vi.hoisted(() => ({ actor: "ted@roam.kr" as string | null }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => h.actor };
});
vi.mock("@/lib/env", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/env")>();
  return { ...mod, adminEmailAllowlist: ["ted@roam.kr", "kim@roam.kr", "pal@roam.kr"] };
});

import { POST } from "./route";
import { POST as undo } from "../changes/[id]/undo/route";
import { buildPeople } from "@/lib/admin/settings";

const env = () => process.env;
const keyOf = (email: string) => buildPeople(["ted@roam.kr", "kim@roam.kr", "pal@roam.kr"], env()).find((p) => p.email === email)!.key;
const post = (email: string, change: unknown) =>
  POST(new Request("http://localhost/api/admin/roles", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ person: keyOf(email), change }) }));
const doUndo = (id: string) => undo(new Request(`http://localhost/api/admin/changes/${id}/undo`, { method: "POST" }), { params: Promise.resolve({ id }) });

beforeEach(async () => {
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED,UKIM");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED,kim@roam.kr:UKIM");
  h.actor = "ted@roam.kr";
  // 표를 비운다(파일마다 저장소가 따로지만 테스트 사이엔 남는다).
  const repo = await getRepository();
  for (const r of await repo.listAdminRoles()) await repo.setAdminRole(r.email, null, null);
  for (const o of await repo.listAdminPermissionOverrides()) await repo.setAdminPermissionOverride(o.email, o.permission, null, null);
});

describe("POST /api/admin/roles", () => {
  it("승인자가 아니면 403, 바꾸지 않는다", async () => {
    h.actor = "pal@roam.kr";
    const res = await post("pal@roam.kr", { type: "role", role: "approver" });
    expect(res.status).toBe(403);
    expect(await (await getRepository()).listAdminRoles()).toEqual([]);
  });

  it("승인자는 권한을 켜고, 변경 이력 줄에서 되돌린다. 승인자가 아니면 되돌리기도 403", async () => {
    const repo = await getRepository();
    expect((await post("pal@roam.kr", { type: "permission", permission: "approve", allow: true })).status).toBe(200);
    expect((await repo.listAdminPermissionOverrides()).find((o) => o.email === "pal@roam.kr")?.allow).toBe(true);
    const c = (await repo.listChanges({ entity: "admin_role", entityId: "pal@roam.kr", limit: 1 }))[0];
    expect(c.fieldDiffs["perm:approve"]).toEqual({ before: null, after: true });

    h.actor = "pal@roam.kr";
    expect((await doUndo(c.id)).status).toBe(403);
    h.actor = "ted@roam.kr";
    expect((await doUndo(c.id)).status).toBe(200);
    expect(await repo.listAdminPermissionOverrides()).toEqual([]);
    expect((await doUndo(c.id)).status).toBe(409);
  });

  it("자기 권한 바꾸기는 끌 수 없다", async () => {
    const res = await post("ted@roam.kr", { type: "permission", permission: "manage-roles", allow: false });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("자기 자신");
  });

  it("마지막 승인자는 뺄 수 없다", async () => {
    expect((await post("kim@roam.kr", { type: "role", role: "member" })).status).toBe(200);
    h.actor = "kim@roam.kr"; // 슬랙 승인자 연결은 남아 있어 바꿀 수는 있다
    const res = await post("ted@roam.kr", { type: "role", role: "member" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("마지막 승인자");
  });

  it("표가 없으면(0089 적용 전) 503", async () => {
    const repo = await getRepository();
    const spy = vi.spyOn(repo, "listAdminRoles").mockRejectedValue(Object.assign(new Error("schema cache"), { code: "PGRST205" }));
    try {
      const res = await post("pal@roam.kr", { type: "role", role: "proxy" });
      expect(res.status).toBe(503);
      expect((await res.json()).error.message).toContain("0089");
    } finally {
      spy.mockRestore();
    }
  });
});
