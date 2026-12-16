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

/** 공용 처리 함수를 거치는 라우트: 그 함수가 거는 열쇠. 함수 파일에서 실제로 읽어 맞춰 본다(아래 테스트). */
const HELPERS: Record<string, { file: string; keys: string[] }> = {
  handleTagVerdict: { file: "src/lib/tags/verdict-route.ts", keys: ["edit"] },
};

const KEY_RE = /requireAdmin\(\s*"([^"]*)"/g;

/** 파일 하나의 메서드별 requireAdmin 열쇠(공용 처리 함수를 부르면 그 열쇠). */
function keysOf(src: string): { method: string; keys: string[] }[] {
  const re = /export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g;
  const marks = [...src.matchAll(re)].map((m) => ({ at: m.index!, method: m[1] }));
  return marks.map((m, i) => {
    const seg = src.slice(m.at, marks[i + 1]?.at ?? src.length);
    const keys = [...seg.matchAll(KEY_RE)].map((x) => x[1]);
    for (const [name, h] of Object.entries(HELPERS)) if (seg.includes(`${name}(`)) keys.push(...h.keys);
    return { method: m.method, keys };
  });
}

/** 메서드 규칙에서 벗어나는 자리(이유 포함). 경로는 src/app/api 기준. */
const EXPECTED: Record<string, string[]> = {
  // 승인: 게시, 발송, 연락 금지(인터뷰 5)
  "admin/automation/approvals POST": ["approve"],
  "admin/content/approvals POST": ["approve"],
  "admin/partners/do-not-contact POST": ["approve"],
  "admin/articles/[id]/decision POST": ["approve"],
  // 결정으로 넘어온 것 닫기(정함, 안 함). 결정이라 승인자만(0096, 인터뷰 17)
  "admin/decision-inbox/[id]/answer POST": ["approve"],
  // 행사를 서비스에 올리고 내리기(0101, Ted 12-09). 올릴지는 Ted의 결정이라 승인자만
  "admin/exhibitions/[id]/publish POST": ["approve"],
  "push/test POST": ["approve"],
  // 연락 보드: 보통은 빈칸 채우기, 연락 금지 켜고 끄기만 승인
  "admin/brands/contacts/actions POST": ["edit", "approve"],
  // 권한 바꾸기
  "admin/roles POST": ["manage-roles"],
  // 되돌리기: 역할 표 줄은 권한 바꾸기, 나머지는 빈칸 채우기
  "admin/changes/[id]/undo POST": ["read", "manage-roles", "edit"],
  // 합치기, 운영 등록, 지우기
  "admin/brands/links POST": ["destructive"],
  "admin/issues/cleanup POST": ["destructive"],
  "exhibitions POST": ["destructive"],
  // 미리보기는 읽기, 적용(apply)만 운영 등록
  "admin/intake POST": ["read", "destructive"],
  "admin/exhibitors/backfill POST": ["read", "destructive"],
  // 참가 옮기기(2026-12-16): 미리보기는 읽기, 옮기기는 브랜드 합치기와 같은 운영 등록
  "admin/brands/move POST": ["read", "destructive"],
  // 고른 행사 쿠키만 바꾼다(보기 설정)
  "admin/exhibition-selection POST": ["read"],
};

/** 관리자 밖 경로에서 쓰기를 관리자에게만 여는 파일(읽기 GET은 공개). */
const PUBLIC_READ = ["exhibitions", "exhibitions/[slug]", "events", "events/[id]", "booths", "booths/[id]", "booths/[id]/welcome-kit", "push/test"];

describe("관리자 API 권한 열쇠", () => {
  const all = routes(ROOT).flatMap((f) => {
    const path = relative(ROOT, f).replace(/\/route\.ts$/, "");
    return keysOf(readFileSync(f, "utf8")).map((x) => ({ path, id: `${path} ${x.method}`, ...x }));
  });
  const adminApi = all.filter((x) => x.path.startsWith("admin/"));
  const outside = all.filter((x) => PUBLIC_READ.includes(x.path) && x.method !== "GET");
  const gated = [...adminApi, ...outside];

  it("src/app/api/admin/** 모든 라우트의 모든 메서드에 열쇠가 있어요(빠진 새 라우트는 여기서 걸려요)", () => {
    expect(adminApi.length).toBeGreaterThan(60);
    for (const x of adminApi) expect(x.keys.length, x.id).toBeGreaterThan(0);
  });

  it("관리자 밖 쓰기 라우트(행사, 이벤트, 부스, 테스트 푸시)도 메서드마다 열쇠가 있어요", () => {
    for (const p of PUBLIC_READ) expect(all.some((x) => x.path === p), p).toBe(true);
    for (const x of outside) expect(x.keys.length, x.id).toBeGreaterThan(0);
    // 그 밖에서 requireAdmin을 쓰는 라우트가 생기면 이 목록에 더한다.
    const others = all.filter((x) => !x.path.startsWith("admin/") && !PUBLIC_READ.includes(x.path) && x.keys.length > 0);
    expect(others.map((x) => x.id)).toEqual([]);
  });

  it("열쇠 없는 requireAdmin()이 없고, 열쇠는 다섯 가지 중 하나예요", () => {
    for (const f of routes(ROOT)) expect(readFileSync(f, "utf8"), f).not.toMatch(/await requireAdmin\(\s*\)/);
    for (const x of gated) for (const k of x.keys) expect(KEYS, x.id).toContain(k);
  });

  it("공용 처리 함수가 표에 적은 열쇠를 실제로 걸어요", () => {
    for (const [name, h] of Object.entries(HELPERS)) {
      const src = readFileSync(join(process.cwd(), h.file), "utf8");
      expect([...src.matchAll(KEY_RE)].map((x) => x[1]), name).toEqual(h.keys);
    }
  });

  it("메서드 규칙: GET은 read, DELETE는 destructive, 나머지 쓰기는 edit. 벗어나는 자리는 표에 있어요", () => {
    for (const x of gated) {
      const want = EXPECTED[x.id] ?? [x.method === "GET" ? "read" : x.method === "DELETE" ? "destructive" : "edit"];
      expect(x.keys, x.id).toEqual(want);
    }
    for (const id of Object.keys(EXPECTED)) expect(gated.map((x) => x.id), id).toContain(id);
  });
});
