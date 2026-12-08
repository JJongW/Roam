// Supabase 연결의 목록 읽기(폴더 따라 내려가기, 끊어 읽기, 버킷 없음)와 표 끊어 읽기의 개수 대조. 가짜 클라이언트만 쓴다.
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseCleanupData, supabaseCleanupStorage } from "./storage-cleanup-server";

type Entry = { name: string; id: string | null; created_at: string | null; metadata: { size: number } | null };
const file = (name: string, size = 10): Entry => ({ name, id: `id-${name}`, created_at: "2026-11-01T00:00:00Z", metadata: { size } });
const folder = (name: string): Entry => ({ name, id: null, created_at: null, metadata: null });

/** 버킷 하나의 가짜 Storage. tree는 폴더 경로 → 그 안 항목. cap은 서버가 한 번에 주는 최대 개수. */
function fakeStorage(opts: { tree?: Record<string, Entry[]>; bucket?: "ok" | "missing" | "error"; cap?: number }) {
  const list = vi.fn(async (prefix: string, o: { limit: number; offset: number }) => {
    const all = opts.tree?.[prefix] ?? [];
    const n = Math.min(o.limit, opts.cap ?? Infinity);
    return { data: all.slice(o.offset, o.offset + n), error: null };
  });
  const remove = vi.fn(async (paths: string[]) => ({ data: paths.map((name) => ({ name })), error: null }));
  const getBucket = vi.fn(async () =>
    opts.bucket === "missing"
      ? { data: null, error: { message: "Bucket not found" } }
      : opts.bucket === "error"
        ? { data: null, error: { message: "fetch failed" } }
        : { data: { id: "b", public: false }, error: null },
  );
  const db = { storage: { getBucket, from: () => ({ list, remove }) } } as unknown as SupabaseClient;
  return { db, list, remove };
}

describe("supabaseCleanupStorage.list", () => {
  it("폴더를 따라 내려가 파일만 모은다", async () => {
    const { db } = fakeStorage({
      tree: {
        "": [folder("episode"), file("loose.jpg", 5)],
        episode: [folder("a-1")],
        "episode/a-1": [folder("2026-12-01")],
        "episode/a-1/2026-12-01": [file("01.jpg", 7), file("02.jpg", 8)],
      },
    });
    const out = await supabaseCleanupStorage(db).list("ig-publish");
    expect(out!.map((o) => [o.path, o.size])).toEqual([
      ["episode/a-1/2026-12-01/01.jpg", 7],
      ["episode/a-1/2026-12-01/02.jpg", 8],
      ["loose.jpg", 5],
    ]);
    expect(out!.every((o) => o.bucket === "ig-publish" && o.createdAt === "2026-11-01T00:00:00Z")).toBe(true);
  });

  it("1000개 넘는 폴더를 끝까지 넘겨 읽는다", async () => {
    const many = Array.from({ length: 2345 }, (_, i) => file(`${String(i).padStart(4, "0")}.jpg`));
    const { db, list } = fakeStorage({ tree: { "": many } });
    const out = await supabaseCleanupStorage(db).list("card-preview");
    expect(out).toHaveLength(2345);
    expect(list.mock.calls.map((c) => c[1].offset)).toEqual([0, 1000, 2000, 2345]);
  });

  it("서버가 한 번에 1000개보다 적게 줘도 빠뜨리지 않는다", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => file(`${String(i).padStart(4, "0")}.jpg`));
    const { db } = fakeStorage({ tree: { "": many }, cap: 100 });
    expect(await supabaseCleanupStorage(db).list("ig-publish")).toHaveLength(1200);
  });

  it("버킷이 없으면 null(빈 목록과 다르다)", async () => {
    const { db, list } = fakeStorage({ bucket: "missing" });
    expect(await supabaseCleanupStorage(db).list("card-preview")).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it("버킷 확인이 다른 이유로 실패하면 던진다(없음으로 보지 않는다)", async () => {
    const { db } = fakeStorage({ bucket: "error" });
    await expect(supabaseCleanupStorage(db).list("ig-publish")).rejects.toThrow("fetch failed");
  });
});

/** 가짜 표. cap은 서버 max_rows, count는 돌려줄 전체 개수(기본은 실제 줄 수). */
function fakeTable(rows: Record<string, unknown>[], opts: { cap?: number; count?: number | null; error?: { message: string; code?: string } } = {}) {
  const range = vi.fn(async (from: number, to: number) => {
    if (opts.error) return { data: null, error: opts.error, count: null };
    const end = Math.min(to + 1, from + (opts.cap ?? Infinity));
    return { data: rows.slice(from, end), error: null, count: opts.count === undefined ? rows.length : opts.count };
  });
  const select = vi.fn(() => ({ order: () => ({ range }) }));
  const db = { from: () => ({ select }) } as unknown as SupabaseClient;
  return { db, select, range };
}
const epRow = (i: number) => ({ id: `e${i}`, no: i + 1, status: "posted", posted_at: null, exhibition: { slug: "fair" } });

describe("supabaseCleanupData", () => {
  it("편 목록을 전체 개수와 맞춰 끝까지 읽는다(max_rows가 1000보다 작아도)", async () => {
    const { db, select } = fakeTable(Array.from({ length: 1500 }, (_, i) => epRow(i)), { cap: 400 });
    const eps = await supabaseCleanupData(db).episodes();
    expect(eps).toHaveLength(1500);
    expect(select.mock.calls[0]).toEqual([expect.any(String), { count: "exact" }]);
  });

  it("읽은 줄 수가 전체 개수와 다르면 멈춘다", async () => {
    const { db } = fakeTable([epRow(0), epRow(1)], { count: 3 });
    await expect(supabaseCleanupData(db).episodes()).rejects.toThrow("3줄 중 2줄만");
  });

  it("전체 개수를 받지 못하면 멈춘다", async () => {
    const { db } = fakeTable([epRow(0)], { count: null });
    await expect(supabaseCleanupData(db).episodes()).rejects.toThrow("전체 개수를 받지 못해");
  });

  it("미리보기도 같은 방식으로 대조한다", async () => {
    const rows = Array.from({ length: 1100 }, (_, i) => ({ episode_id: `e${i}`, slide_urls: [`a-${i}/t/01.jpg`] }));
    expect(await supabaseCleanupData(fakeTable(rows, { cap: 500 }).db).previewPaths()).toHaveLength(1100);
    await expect(supabaseCleanupData(fakeTable(rows.slice(0, 2), { count: 5 }).db).previewPaths()).rejects.toThrow("5줄 중 2줄만");
  });

  it("미리보기 표가 없으면 빈 목록, 편 표가 없으면 MissingTableError", async () => {
    const missing = { message: "Could not find the table in the schema cache", code: "PGRST205" };
    expect(await supabaseCleanupData(fakeTable([], { error: missing }).db).previewPaths()).toEqual([]);
    await expect(supabaseCleanupData(fakeTable([], { error: missing }).db).episodes()).rejects.toMatchObject({ name: "MissingTableError" });
  });
});
