import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pending = vi.hoisted(() => ({ fns: [] as (() => Promise<void>)[] }));
const run = vi.hoisted(() => ({ calls: [] as { eventId: string; text: string }[] }));

vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => Promise<void>) => pending.fns.push(fn) };
});
vi.mock("@/lib/penguin/server", () => ({ penguinDeps: async () => ({}) }));
vi.mock("@/lib/penguin/handle", () => ({
  runPenguinEvent: async (eventId: string, msg: { text: string }) => {
    run.calls.push({ eventId, text: msg.text });
    return "list";
  },
}));

import { POST } from "./route";

const PENGUIN = "penguin-secret";
const BEAVER = "beaver-secret";

function signed(body: unknown, opts: { secret?: string; headers?: Record<string, string>; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", opts.secret ?? PENGUIN).update(`v0:${ts}:${raw}`).digest("hex");
  return new Request("http://localhost/api/slack/events", {
    method: "POST",
    body: raw,
    headers: { "x-slack-request-timestamp": ts, "x-slack-signature": sig, "content-type": "application/json", ...opts.headers },
  });
}

const message = (extra: Record<string, unknown> = {}) => ({
  type: "event_callback",
  event_id: "Ev1",
  authorizations: [{ user_id: "UBOT", is_bot: true }],
  event: { type: "message", user: "UTED", text: "목록", ts: "1.0", channel: "C0YEONRAK1", ...extra },
});

beforeEach(() => {
  vi.stubEnv("SLACK_PENGUIN_SIGNING_SECRET", PENGUIN);
  vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
  vi.stubEnv("SLACK_SIGNING_SECRET", "");
  vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", "");
  vi.stubEnv("SLACK_PENGUIN_APP_ID", "");
  vi.stubEnv("SLACK_PENGUIN_CHANNEL", "");
  pending.fns = [];
  run.calls = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/slack/events", () => {
  it("서명이 틀리거나 오래되면 401, 비밀값이 하나도 없으면 404", async () => {
    expect((await POST(signed(message(), { secret: "wrong" }))).status).toBe(401);
    expect((await POST(signed(message(), { ts: Math.floor(Date.now() / 1000) - 600 }))).status).toBe(401);
    vi.stubEnv("SLACK_PENGUIN_SIGNING_SECRET", "");
    vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", "");
    expect((await POST(signed(message()))).status).toBe(404);
  });

  it("다른 봇 앱의 서명이면 받지 않는다", async () => {
    expect((await POST(signed(message(), { secret: BEAVER }))).status).toBe(403);
    expect(pending.fns).toHaveLength(0);
  });

  it("앱 id를 넣었으면 api_app_id도 맞아야 한다", async () => {
    vi.stubEnv("SLACK_PENGUIN_APP_ID", "A_PENGUIN");
    expect((await POST(signed({ ...message(), api_app_id: "A_OTHER" }))).status).toBe(401);
    expect((await POST(signed({ ...message(), api_app_id: "A_PENGUIN" }))).status).toBe(200);
  });

  it("url_verification에 challenge를 돌려준다", async () => {
    const res = await POST(signed({ type: "url_verification", challenge: "abc123" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: "abc123" });
  });

  it("사람 글은 200을 먼저 주고 after에서 처리한다", async () => {
    const res = await POST(signed(message()));
    expect(res.status).toBe(200);
    expect(run.calls).toEqual([]);
    expect(pending.fns).toHaveLength(1);
    await pending.fns[0]();
    expect(run.calls).toEqual([{ eventId: "Ev1", text: "목록" }]);
  });

  it("봇 글, 펭귄 자신의 글, 고친 글은 처리하지 않는다", async () => {
    for (const extra of [{ bot_id: "B1" }, { user: "UBOT" }, { subtype: "message_changed" }]) {
      expect((await POST(signed(message(extra)))).status).toBe(200);
    }
    expect(pending.fns).toHaveLength(0);
  });

  it("재전송(X-Slack-Retry-Num)은 처리하지 않는다", async () => {
    const res = await POST(signed(message(), { headers: { "x-slack-retry-num": "1", "x-slack-retry-reason": "http_timeout" } }));
    expect(res.status).toBe(200);
    expect(pending.fns).toHaveLength(0);
  });
});
