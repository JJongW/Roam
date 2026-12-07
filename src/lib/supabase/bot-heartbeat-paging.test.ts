// listBotHeartbeats: PostgREST가 한 번에 1천 줄만 주므로 range로 끝까지 넘겨 읽는다(헤더 반복 3, 2026-12-07).
import { beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-07T12:00:00Z");
/** 7일 동안 4분마다 실행 줄 하나(2,520줄), 최근 것 먼저. */
const ROWS = Array.from({ length: 2520 }, (_, i) => ({
  id: `hb_${String(i).padStart(5, "0")}`,
  bot: "worker",
  kind: "run",
  ok: true,
  summary: null,
  error: null,
  host: "mac",
  started_at: null,
  finished_at: new Date(NOW - i * 4 * 60_000).toISOString(),
}));
const ranges: [number, number][] = [];

function builder() {
  let from = 0;
  let to = Infinity;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "gte", "eq", "order"]) b[m] = () => b;
  b.limit = (n: number) => {
    to = n - 1;
    return b;
  };
  b.range = (f: number, t: number) => {
    ranges.push([f, t]);
    from = f;
    to = t;
    return b;
  };
  // 진짜 PostgREST처럼 한 번에 1천 줄까지만 준다.
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: ROWS.slice(from, Math.min(to + 1, from + 1000)), error: null }).then(ok);
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({ from: builder }), createClient: async () => ({}) }));

beforeEach(() => {
  ranges.length = 0;
});

// repository.ts를 처음 읽는 데 테스트를 같이 돌리면 5초를 넘기기도 해서 넉넉히 둔다.
describe("SupabaseRepository.listBotHeartbeats 쪽 넘기기", { timeout: 30_000 }, () => {
  it("7일 치 실행 줄이 1천 줄을 넘어도 다 들어온다", async () => {
    const { SupabaseRepository } = await import("./repository");
    const rows = await new SupabaseRepository().listBotHeartbeats({ since: new Date(NOW - 7 * DAY).toISOString(), kind: "run", limit: 5000 });
    expect(rows).toHaveLength(2520);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2520);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("limit은 읽을 최대 줄 수로 지킨다", async () => {
    const { SupabaseRepository } = await import("./repository");
    const rows = await new SupabaseRepository().listBotHeartbeats({ since: new Date(NOW - 7 * DAY).toISOString(), limit: 1500 });
    expect(rows).toHaveLength(1500);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1499],
    ]);
  });
});
