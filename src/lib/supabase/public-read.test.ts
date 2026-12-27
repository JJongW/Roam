// 공개 화면 캐시 범위(publicRead, 2026-12-25): 범위 안의 저장소 읽기는 요청(쿠키, Authorization 헤더)을 읽지 않는다.
// 읽으면 캐시에 든 화면이 요청마다 렌더로 바뀌거나 ISR 렌더가 깨진다. 그리고 openExhibitionIds 한 번 묻기와 거절 시 예전 방식.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ anon: 0, server: 0, bearerRead: 0, service: 0, tables: [] as string[], embedError: false }));

function builder(table: string) {
  const ops: { m: string; a: unknown[] }[] = [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "not", "or", "limit", "order", "maybeSingle"])
    b[m] = (...a: unknown[]) => {
      ops.push({ m, a });
      return b;
    };
  b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
    calls.tables.push(table);
    const sel = String(ops.find((o) => o.m === "select")?.a[0] ?? "");
    let res: unknown;
    if (table === "exhibition" && sel.includes("booth(")) {
      res = calls.embedError
        ? { data: null, error: { message: "Could not embed" } }
        : {
            data: [
              { id: "exh_a", booth: [{ id: "b1" }] },
              { id: "exh_b", booth: [] },
            ],
            error: null,
          };
    } else if (table === "booth") {
      const id = ops.find((o) => o.m === "eq")?.a[1];
      res = { data: id === "exh_a" ? [{ id: "b1" }] : [], error: null };
    } else if (table === "exhibition" && ops.some((o) => o.m === "not")) {
      res = { data: [{ id: "exh_a" }, { id: "exh_b" }], error: null };
    } else {
      res = { data: [], error: null };
    }
    return Promise.resolve(res).then(ok, bad);
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({
  createAnonClient: () => {
    calls.anon++;
    return { from: builder };
  },
  createServiceClient: () => {
    calls.service++;
    return { from: builder };
  },
  createServerClient: async () => {
    calls.server++;
    return { from: builder };
  },
  createBearerClient: () => ({ from: builder }),
  getRequestBearerToken: async () => {
    calls.bearerRead++;
    return null;
  },
}));

async function repo() {
  vi.resetModules();
  const [{ SupabaseRepository }, { publicRead }] = await Promise.all([import("./repository"), import("./public-read")]);
  return { r: new SupabaseRepository(), publicRead };
}

beforeEach(() => {
  delete process.env.ROAM_WORKER;
  Object.assign(calls, { anon: 0, server: 0, bearerRead: 0, service: 0, tables: [], embedError: false });
});

describe("publicRead 범위", () => {
  it("범위 안에서는 요청을 읽지 않고 anon 클라이언트로 읽는다", async () => {
    const { r, publicRead } = await repo();
    await publicRead(() => r.listExhibitions());
    expect(calls.anon).toBe(1);
    expect(calls.bearerRead).toBe(0);
    expect(calls.server).toBe(0);
  });

  it("범위 밖에서는 예전처럼 요청의 Bearer와 쿠키 클라이언트를 본다", async () => {
    const { r } = await repo();
    await r.listExhibitions();
    expect(calls.bearerRead).toBe(1);
    expect(calls.server).toBe(1);
    expect(calls.anon).toBe(0);
  });
});

describe("openExhibitionIds", () => {
  it("행사 목록을 한 번에 묻고 놓인 부스가 있는 행사만 연다", async () => {
    const { r, publicRead } = await repo();
    const open = await publicRead(() => r.openExhibitionIds(["exh_a", "exh_b", "exh_a"]));
    expect([...open]).toEqual(["exh_a"]);
    expect(calls.tables.filter((t) => t === "booth")).toHaveLength(0);
  });

  it("임베드가 거절되면 예전처럼 행사마다 묻는다(같은 답)", async () => {
    calls.embedError = true;
    const { r, publicRead } = await repo();
    const open = await publicRead(() => r.openExhibitionIds(["exh_a", "exh_b"]));
    expect([...open]).toEqual(["exh_a"]);
    expect(calls.tables.filter((t) => t === "booth")).toHaveLength(2);
  });

  it("빈 목록이면 묻지 않는다", async () => {
    const { r } = await repo();
    expect((await r.openExhibitionIds([])).size).toBe(0);
    expect(calls.tables).toHaveLength(0);
  });
});
