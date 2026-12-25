// 0101(exhibition.published_at)과 SupabaseRepository가 같은 계약을 말하는지, 그리고 0101 적용 전에도 운영이 깨지지 않는지 본다.
// SQL 자체는 PGlite로 두 번 돌려 봤다(결정 기록 docs/decisions/2026-12-09_행사는-Ted가-올려야-보임.md). 여기선 가짜 클라이언트로 저장소만 본다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMissingPublishColumn } from "@/lib/exhibition/publish";

const db = vi.hoisted(() => ({ migrated: false, rows: [] as Record<string, unknown>[], updates: [] as unknown[] }));

const MISSING = { code: "42703", message: "column exhibition.published_at does not exist" };

function builder(table: string) {
  const ops: { m: string; a: unknown[] }[] = [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "not", "or", "limit", "order", "maybeSingle", "update", "range"])
    b[m] = (...a: unknown[]) => {
      ops.push({ m, a });
      return b;
    };
  b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(respond(table, ops)).then(ok, bad);
  return b;
}

function respond(table: string, ops: { m: string; a: unknown[] }[]) {
  const sel = String(ops.find((o) => o.m === "select")?.a[0] ?? "");
  if (table === "booth") return { data: [{ id: "b1" }], error: null }; // 모든 행사에 놓인 부스가 있다
  if (table !== "exhibition") return { data: [], error: null };
  const wantsPublish = /published_(at|by)/.test(sel) || ops.some((o) => o.m === "not");
  if (wantsPublish && !db.migrated) return { data: null, error: MISSING };
  const upd = ops.find((o) => o.m === "update");
  if (upd) {
    db.updates.push(upd.a[0]);
    const id = ops.find((o) => o.m === "eq")?.a[1];
    const row = db.rows.find((r) => r.id === id)!;
    Object.assign(row, upd.a[0]);
    return { data: row, error: null };
  }
  let rows = db.rows.map((r) => (db.migrated ? r : Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("published_")))));
  const inIds = ops.find((o) => o.m === "in");
  if (inIds) rows = rows.filter((r) => (inIds.a[1] as string[]).includes(String(r.id)));
  const eq = ops.find((o) => o.m === "eq");
  if (eq) rows = rows.filter((r) => r[eq.a[0] as string] === eq.a[1]);
  if (ops.some((o) => o.m === "not")) rows = rows.filter((r) => r.published_at != null);
  if (ops.some((o) => o.m === "maybeSingle")) return { data: rows[0] ?? null, error: null };
  // openExhibitionIds는 행사 줄에 놓인 부스 한 줄을 붙여 묻는다(2026-12-25). 모든 행사에 놓인 부스가 있다.
  if (sel.includes("booth(")) return { data: rows.map((r) => ({ id: r.id, booth: [{ id: "b1" }] })), error: null };
  return { data: rows, error: null };
}

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => ({ from: builder }),
  createServerClient: async () => ({ from: builder }),
  createBearerClient: () => ({ from: builder }),
}));

async function repo() {
  vi.resetModules();
  const { SupabaseRepository } = await import("./repository");
  return new SupabaseRepository();
}

const base = { slug: "", name: "", venue: "", description: "", start_date: "2027-01-01", end_date: "2027-01-03", map_width: 1000, map_height: 700, tips: {}, created_at: "t" };

beforeEach(() => {
  process.env.ROAM_WORKER = "1"; // db()가 서비스 클라이언트를 쓰게(요청 밖)
  db.migrated = false;
  db.updates = [];
  db.rows = [
    { ...base, id: "exh_open", slug: "open", published_at: "2026-12-09T00:00:00+00:00", published_by: "migration-0101" },
    { ...base, id: "exh_hidden", slug: "hidden", published_at: null, published_by: null },
  ];
});

