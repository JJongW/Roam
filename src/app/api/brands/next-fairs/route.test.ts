// 공개 API 문: 입력 검사, 횟수 제한, 캐시 머리글, 쿠키 없이 열림. 계산은 lib/brands/next-fair.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextFairLimiter } from "@/lib/brands/next-fair-limiter";

const h = vi.hoisted(() => ({ asked: [] as string[][] }));
vi.mock("@/lib/repositories", () => ({
  getRepository: async () => ({
    listUpcomingParticipations: async (ids: string[]) => {
      h.asked.push(ids);
      return ids.includes("ex1")
        ? [
            {
              exhibitorId: "ex1",
              participantId: "p1",
              displayName: "브랜드 하나",
              exhibition: { id: "f1", slug: "hometabledeco-2026", name: "홈테이블데코페어", venue: "코엑스", startDate: "2099-12-18", endDate: "2099-12-21" },
              booth: { id: "b1", code: "A07", name: "브랜드 하나", images: ["https://img/a07.jpg"] },
            },
          ]
        : [];
    },
    openExhibitionIds: async (ids: string[]) => new Set(ids),
    getExhibitorNames: async () => ({}),
    listBrandPhotoSources: async () => ({ photos: {}, permissions: {} }),
  }),
}));

import { GET } from "./route";

const get = (qs: string, ip = "203.0.113.9") =>
  GET(new Request(`http://localhost/api/brands/next-fairs${qs}`, { headers: { "x-forwarded-for": ip } }));

beforeEach(() => {
  nextFairLimiter.reset();
  h.asked = [];
});

describe("GET /api/brands/next-fairs", () => {
  it("로그인 없이 다음 참가를 주고 CDN 캐시 머리글을 단다", async () => {
    const res = await get("?ids=ex1,ex2,ex1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=300, stale-while-revalidate=600");
    const body = await res.json();
    expect(body.data.brands).toEqual([
      {
        brandId: "ex1",
        name: "브랜드 하나",
        fair: { slug: "hometabledeco-2026", name: "홈테이블데코페어", startDate: "2099-12-18", endDate: "2099-12-21" },
        booth: { id: "b1", code: "A07" },
        thumbnailUrl: "https://img/a07.jpg",
      },
    ]);
    expect(typeof body.data.today).toBe("string");
    expect(h.asked[0]).toEqual(["ex1", "ex2"]);
  });

  it("exclude로 그 박람회를 뺀다", async () => {
    const body = await (await get("?ids=ex1&exclude=hometabledeco-2026")).json();
    expect(body.data.brands).toEqual([]);
  });

  it.each([
    ["ids 없음", ""],
    ["빈 ids", "?ids=,,"],
    ["31개", `?ids=${Array.from({ length: 31 }, (_, i) => `e${i}`).join(",")}`],
    ["이상한 글자", "?ids=ex1,%3Cscript%3E"],
    ["모르는 키", "?ids=ex1&userId=u1"],
  ])("%s → 400", async (_, qs) => {
    const res = await get(qs);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION");
    expect(h.asked).toEqual([]);
  });

  it("IP마다 1분에 60번, 넘으면 429", async () => {
    for (let i = 0; i < 60; i++) expect((await get("?ids=ex1")).status).toBe(200);
    const res = await get("?ids=ex1");
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
    expect((await get("?ids=ex1", "198.51.100.1")).status).toBe(200);
  });
});
