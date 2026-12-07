// 승인 저장소(Supabase): 겹친 승인(unique 위반)은 기존 줄을 돌려주고, 승인 기록은 1천 줄씩 끝까지 읽는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

const row = (i: number, episode = "e1") => ({
  id: `ap_${String(i).padStart(5, "0")}`,
  episode_id: episode,
  approved_by: "ted@roam.kr",
  approved_at: new Date(Date.parse("2026-12-07T00:00:00Z") - i * 60_000).toISOString(),
  planned_at: "2026-12-08T10:00:00Z",
  slide_count: 3,
  caption_sha256: "0".repeat(64),
  preview_prepared_at: "2026-12-07T01:00:00Z",
});

const h = vi.hoisted(() => ({
  insertError: null as { code?: string; message: string } | null,
  rows: [] as Record<string, unknown>[],
  ranges: [] as [number, number][],
  inserts: 0,
}));

function builder() {
  let mode: "select" | "insert" = "select";
  let range: [number, number] = [0, 999];
  let single = false;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "in", "eq", "order", "limit"]) b[m] = () => b;
  b.insert = () => {
    mode = "insert";
    h.inserts++;
    return b;
  };
  b.single = () => {
    single = true;
    return b;
  };
  b.range = (f: number, t: number) => {
    h.ranges.push([f, t]);
    range = [f, t];
    return b;
  };
  b.then = (ok: (v: unknown) => unknown) => {
    if (mode === "insert") return Promise.resolve(h.insertError ? { data: null, error: h.insertError } : { data: h.rows[0], error: null }).then(ok);
    const page = h.rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000));
    return Promise.resolve({ data: single ? page[0] : page, error: null }).then(ok);
  };
  return b;
}

vi.mock("@/lib/env", () => ({ hasSupabase: true }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({ from: builder }) }));

import { getCardNewsApprovalStore } from "./approval-store";

const input = {
  episodeId: "e1",
  approvedBy: "ted@roam.kr",
  plannedAt: "2026-12-08T10:00:00Z",
  slideCount: 3,
  captionSha256: "0".repeat(64),
  previewPreparedAt: "2026-12-07T01:00:00Z",
};

beforeEach(() => {
  h.insertError = null;
  h.rows = [];
  h.ranges = [];
  h.inserts = 0;
});

describe("카드뉴스 승인 저장소(Supabase)", () => {
  it("새 승인은 created", async () => {
    h.rows = [row(0)];
    expect(await getCardNewsApprovalStore().addApproval(input)).toMatchObject({ created: true, approval: { id: "ap_00000" } });
  });

  it("같은 승인이 이미 있으면(unique 위반) 기존 줄을 돌려준다", async () => {
    h.insertError = { code: "23505", message: "duplicate key value violates unique constraint" };
    h.rows = [row(7)];
    expect(await getCardNewsApprovalStore().addApproval(input)).toMatchObject({ created: false, approval: { id: "ap_00007" } });
  });

  it("다른 쓰기 실패는 던진다", async () => {
    h.insertError = { code: "23503", message: "foreign key" };
    await expect(getCardNewsApprovalStore().addApproval(input)).rejects.toThrow("승인 기록 남기기 실패");
  });

  it("승인 기록은 1천 줄에서 잘리지 않고 끝까지 읽는다", async () => {
    h.rows = [...Array.from({ length: 1500 }, (_, i) => row(i, "e1")), row(1500, "e2")];
    const latest = await getCardNewsApprovalStore().latestApprovals(["e1", "e2"]);
    expect(latest.map((a) => [a.episodeId, a.id]).sort()).toEqual([
      ["e1", "ap_00000"],
      ["e2", "ap_01500"],
    ]);
    expect(h.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });
});
