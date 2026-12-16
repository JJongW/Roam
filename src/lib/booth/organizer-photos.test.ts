import { describe, expect, it } from "vitest";
import { organizerPhotoKey, organizerPhotosManifestSchema, planOrganizerPhotos } from "./organizer-photos";

const sha = (c: string) => c.repeat(64);
const manifest = organizerPhotosManifestSchema.parse({
  version: "organizer-photos.v1",
  exhibitionSlug: "fair",
  bucket: "brand-photos",
  prefix: "organizer/fair",
  source: "주최 측 참가사 상세 공개 사진",
  maxPerBooth: 2,
  booths: [
    { code: "A001", sourceUrl: "https://x.test/1", photos: [{ file: "/p/a0", sha256: sha("a"), url: "https://x.test/a.jpg" }, { file: "/p/a0b", sha256: sha("a"), url: "https://x.test/a2.jpg" }, { file: "/p/b", sha256: sha("b"), url: "https://x.test/b.jpg" }, { file: "/p/c", sha256: sha("c"), url: "https://x.test/c.jpg" }] },
    { code: "A002", sourceUrl: "https://x.test/2", photos: [{ file: "/p/d", sha256: sha("d"), url: "https://x.test/d.jpg" }] },
    { code: "A003", sourceUrl: "https://x.test/3", photos: [] },
    { code: "Z999", sourceUrl: "https://x.test/9", photos: [{ file: "/p/e", sha256: sha("e"), url: "https://x.test/e.jpg" }] },
    { code: "F001", sourceUrl: "https://x.test/f", photos: [{ file: "/p/f", sha256: sha("f"), url: "https://x.test/f.jpg" }] },
  ],
});
const booths = [
  { id: "b1", code: "A001", name: "하나", kind: "exhibitor" as const, images: [] },
  { id: "b2", code: "A002", name: "둘", kind: "exhibitor" as const, images: ["/booths/old/x.webp"] },
  { id: "b3", code: "A003", name: "셋", kind: "exhibitor" as const, images: [] },
  { id: "bf", code: "F001", name: "화장실", kind: "facility" as const, images: [] },
];

describe("planOrganizerPhotos", () => {
  const plans = planOrganizerPhotos({ manifest, booths, publicUrl: (k) => `https://cdn/${k}` });
  const by = (code: string) => plans.find((p) => p.code === code)!;

  it("빈 부스만 채우고 같은 사진은 한 번, 상한까지만", () => {
    expect(by("A001").action).toBe("fill");
    expect(by("A001").images).toEqual([
      `https://cdn/${organizerPhotoKey("organizer/fair", "A001", sha("a"))}`,
      `https://cdn/${organizerPhotoKey("organizer/fair", "A001", sha("b"))}`,
    ]);
  });

  it("사진이 있는 부스는 덮지 않는다", () => {
    expect(by("A002")).toMatchObject({ action: "has-images", existing: 1, images: [], uploads: [] });
  });

  it("사진 없음, 운영에 없는 번호, 시설 칸은 건너뛴다", () => {
    expect(by("A003").action).toBe("no-photos");
    expect(by("Z999").action).toBe("no-booth");
    expect(by("F001").action).toBe("facility");
  });

  it("대표 브랜드에 브랜드가 보내 준 사진이 있는 부스는 채우지 않는다", () => {
    const withBrand = planOrganizerPhotos({ manifest, booths, publicUrl: (k) => `https://cdn/${k}`, brandPhotoBoothIds: new Set(["b1"]) });
    expect(withBrand.find((p) => p.code === "A001")).toMatchObject({ action: "has-brand-photos", images: [], uploads: [] });
    expect(withBrand.find((p) => p.code === "A002")!.action).toBe("has-images");
  });

  it("열쇠는 내용 해시라 다시 돌려도 같다", () => {
    expect(organizerPhotoKey("organizer/fair", "A001", sha("a"))).toBe(`organizer/fair/a001/${"a".repeat(16)}.webp`);
  });
});
