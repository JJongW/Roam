import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("@/lib/api/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/client")>("@/lib/api/client");
  return { ...actual, api: { get: (...a: unknown[]) => get(...a) } };
});

import { ApiClientError } from "@/lib/api/client";
import type { NextFairBrand } from "./next-fair";
import { BOOTH_BRAND_CACHE_KEY, groupGuestBrands, loadGuestBrandHearts, resolveBoothBrands } from "./guest-hearts";

const fair = { slug: "sif-2026", name: "서울일러스트페어", startDate: "2026-12-18", endDate: "2026-12-21" };
const next = (brandId: string, name: string): NextFairBrand => ({
  brandId,
  name,
  fair,
  booth: { id: `b-${brandId}`, code: "A-1" },
  thumbnailUrl: null,
});

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
});

describe("groupGuestBrands", () => {
  it("부스 하트를 대표 브랜드로 묶고 브랜드 하트와 합친다", () => {
    const out = groupGuestBrands(
      { b1: { e: "x", n: "브랜드X" }, b2: { e: "x", n: "브랜드X" }, b3: { e: null, n: null } },
      ["y"],
      [next("y", "브랜드Y")],
    );
    expect(out).toEqual([
      { exhibitorId: "y", name: "브랜드Y", boothIds: [], direct: true, next: next("y", "브랜드Y") },
      { exhibitorId: "x", name: "브랜드X", boothIds: ["b1", "b2"], direct: false, next: null },
    ]);
  });

  it("이름을 어디서도 모르는 브랜드는 뺀다", () => {
    expect(groupGuestBrands({}, ["z"], [])).toEqual([]);
  });
});

describe("resolveBoothBrands", () => {
  it("한 번 알아 둔 부스는 다시 묻지 않고, 없어진 부스도 적어 둔다", async () => {
    get.mockImplementation(async (path: string) => {
      if (path === "/api/booths/b1") return { booth: { id: "b1", exhibitorId: "x", exhibitorName: "브랜드X" } };
      if (path === "/api/booths/gone")
        throw new ApiClientError({ code: "NOT_FOUND", message: "없음" }, 404);
      throw new ApiClientError({ code: "INTERNAL", message: "x" }, 0, "OFFLINE");
    });
    const first = await resolveBoothBrands(["b1", "gone", "offline"]);
    expect(first).toEqual({ b1: { e: "x", n: "브랜드X" }, gone: { e: null, n: null } });
    expect(JSON.parse(localStorage.getItem(BOOTH_BRAND_CACHE_KEY) ?? "{}")).not.toHaveProperty("offline");

    get.mockClear();
    await resolveBoothBrands(["b1", "gone"]);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("loadGuestBrandHearts", () => {
  it("하트가 없으면 아무것도 부르지 않는다", async () => {
    expect(await loadGuestBrandHearts({ heartedBoothIds: [], brandHeartIds: [] })).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });

  it("브랜드 id로 공개 next-fairs를 부르고, 못 받으면 이름만 남긴다", async () => {
    get.mockImplementation(async (path: string) => {
      if (path === "/api/booths/b1") return { booth: { id: "b1", exhibitorId: "x", exhibitorName: "브랜드X" } };
      if (path.startsWith("/api/brands/next-fairs")) throw new Error("429");
      throw new Error(path);
    });
    const out = await loadGuestBrandHearts({ heartedBoothIds: ["b1"], brandHeartIds: [] });
    expect(get).toHaveBeenCalledWith("/api/brands/next-fairs?ids=x");
    expect(out.map((g) => [g.name, g.next])).toEqual([["브랜드X", null]]);
  });

  it("다음 참가가 있으면 붙인다", async () => {
    get.mockImplementation(async (path: string) => {
      if (path === "/api/booths/b1") return { booth: { id: "b1", exhibitorId: "x", exhibitorName: "브랜드X" } };
      return { data: { today: "2026-12-13", brands: [next("x", "브랜드X 회차 이름")] } };
    });
    const [g] = await loadGuestBrandHearts({ heartedBoothIds: ["b1"], brandHeartIds: [] });
    expect(g.name).toBe("브랜드X 회차 이름");
    expect(g.next?.fair.slug).toBe("sif-2026");
  });
});
