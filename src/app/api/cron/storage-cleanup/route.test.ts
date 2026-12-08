import { afterEach, describe, expect, it, vi } from "vitest";
import { MissingTableError } from "@/lib/repositories/errors";

const h = vi.hoisted(() => ({ run: vi.fn(), beat: vi.fn() }));
vi.mock("@/lib/env", () => ({ hasSupabase: true }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({}) }));
vi.mock("@/lib/ops/cron-beat", () => ({ cronBeat: h.beat }));
vi.mock("@/lib/card-news/storage-cleanup-server", () => ({ supabaseCleanupStorage: () => ({}), supabaseCleanupData: () => ({}) }));
vi.mock("@/lib/card-news/storage-cleanup", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/card-news/storage-cleanup")>();
  return { ...mod, runStorageCleanup: h.run };
});

import { GET } from "./route";
import { CRON_DELETE_LIMIT } from "@/lib/card-news/storage-cleanup";

const authed = () => new Request("http://x", { headers: { authorization: "Bearer s3cret" } });
const report = {
  apply: true,
  missingBuckets: [],
  scanned: 3,
  candidates: [{}, {}],
  candidateBytes: 2048,
  keptLinked: 1,
  keptUnlinked: 0,
  removed: 2,
  removedBytes: 2048,
  deferred: 0,
};

describe("/api/cron/storage-cleanup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    h.run.mockReset();
    h.beat.mockReset();
  });

  it("Bearer가 틀리면 401이고 지우지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await GET(new Request("http://x", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    expect(h.run).not.toHaveBeenCalled();
  });

  it("CRON_SECRET이 비어 있으면 지우는 잡이라 돌지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(authed())).status).toBe(401);
    expect(h.run).not.toHaveBeenCalled();
  });

  it("맞으면 상한을 걸고 지운 뒤 자동화 기록에 한 줄을 남긴다", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    h.run.mockResolvedValue(report);
    const res = await GET(authed());
    expect(res.status).toBe(200);
    expect(h.run.mock.calls[0][0]).toMatchObject({ apply: true, limit: CRON_DELETE_LIMIT });
    expect((await res.json()).data).toMatchObject({ removed: 2, removedBytes: 2048, kept: 1 });
    expect(h.beat).toHaveBeenCalledWith("storage-cleanup", expect.any(String), { ok: true, summary: expect.stringContaining("2개 지움") });
  });

  it("카드뉴스 편 표가 없으면 503", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    h.run.mockRejectedValue(new MissingTableError("card_news_episode"));
    const res = await GET(authed());
    expect(res.status).toBe(503);
    expect(h.beat.mock.calls[0][2]).toMatchObject({ ok: false });
  });

  it("다른 실패는 500", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    h.run.mockRejectedValue(new Error("목록 실패"));
    expect((await GET(authed())).status).toBe(500);
  });
});
