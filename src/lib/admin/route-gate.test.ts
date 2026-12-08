// 라우트를 거친 문: 관리자 쿠키가 없으면 401, 역할 표로 권한이 없으면 403, 되면 라우트 본문으로 들어간다(인터뷰 13).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signAdminEmail } from "@/lib/auth/user-cookie";
import { ADMIN_COOKIE } from "@/lib/constants";

const h = vi.hoisted(() => ({ cookie: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "roam_admin" && h.cookie ? { name, value: h.cookie } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/env", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/env")>();
  return { ...mod, adminEmailGateActive: true, adminEmailAllowlist: ["ted@roam.kr", "kim@roam.kr"] };
});

import { getRepository } from "@/lib/repositories";
import { DELETE } from "@/app/api/admin/users/[id]/route";
import { POST as defer } from "@/app/api/admin/dev-progress/defer/route";

const del = () => DELETE(new Request("http://localhost/api/admin/users/nobody", { method: "DELETE" }), { params: Promise.resolve({ id: "nobody" }) });

beforeEach(async () => {
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED");
  h.cookie = null;
  const repo = await getRepository();
  for (const r of await repo.listAdminRoles()) await repo.setAdminRole(r.email, null, null);
  await repo.setAdminRole("ted@roam.kr", "approver", "test");
  await repo.setAdminRole("kim@roam.kr", "member", "test");
});

describe("DELETE /api/admin/users/[id] (destructive)", () => {
  it("관리자 쿠키가 없으면 401", async () => {
    expect(ADMIN_COOKIE).toBe("roam_admin");
    expect((await del()).status).toBe(401);
  });

  it("팀원은 403과 해요체 이유", async () => {
    h.cookie = signAdminEmail("kim@roam.kr");
    const res = await del();
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain("삭제, 합치기, 운영 등록");
  });

  it("승인자는 문을 지나 라우트 본문까지 가요(없는 계정이라 404)", async () => {
    h.cookie = signAdminEmail("ted@roam.kr");
    expect((await del()).status).toBe(404);
  });
});

describe("POST /api/admin/dev-progress/defer (edit + 승인자 역할만 보는 화면)", () => {
  const post = () =>
    defer(new Request("http://localhost/api/admin/dev-progress/defer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemKey: "0123456789abcdef", label: null, deferred: true }) }));

  it("팀원은 빈칸 채우기가 있어도 승인자만 보는 화면이라 403", async () => {
    h.cookie = signAdminEmail("kim@roam.kr");
    const res = await post();
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain("이 화면은 승인자만 볼 수 있어요");
  });

  it("승인자는 미룸을 남겨요", async () => {
    h.cookie = signAdminEmail("ted@roam.kr");
    expect((await post()).status).toBe(200);
  });
});
