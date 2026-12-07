import { describe, expect, it, vi } from "vitest";
import type { BotHeartbeat } from "@/lib/types";
import { BOTS, buildBotCards, keyState, recentFailures } from "./bots";
import { ALIVE_EVERY_MS, alivePinger, withHeartbeat } from "./heartbeat";
import { adminApproverSlackId, loadApprovals } from "./approvals";

const NOW = Date.parse("2026-12-07T10:00:00Z");
const hb = (bot: string, minAgo: number, ok = true, kind: BotHeartbeat["kind"] = "run", extra: Partial<BotHeartbeat> = {}): BotHeartbeat => ({
  id: `${bot}-${minAgo}-${kind}`,
  bot,
  kind,
  ok,
  summary: null,
  error: ok ? null : "슬랙 500",
  host: "mac",
  startedAt: null,
  finishedAt: new Date(NOW - minAgo * 60_000).toISOString(),
  ...extra,
});

describe("bot cards", () => {
  it("열쇠 상태: 기록 없음, 실패, 늦음, 정상", () => {
    expect(keyState([], 30, NOW)).toBe("none");
    expect(keyState([hb("beaver", 5, false)], 30, NOW)).toBe("failed");
    expect(keyState([hb("beaver", 45)], 30, NOW)).toBe("late");
    expect(keyState([hb("beaver", 5)], 30, NOW)).toBe("ok");
  });

  it("카드는 봇 목록 순서대로, 열쇠 가운데 가장 나쁜 상태. 살아 있음 표시는 최근 실행 줄에서 뺀다", () => {
    const rows = [hb("tokki-poll", 3), hb("penguin", 2, true, "alive"), hb("penguin", 4, true, "run", { summary: "penguin_draft drafted" }), hb("tokki", 20 * 60)].sort(
      (a, b) => b.finishedAt.localeCompare(a.finishedAt),
    );
    const cards = buildBotCards(rows, NOW);
    expect(cards.map((c) => c.id)).toEqual(BOTS.map((b) => b.id));
    const tokki = cards.find((c) => c.id === "tokki")!;
    expect(tokki.state).toBe("late"); // 알림이 20시간 전(15시간 넘음)
    const penguin = cards.find((c) => c.id === "penguin")!;
    expect(penguin.state).toBe("ok");
    expect(penguin.recent.map((r) => r.summary)).toEqual(["penguin_draft drafted"]);
    expect(penguin.keyViews[0].last?.kind).toBe("alive");
    expect(cards.find((c) => c.id === "owl")!.state).toBe("none");
  });

  it("최근 실패는 봇 이름을 붙여 최근 것부터", () => {
    const f = recentFailures([hb("cron:ig-token-refresh", 1, false), hb("owl", 2), hb("tokki-poll", 3, false)]);
    expect(f.map((x) => x.botName)).toEqual(["Vercel Cron 인스타 토큰 갱신", "달력토끼 스레드 읽기"]);
  });

  it("봇 문구에 가운뎃점과 전시가 없다", () => {
    expect(JSON.stringify(BOTS)).not.toMatch(/·|전시/);
  });
});

describe("heartbeat", () => {
  it("성공과 실패를 한 줄씩 남기고 실패는 다시 던진다", async () => {
    const recordBotHeartbeat = vi.fn(async () => {});
    expect(await withHeartbeat({ recordBotHeartbeat }, "owl", "mac", async () => 3)).toBe(3);
    await expect(withHeartbeat({ recordBotHeartbeat }, "owl", "mac", async () => Promise.reject(new Error("첫 줄\n둘째 줄")))).rejects.toThrow("첫 줄");
    expect(recordBotHeartbeat.mock.calls.map((c) => [(c as unknown[])[0]].map((r) => ({ ok: (r as BotHeartbeat).ok, error: (r as BotHeartbeat).error }))[0])).toEqual([
      { ok: true, error: null },
      { ok: false, error: "첫 줄" },
    ]);
  });

  it("기록이 실패해도 봇은 멈추지 않는다", async () => {
    const recordBotHeartbeat = vi.fn(async () => Promise.reject(new Error("표 없음")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await withHeartbeat({ recordBotHeartbeat }, "owl", "mac", async () => "ok")).toBe("ok");
  });

  it("살아 있음은 10분에 한 번만, 루프 오류는 따로", async () => {
    let t = 0;
    const recordBotHeartbeat = vi.fn(async () => {});
    const ping = alivePinger({ recordBotHeartbeat }, "worker", "mac", () => t);
    t = ALIVE_EVERY_MS;
    await ping();
    t += 5_000;
    await ping();
    await ping(new Error("네트워크"));
    t += ALIVE_EVERY_MS;
    await ping();
    expect(recordBotHeartbeat).toHaveBeenCalledTimes(3);
  });
});

describe("approvals", () => {
  const env = { SLACK_APPROVER_USER_IDS: "UTED,UPART", ADMIN_SLACK_USER_IDS: "ted@roam.kr:UTED, other@roam.kr:UOTHER" };
  it("관리자 메일이 승인자 슬랙 id와 이어져 있어야 승인할 수 있다", () => {
    expect(adminApproverSlackId("Ted@roam.kr", env)).toBe("UTED");
    expect(adminApproverSlackId("other@roam.kr", env)).toBeNull(); // 이어져 있지만 승인자가 아님
    expect(adminApproverSlackId("nobody@roam.kr", env)).toBeNull();
    expect(adminApproverSlackId(null, env)).toBeNull();
    expect(adminApproverSlackId("ted@roam.kr", { SLACK_APPROVER_USER_IDS: "UTED" })).toBeNull();
  });

  it("아티클 초안과 펭귄 초안을 최근 것부터, 못 읽은 쪽은 이유를 남긴다", async () => {
    const r = await loadApprovals(
      { listArticles: async () => [{ id: "a1", title: "이자가", excerpt: "백자", createdAt: "2026-12-07T01:00:00Z" }] as never },
      { listDraftsByStatus: async () => Promise.reject(new Error("x")) },
    );
    expect(r.items.map((i) => [i.kind, i.verb])).toEqual([["article", "게시"]]);
    expect(r.errors).toEqual(["우편펭귄 초안을 읽지 못했어요"]);
  });
});
