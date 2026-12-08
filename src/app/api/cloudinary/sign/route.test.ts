// Cloudinary 서명은 로그인한 분이나 운영자만(Ted 12-08 보안 수정): 401, 로그인 OK, iOS Bearer 길, 부스 폴더 운영자만, 횟수 제한.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/lib/types";
import { cloudinarySignLimiter } from "@/lib/cloudinary-limiter";

const h = vi.hoisted(() => ({ user: null as User | null, admin: false, adminEmail: "a@roam.ai.kr", adminEdit: true, signed: [] as string[] }));
vi.mock("@/lib/api/session", () => ({ getCurrentUser: async () => h.user }));
vi.mock("@/lib/api/http", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/http")>()),
  isAdminAuthed: async () => h.admin,
  getAdminActor: async () => (h.admin ? h.adminEmail : null),
}));
vi.mock("@/lib/admin/access-server", () => ({
  checkAdminAccess: async () => (h.adminEdit ? { ok: true } : { ok: false, message: "권한이 없어요" }),
}));
vi.mock("@/lib/cloudinary", () => ({
  hasCloudinary: true,
  BOOTH_FOLDER: "roam/booths",
  resolveUploadFolder: (k?: string) =>
    ({ community: "roam/community", notes: "roam/notes", booth: "roam/booths" })[k ?? ""] ?? "roam/community",
  signUpload: (folder: string) => {
    h.signed.push(folder);
    return { cloudName: "c", apiKey: "k", timestamp: 1, signature: "s", folder };
  },
}));

import { POST } from "./route";

const post = (body?: unknown) =>
  POST(
    new Request("http://localhost/api/cloudinary/sign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const user = (id: string): User => ({ id, nickname: id }) as User;

beforeEach(() => {
  h.user = null;
  h.admin = false;
  h.adminEdit = true;
  h.adminEmail = "a@roam.ai.kr";
  h.signed = [];
  cloudinarySignLimiter.reset();
});

describe("POST /api/cloudinary/sign", () => {
  it("로그인 안 했으면 401이고 서명을 만들지 않는다", async () => {
    const res = await post({ folder: "notes" });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
    expect(h.signed).toEqual([]);
  });

  it("로그인했으면(쿠키나 iOS Bearer, 둘 다 getCurrentUser) 서명을 준다", async () => {
    h.user = user("u1");
    const res = await post({ folder: "notes" });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ folder: "roam/notes", signature: "s" });
  });

  it("몸통이 없으면 community 폴더", async () => {
    h.user = user("u1");
    const res = await post();
    expect(res.status).toBe(200);
    expect(h.signed).toEqual(["roam/community"]);
  });

  it("부스 폴더는 방문객이면 403, 편집 권한 있는 운영자면 OK", async () => {
    h.user = user("u1");
    expect((await post({ folder: "booth" })).status).toBe(403);
    h.user = null;
    h.admin = true;
    expect((await post({ folder: "booth" })).status).toBe(200);
    h.adminEdit = false;
    expect((await post({ folder: "booth" })).status).toBe(401);
  });

  it("한 사람이 10분에 60번을 넘기면 429, 다른 사람은 그대로", async () => {
    h.user = user("u1");
    for (let i = 0; i < 60; i++) expect((await post({ folder: "notes" })).status).toBe(200);
    const res = await post({ folder: "notes" });
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
    h.user = user("u2");
    expect((await post({ folder: "notes" })).status).toBe(200);
  });

  it("운영자는 메일마다 따로 센다", async () => {
    h.admin = true;
    for (let i = 0; i < 60; i++) expect((await post({ folder: "booth" })).status).toBe(200);
    expect((await post({ folder: "booth" })).status).toBe(429);
    h.adminEmail = "b@roam.ai.kr";
    expect((await post({ folder: "booth" })).status).toBe(200);
  });
});
