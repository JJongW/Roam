import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ run: vi.fn(), beat: vi.fn() }));
vi.mock("@/lib/env", () => ({ hasSupabase: true }));
vi.mock("@/lib/repositories", () => ({ getRepository: async () => ({}) }));
vi.mock("@/lib/ops/cron-beat", () => ({ cronBeat: h.beat }));
vi.mock("@/lib/voc/cleanup", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/voc/cleanup")>();
  return { ...mod, runVocCleanup: h.run };
});

import { GET } from "./route";

const authed = () => new Request("http://x", { headers: { authorization: "Bearer s3cret" } });

describe("/api/cron/voc-cleanup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    h.run.mockReset();
    h.beat.mockReset();
  });

  it("Bearer가 틀리거나 CRON_SECRET이 비면 401이고 지우지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await GET(new Request("http://x", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(authed())).status).toBe(401);
    expect(h.run).not.toHaveBeenCalled();
  });

  it("맞으면 지우고 자동화 기록에 한 줄을 남긴다", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.spyOn(console, "log").mockImplementation(() => {});
    h.run.mockResolvedValue({ cutoff: "2026-09-10T00:00:00.000Z", comments: { matched: 3, deleted: 3 }, mail: null, removed: { matched: 2, deleted: 2 } });
    const res = await GET(authed());
    expect(res.status).toBe(200);
    expect(h.run).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ apply: true }));
    expect(h.beat).toHaveBeenCalledWith("voc-cleanup", expect.any(String), { ok: true, summary: "VOC로 안 간 댓글 3개 중 3개 지움, 메일 표가 없어요(0098 적용 전), VOC에서 뺀 줄 2개 중 2개 지움(2026-09-10 전 것)" });
  });

  it("실패하면 500과 실패 기록", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.run.mockRejectedValue(new Error("db down"));
    expect((await GET(authed())).status).toBe(500);
    expect(h.beat).toHaveBeenCalledWith("voc-cleanup", expect.any(String), expect.objectContaining({ ok: false }));
  });
});
