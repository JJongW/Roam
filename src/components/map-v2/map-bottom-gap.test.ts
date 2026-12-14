import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 12-12 Ted: 아래 여백이 두 번 들어가지 않게. 지도 아래 묶음 한 곳만 "안전 영역 + 8"을 주고, 카드 칸은 주지 않는다.
const root = process.cwd();
const screen = readFileSync(join(root, "src/components/map-v2/fair-map-screen.tsx"), "utf8");
const css = readFileSync(join(root, "src/app/globals.css"), "utf8");

function bottomBlock(): string {
  const start = screen.indexOf("ref={bottomRef}");
  expect(start).toBeGreaterThan(-1);
  const end = screen.indexOf("\n      </div>\n", start);
  return screen.slice(start, end);
}

describe("지도 아래 여백은 한 번만(12-12 Ted)", () => {
  it("아래 묶음은 pb-safe-x2(안전 영역 + 8) 하나다", () => {
    const block = bottomBlock();
    expect(block).toContain("pb-safe-x2");
    expect(block).not.toMatch(/\bpb-safe\b(?!-)/);
    expect(block).not.toContain("md:pb-");
  });

  it("부스 카드나 편의시설 카드가 떠도 아래 묶음은 안전 영역 + 8, 좌우 16 그대로다(12-14 Ted)", () => {
    const block = bottomBlock();
    expect(block).toContain("px-v2-x4 pb-safe-x2");
    expect(block).not.toContain("pb-safe-x4");
    expect(css).not.toMatch(/\.pb-safe-x4\b/);
  });

  it("부스 카드, 시설 카드, 길 안내, 입구, 로미 칸은 아래 여백을 따로 주지 않는다", () => {
    expect(bottomBlock()).not.toContain("pb-v2-x2");
  });

  it("pb-safe-x2는 안전 영역에 v2 간격 x2(8)를 더한다. 최소값 바닥이 없어 안전 영역이 0이면 8이다", () => {
    const rule = css.match(/\.pb-safe-x2\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("calc(env(safe-area-inset-bottom) + var(--roam-v2-spacing-x2))");
    expect(rule).not.toContain("max(");
  });
});

// 12-14 Ted: 라이트에서 카드 면(bg/neutral-muted)과 지도 바닥이 거의 같아, 지도 위 두 카드에만 가장 옅은 테두리.
describe("지도 위 부스 카드와 편의시설 카드 테두리(12-14 Ted)", () => {
  const read = (f: string) => readFileSync(join(root, f), "utf8");
  it.each([
    "src/components/map-v2/booth-card.tsx",
    "src/components/map-v2/facility-card.tsx",
  ])("%s 면에 border border-v2-stroke-neutral-subtle", (f) => {
    expect(read(f)).toMatch(/border border-v2-stroke-neutral-subtle bg-v2-bg-neutral-muted/);
  });
});
