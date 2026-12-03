import { describe, expect, it } from "vitest";
import { pickBrandMaterial } from "./brand-context";
import type { ProfileField } from "@/lib/types";

const field = (status: ProfileField["status"], value: unknown): ProfileField => ({
  id: "ex:exr_1:photos",
  exhibitorId: "exr_1",
  participantId: null,
  field: "photos",
  value,
  sources: [],
  status,
  verifiedAt: "2026-12-03T00:00:00Z",
  actor: null,
  createdAt: "2026-12-03T00:00:00Z",
  updatedAt: "2026-12-03T00:00:00Z",
});
const items = [
  { path: "/booths/x/1.webp", scope: "주최 측 사이트 공개 사진" },
  { path: "/booths/x/2.webp", scope: "" },
  { path: "javascript:alert(1)", scope: "x" },
];

describe("pickBrandMaterial", () => {
  it("허락이 없으면 수집한 사진을 허락 전 사진으로 낸다", () => {
    expect(pickBrandMaterial("exr_1", [field("collected", items)], null)).toEqual({
      photos: ["/booths/x/1.webp", "/booths/x/2.webp"],
      unpermitted: ["/booths/x/1.webp", "/booths/x/2.webp"],
      intro: null,
    });
  });
  it("허락된 사진이 먼저 오고, 범위가 빈 사진만 허락 전으로 남는다", () => {
    const m = pickBrandMaterial("exr_1", [field("reviewed", items)], { status: "granted", allowedUse: ["sent-photo"] });
    expect(m.photos).toEqual(["/booths/x/1.webp", "/booths/x/2.webp"]);
    expect(m.unpermitted).toEqual(["/booths/x/2.webp"]);
  });
});
