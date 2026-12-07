// worker/heartbeat.ts: 저장소 준비가 실패해도 봇은 기록 없이 그대로 돈다.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/repositories", () => ({
  getRepository: async () => {
    throw new Error("SUPABASE 키 없음");
  },
}));

import { runWithHeartbeat, workerHeartbeat } from "../../../worker/heartbeat";

describe("worker/heartbeat 준비 실패", () => {
  it("한 번 도는 잡은 main을 그대로 돌리고 결과를 돌려준다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const main = vi.fn(async () => 7);
    expect(await runWithHeartbeat("owl", main)).toBe(7);
    expect(main).toHaveBeenCalledOnce();
  });

  it("계속 도는 워커는 아무것도 안 하는 기록기를 받는다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const beat = await workerHeartbeat("worker");
    await expect(beat.alive()).resolves.toBeUndefined();
    await expect(beat.jobDone({ ok: true, startedAt: "2026-12-07T00:00:00Z" })).resolves.toBeUndefined();
  });
});
