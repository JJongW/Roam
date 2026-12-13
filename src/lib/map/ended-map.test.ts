import { describe, expect, it } from "vitest";
import { brightOnly } from "./ended-map";

const booths = [
  { id: "a", kind: "exhibitor" },
  { id: "b", kind: "exhibitor" },
  { id: "c", kind: "exhibitor" },
  { id: "wc", kind: "facility" },
];

describe("끝난 박람회 지도(UI 11)", () => {
  it("남긴 게 없으면 전부 보통(F-A)", () => {
    expect(brightOnly(booths, {})).toBeNull();
  });

  it("남긴 곳과 편의시설만 밝게(F-B)", () => {
    const bright = brightOnly(booths, { a: { heart: true }, b: { memo: "  " } });
    expect(bright && [...bright].sort()).toEqual(["a", "wc"]);
  });
});
