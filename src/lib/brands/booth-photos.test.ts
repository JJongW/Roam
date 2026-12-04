import { describe, expect, it } from "vitest";
import { boothPhotoSource, brandPhotoPaths, mergeBoothImages, withBrandPhotos } from "./booth-photos";
import type { Repository } from "@/lib/repositories/types";
import type { ProfileField } from "@/lib/types";

const photos = (over: Partial<ProfileField> = {}): ProfileField => ({
  id: "ex:x1:photos",
  exhibitorId: "x1",
  participantId: null,
  field: "photos",
  value: [
    { path: "https://cdn/brand-photos/a.jpg", scope: "브랜드가 DM으로 보낸 사진" },
    { path: "https://cdn/brand-photos/b.jpg", scope: "브랜드가 DM으로 보낸 사진" },
  ],
  sources: ["brand-sent:instagram-dm/newyear-store-2026/x/소개.md"],
  status: "reviewed",
  verifiedAt: "",
  actor: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});
const granted = { status: "granted", allowedUse: ["sent-photo"] };

describe("brandPhotoPaths — 허락 받은 브랜드 사진만(2026-12-04 Ted)", () => {
  it("사람이 확인한 사진 칸 + 그 회차 사진 허락이면 사진 주소를 낸다", () => {
    expect(brandPhotoPaths(photos(), granted)).toEqual(["https://cdn/brand-photos/a.jpg", "https://cdn/brand-photos/b.jpg"]);
    expect(brandPhotoPaths(photos({ status: "artist_confirmed" }), { status: "partial", allowedUse: ["account-photo"] })).toHaveLength(2);
  });

  it("주최 측 사이트에서 모은 사진 칸(collected)은 브랜드 사진이 아니다 — booth.images로 이미 나간다", () => {
    expect(brandPhotoPaths(photos({ status: "collected" }), granted)).toEqual([]);
    expect(brandPhotoPaths(photos({ status: "ai_draft" }), granted)).toEqual([]);
    expect(brandPhotoPaths(photos({ status: "stale" }), granted)).toEqual([]);
  });

  it("허락이 없거나 사진 범위가 아니면 내지 않는다", () => {
    expect(brandPhotoPaths(photos(), null)).toEqual([]);
    expect(brandPhotoPaths(photos(), { status: "replied", allowedUse: ["sent-photo"] })).toEqual([]);
    expect(brandPhotoPaths(photos(), { status: "declined", allowedUse: ["sent-photo"] })).toEqual([]);
    expect(brandPhotoPaths(photos(), { status: "granted", allowedUse: ["text"] })).toEqual([]);
  });

  it("값 모양이 틀린 줄은 건너뛴다", () => {
    expect(brandPhotoPaths(photos({ value: [{ path: " " }, { scope: "x" }, "y", { path: "p.jpg", scope: "s" }] }), granted)).toEqual(["p.jpg"]);
    expect(brandPhotoPaths(photos({ field: "intro" }), granted)).toEqual([]);
  });
});

describe("mergeBoothImages, boothPhotoSource", () => {
  it("브랜드 사진 먼저, 주최 측 사진 뒤, 같은 주소는 한 번만", () => {
    expect(mergeBoothImages(["b1", "b2"], ["o1", "b1", ""])).toEqual(["b1", "b2", "o1"]);
    expect(mergeBoothImages([], ["o1"])).toEqual(["o1"]);
  });
  it("분석 값", () => {
    expect(boothPhotoSource(0, 0)).toBe("none");
    expect(boothPhotoSource(0, 2)).toBe("organizer");
    expect(boothPhotoSource(2, 2)).toBe("brand");
    expect(boothPhotoSource(2, 3)).toBe("mixed");
  });
});

describe("withBrandPhotos", () => {
  const repo = (over: Partial<Repository> = {}) =>
    ({
      listPrimaryBrandLinks: async () => ({ b1: { exhibitorId: "x1", participantId: "p1" }, b2: { exhibitorId: "x2", participantId: "p2" } }),
      listBrandPhotoSources: async () => ({ photos: { x1: photos(), x2: photos({ exhibitorId: "x2" }) }, permissions: { p1: granted } }),
      ...over,
    }) as unknown as Repository;

  it("허락이 선 부스만 브랜드 사진을 앞에 붙이고 몇 장인지 알린다", async () => {
    const out = await withBrandPhotos(repo(), [
      { id: "b1", images: ["/booths/o1.webp"] },
      { id: "b2", images: ["/booths/o2.webp"] },
      { id: "b3", images: [] },
    ]);
    expect(out[0]).toEqual({
      id: "b1",
      images: ["https://cdn/brand-photos/a.jpg", "https://cdn/brand-photos/b.jpg", "/booths/o1.webp"],
      brandPhotoCount: 2,
    });
    // 허락이 없는 브랜드(x2)와 연결이 없는 부스는 그대로(키도 안 붙는다).
    expect(out[1]).toEqual({ id: "b2", images: ["/booths/o2.webp"] });
    expect(out[2]).toEqual({ id: "b3", images: [] });
  });

  it("조회가 실패하면 주최 측 사진 그대로(화면은 떠야 한다)", async () => {
    const failing = repo({
      listBrandPhotoSources: async () => {
        throw new Error("down");
      },
    });
    expect(await withBrandPhotos(failing, [{ id: "b1", images: ["o"] }])).toEqual([{ id: "b1", images: ["o"] }]);
  });
});
