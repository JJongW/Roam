// 공개 읽기의 CDN 캐시(2026-12-25, lib/api/http.ts PUBLIC_READ_CACHE).
// 방문객 200에만 public이 붙고, 관리자 답은 private이고, 막힌 답(404, 409)에는 붙지 않는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

const admin = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/api/http", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/http")>()),
  isAdminAuthed: async () => admin.on,
}));

import { getRepository } from "@/lib/repositories";
import { PUBLIC_READ_CACHE } from "@/lib/api/http";
import { GET as boothGET } from "./booths/[id]/route";
import { GET as boothListGET } from "./exhibitions/[slug]/booths/route";
import { GET as fairGET } from "./exhibitions/[slug]/route";
import { GET as visitorInfoGET } from "./exhibitions/[slug]/visitor-info/route";

const SLUG = "sif-2026";
const slugCtx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const req = (path: string) => new Request(`http://localhost${path}`);

beforeEach(async () => {
  admin.on = false;
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  await (await getRepository()).listExhibitions(); // 스토어 초기화
});

describe("공개 읽기 CDN 캐시", () => {
  it("방문객의 부스 상세, 부스 목록, 행사 상세, 관람 안내 200은 CDN이 든다", async () => {
    const repo = await getRepository();
    const boothId = (await repo.listBooths(SLUG, { limit: 1 })).data[0].id;
    const responses = [
      await boothGET(req(`/api/booths/${boothId}`), { params: Promise.resolve({ id: boothId }) }),
      await boothListGET(req(`/api/exhibitions/${SLUG}/booths?limit=5`), slugCtx(SLUG)),
      await fairGET(req(`/api/exhibitions/${SLUG}`), slugCtx(SLUG)),
      await visitorInfoGET(req(`/api/exhibitions/${SLUG}/visitor-info`), slugCtx(SLUG)),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe(PUBLIC_READ_CACHE);
    }
  });

  it("관리자 답은 CDN에 남기지 않는다(안 올린 행사가 방문객에게 새지 않게)", async () => {
    admin.on = true;
    const repo = await getRepository();
    const boothId = (await repo.listBooths(SLUG, { limit: 1 })).data[0].id;
    const responses = [
      await boothGET(req(`/api/booths/${boothId}`), { params: Promise.resolve({ id: boothId }) }),
      await boothListGET(req(`/api/exhibitions/${SLUG}/booths?limit=5`), slugCtx(SLUG)),
      await fairGET(req(`/api/exhibitions/${SLUG}`), slugCtx(SLUG)),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("없는 부스와 없는 행사(404)에는 캐시 머리를 붙이지 않는다", async () => {
    const r1 = await boothGET(req("/api/booths/nope"), { params: Promise.resolve({ id: "nope" }) });
    const r2 = await fairGET(req("/api/exhibitions/nope"), slugCtx("nope"));
    for (const res of [r1, r2]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).not.toBe(PUBLIC_READ_CACHE);
    }
  });
});
