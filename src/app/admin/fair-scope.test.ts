// 관리자 행사 고르기가 어디서 어떻게 보이는지 고정한다.
// 2026-11-19 Ted: 홈에 박람회 선택기가 떠 있으면 거르는 것처럼 읽힌다.
// 2026-12-07 Ted(메뉴 B): 어느 화면이든 위쪽에 행사 고르기를 둔다. 그래서 고르기는 레이아웃 한 곳에 있고,
// 박람회 하나를 보는 화면(FAIR_SCOPED_PATHS)에서만 고른 행사가 보이고 나머지는 "전체"로 보인다.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it, expect } from "vitest";
import { ADMIN_NAV, ADMIN_NAV_ITEMS, ADMIN_NAV_SECTIONS, FAIR_SCOPED_PATHS, isFairScopedPath } from "@/lib/admin/nav";

const ADMIN_DIR = join(process.cwd(), "src/app/admin");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return pages(p);
    return name === "page.tsx" ? [p] : [];
  });
}

/** 파일 경로 → 라우트("/admin/booths"). */
function route(file: string): string {
  const rel = relative(ADMIN_DIR, file).replace(/\/?page\.tsx$/, "");
  return rel ? `/admin/${rel}` : "/admin";
}

const sources = new Map(pages(ADMIN_DIR).map((f) => [route(f), readFileSync(f, "utf8")]));

/** ?fair=로 고르는 화면. 쿠키도 같이 읽는다. */
const URL_SCOPED = ["/admin/brands/contacts"];

describe("관리자 행사 고르기 범위", () => {
  it("박람회 하나를 보는 화면은 제목 아래에 기준 행사를 적는다", () => {
    const withHeader = [...sources]
      .filter(([, src]) => src.includes("<AdminFairHeader"))
      .map(([r]) => r)
      .sort();
    expect(withHeader).toEqual(FAIR_SCOPED_PATHS.filter((p) => !URL_SCOPED.includes(p)).sort());
  });

  it("고른 박람회를 읽는 화면은 FAIR_SCOPED_PATHS에 있다(위쪽 고르기가 그 행사를 보여 준다)", () => {
    for (const [r, src] of sources) {
      const readsScope =
        src.includes("getAdminFairScope") ||
        src.includes("ADMIN_EXHIBITION_COOKIE") ||
        src.includes("resolveAdminExhibition");
      expect(readsScope, r).toBe(isFairScopedPath(r));
    }
  });

  it("홈과 전체 화면은 행사로 거르지 않는다", () => {
    for (const r of ["/admin", "/admin/overview", "/admin/brands", "/admin/accounts", "/admin/design-system", "/admin/exhibitions"]) {
      expect(sources.get(r), r).toBeDefined();
      expect(isFairScopedPath(r), r).toBe(false);
    }
  });

  it("고르기는 레이아웃 한 곳에만 있다", () => {
    const layout = readFileSync(join(ADMIN_DIR, "layout.tsx"), "utf8");
    expect(layout).toContain("<AdminFairBar");
    for (const [r, src] of sources) expect(src, r).not.toContain("AdminFairBar");
  });

  it("메뉴의 모든 주소에 화면이 있다(주소를 바꾸지 않는다)", () => {
    for (const it of ADMIN_NAV_ITEMS) expect(sources.has(it.href), it.href).toBe(true);
  });
});

describe("메뉴 섹션(2026-12-07 Ted)", () => {
  it("홈은 맨 위에 혼자, 모든 묶음이 한 섹션에 한 번씩 든다", () => {
    expect(ADMIN_NAV_SECTIONS[0]).toEqual({ label: null, groups: ["home"] });
    expect(ADMIN_NAV_SECTIONS.map((s) => s.label)).toEqual([null, "운영", "분석", "팀", "시스템"]);
    expect(ADMIN_NAV_SECTIONS.flatMap((s) => s.groups).sort()).toEqual(ADMIN_NAV.map((g) => g.key).sort());
  });
});
