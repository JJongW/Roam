// 관리자 API 권한 열쇠 지키기(2026-12-08 PRD 인터뷰 13). requireAdmin(permission)은 열쇠가 꼭 있어야 하고(타입),
// 이 테스트는 그 열쇠가 메서드와 맞는지 본다: 읽기(GET)는 read, 지우기(DELETE)는 destructive,
// 게시와 발송과 연락 금지 승인은 approve, 역할 바꾸기는 manage-roles. 새 라우트가 다른 열쇠를 쓰려면 아래 표에 이유와 함께 더한다.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src/app/api");
const KEYS = ["read", "edit", "approve", "destructive", "manage-roles"];

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return routes(p);
    return n === "route.ts" ? [p] : [];
  });
}

/** 파일 하나의 메서드별 requireAdmin 열쇠. */
function keysOf(src: string): { method: string; keys: string[] }[] {
  const re = /export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g;
  const marks = [...src.matchAll(re)].map((m) => ({ at: m.index!, method: m[1] }));
  return marks.map((m, i) => {
    const seg = src.slice(m.at, marks[i + 1]?.at ?? src.length);
    return { method: m.method, keys: [...seg.matchAll(/requireAdmin\(\s*"([^"]*)"\s*\)/g)].map((x) => x[1]) };
  });
}

/** 메서드 규칙에서 벗어나는 자리(이유 포함). 경로는 src/app/api 기준. */
const EXPECTED: Record<string, string[]> = {
  // 승인: 게시, 발송, 연락 금지(인터뷰 5)
  "admin/automation/approvals POST": ["approve"],
  "admin/content/approvals POST": ["approve"],
  "admin/partners/do-not-contact POST": ["approve"],
  "admin/articles/[id]/decision POST": ["approve"],
  "push/test POST": ["approve"],
  // 권한 바꾸기
  "admin/roles POST": ["manage-roles"],
  // 합치기, 운영 등록, 지우기
  "admin/brands/links POST": ["destructive"],
  "admin/issues/cleanup POST": ["destructive"],
  "exhibitions POST": ["destructive"],
  // 미리보기는 읽기, 적용(apply)만 운영 등록
  "admin/intake POST": ["read", "destructive"],
  "admin/exhibitors/backfill POST": ["read", "destructive"],
  // 고른 행사 쿠키만 바꾼다(보기 설정)
  "admin/exhibition-selection POST": ["read"],
};

describe("관리자 API 권한 열쇠", () => {
  const all = routes(ROOT).flatMap((f) => {
    const path = relative(ROOT, f).replace(/\/route\.ts$/, "");
    return keysOf(readFileSync(f, "utf8")).map((x) => ({ id: `${path} ${x.method}`, ...x }));
  });
  const gated = all.filter((x) => x.keys.length > 0);

  it("열쇠 없는 requireAdmin()이 없어요", () => {
    for (const f of routes(ROOT)) expect(readFileSync(f, "utf8"), f).not.toMatch(/await requireAdmin\(\s*\)/);
    expect(gated.length).toBeGreaterThan(60);
    for (const x of gated) for (const k of x.keys) expect(KEYS, x.id).toContain(k);
  });

  it("메서드 규칙: GET은 read, DELETE는 destructive, 나머지 쓰기는 edit. 벗어나는 자리는 표에 있어요", () => {
    for (const x of gated) {
      const want = EXPECTED[x.id] ?? [x.method === "GET" ? "read" : x.method === "DELETE" ? "destructive" : "edit"];
      expect(x.keys, x.id).toEqual(want);
    }
    for (const id of Object.keys(EXPECTED)) expect(gated.map((x) => x.id), id).toContain(id);
  });
});
