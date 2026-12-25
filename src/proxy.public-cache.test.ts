// 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)를 위한 proxy 두 가지:
// 관리자는 지도와 부스 목록을 요청마다 그리는 미리보기로 돌리고, 옛 행사 주소는 화면 함수 없이 지도로 넘긴다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const admin = vi.hoisted(() => ({ on: false, seen: [] as (string | undefined)[] }));
vi.mock("@/lib/auth/user-cookie", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/user-cookie")>()),
  isAdminCookieValue: (raw: string | undefined) => {
    admin.seen.push(raw);
    return admin.on;
  },
}));

import { ADMIN_PREVIEW_PATTERN, proxy } from "@/proxy";

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} });
const rewriteOf = (res: Response) => res.headers.get("x-middleware-rewrite");

beforeEach(() => {
  admin.on = false;
  admin.seen = [];
});

describe("관리자 미리보기로 돌리기", () => {
  it("방문객은 캐시에 든 지도와 부스 목록을 그대로 받는다", () => {
    for (const p of ["/exhibitions/sif-2026/map", "/exhibitions/sif-2026/booths"]) {
      const res = proxy(req(p));
      expect(res.status).toBe(200);
      expect(rewriteOf(res)).toBeNull();
    }
  });

  it("관리자 쿠키면 같은 주소를 요청마다 그리는 preview로 돌린다(검색어 그대로)", () => {
    admin.on = true;
    const res = proxy(req("/exhibitions/sif-2026/map?booth=b1&route=1", "roam_admin=signed"));
    expect(new URL(rewriteOf(res)!).pathname).toBe("/exhibitions/sif-2026/map/preview");
    expect(new URL(rewriteOf(res)!).search).toBe("?booth=b1&route=1");
    expect(admin.seen).toContain("signed");
    expect(new URL(rewriteOf(proxy(req("/exhibitions/sif-2026/booths?c=hearts")))!).pathname).toBe(
      "/exhibitions/sif-2026/booths/preview",
    );
  });

  it("다른 경로는 돌리지 않는다", () => {
    for (const p of ["/exhibitions/sif-2026/notes", "/booths/b1", "/exhibitions/sif-2026/map/preview", "/"])
      expect(ADMIN_PREVIEW_PATTERN.test(p)).toBe(false);
  });
});

describe("옛 행사 주소는 지도로", () => {
  it("지도로 307, 고른 부스 하나만 들고 간다(page.tsx와 같은 규칙)", () => {
    const go = (p: string) => {
      const res = proxy(req(p));
      expect(res.status).toBe(307);
      const u = new URL(res.headers.get("location")!);
      return u.pathname + u.search;
    };
    expect(go("/exhibitions/seoul-illustration-fair")).toBe("/exhibitions/seoul-illustration-fair/map");
    expect(go("/exhibitions/fair?booth=b-1")).toBe("/exhibitions/fair/map?booth=b-1");
    expect(go("/exhibitions/fair?rhythm=slow&round=2")).toBe("/exhibitions/fair/map");
    expect(go("/exhibitions/fair?booth=")).toBe("/exhibitions/fair/map");
  });
});