describe("0101 적용 전(칸 없음): 예전처럼 다 보인다", () => {
  it("목록, 상세, 열림, 노출 id가 모두 예전 그대로이고, 관리자 상태는 null, 올리기는 던진다", async () => {
    const r = await repo();
    const list = (await r.listExhibitions()).data;
    expect(list.map((e) => e.slug)).toEqual(["open", "hidden"]);
    expect(list[0].publishedAt).toBeUndefined();
    expect(await r.getExhibition("hidden")).not.toBeNull();
    expect([...(await r.publishedExhibitionIds(["exh_open", "exh_hidden"]))].sort()).toEqual(["exh_hidden", "exh_open"]);
    expect([...(await r.openExhibitionIds(["exh_open", "exh_hidden"]))].sort()).toEqual(["exh_hidden", "exh_open"]);
    expect(await r.listExhibitionPublishStates()).toBeNull();
    await expect(r.setExhibitionPublished("exh_hidden", true, "ted@example.com")).rejects.toMatchObject({ name: "PublishGateNotReadyError" });
    expect(db.updates).toEqual([]);
  });
});

describe("0101 적용 뒤: 안 올린 행사는 방문객 읽기에서 빠진다", () => {
  beforeEach(() => {
    db.migrated = true;
  });

  it("기본 목록과 상세는 올린 것만, includeUnpublished는 다", async () => {
    const r = await repo();
    expect((await r.listExhibitions()).data.map((e) => e.slug)).toEqual(["open"]);
    expect((await r.listExhibitions({ includeUnpublished: true })).data.map((e) => e.slug)).toEqual(["open", "hidden"]);
    expect(await r.getExhibition("hidden")).toBeNull();
    expect((await r.getExhibition("hidden", { includeUnpublished: true }))?.exhibition.publishedAt).toBeNull();
  });

  it("열림과 노출 id에서 빠지고, 관리자 상태는 누가까지 준다", async () => {
    const r = await repo();
    expect([...(await r.publishedExhibitionIds(["exh_open", "exh_hidden"]))]).toEqual(["exh_open"]);
    expect([...(await r.openExhibitionIds(["exh_open", "exh_hidden"]))]).toEqual(["exh_open"]);
    expect(await r.listExhibitionPublishStates()).toEqual([
      { id: "exh_open", publishedAt: "2026-12-09T00:00:00+00:00", publishedBy: "migration-0101" },
      { id: "exh_hidden", publishedAt: null, publishedBy: null },
    ]);
  });

  it("올리면 published_at과 published_by를 쓰고, 같은 쪽이면 쓰지 않는다", async () => {
    const r = await repo();
    const up = await r.setExhibitionPublished("exh_hidden", true, "ted@example.com");
    expect(up?.before.publishedAt).toBeNull();
    expect(up?.after).toMatchObject({ publishedBy: "ted@example.com", publishedAt: expect.any(String) });
    expect(db.updates).toHaveLength(1);
    await r.setExhibitionPublished("exh_hidden", true, "ted@example.com");
    expect(db.updates).toHaveLength(1);
    const down = await r.setExhibitionPublished("exh_hidden", false, "ted@example.com");
    expect(down?.after.publishedAt).toBeNull();
  });
});

describe("없는 칸 오류 알아보기", () => {
  it("42703과 스키마 캐시 오류는 칸 없음, 그 밖은 아니다", () => {
    expect(isMissingPublishColumn(MISSING)).toBe(true);
    expect(isMissingPublishColumn({ code: "PGRST204", message: "Could not find the 'published_at' column" })).toBe(true);
    expect(isMissingPublishColumn({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(isMissingPublishColumn(null)).toBe(false);
  });
});

describe("0101 SQL", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/0101_exhibition_publish_gate.sql"), "utf8");
  const body = sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .replace(/\s+/g, " ");

  it("칸이 없을 때만 더하고 채운다(다시 돌려도 내린 행사를 되살리지 않는다)", () => {
    expect(body).toMatch(/if not exists \( select 1 from information_schema\.columns .* column_name = 'published_at' \) then alter table exhibition add column published_at timestamptz;/);
    expect(body).toContain("alter table exhibition add column if not exists published_by text");
    expect(body.trim().startsWith("begin;")).toBe(true);
    expect(body.trim().endsWith("commit;")).toBe(true);
    expect(body).not.toMatch(/drop table|drop column|delete from|default now\(\)/);
  });

  it("채우기 기준은 openExhibitionIds와 같다: 편의시설 아님, 좌표 0,0 아님, 또는 이미 끝남(한국 날짜)", () => {
    expect(body).toContain("coalesce(b.kind, 'exhibitor') <> 'facility'");
    expect(body).toContain("not (b.x = 0 and b.y = 0)");
    expect(body).toContain("e.end_date < (now() at time zone 'Asia/Seoul')::date");
  });
});
