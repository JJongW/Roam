import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { botIdentity, createSlackClient, iconFileExists, SlackApiError } from "./client";
import { SLACK_BOT_NAMES, botIconUrl } from "./bots";
import { matchSlackApp, signingSecrets, appIdMatches } from "./bots";
import { ackedMessage, kstStamp } from "./ack";

type Call = { url: URL; init: RequestInit };
function fakeFetch(responses: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const f = (async (u: string, init: RequestInit) => {
    const url = new URL(u);
    calls.push({ url, init });
    const method = url.pathname.replace("/api/", "");
    const next = responses[method]?.shift() ?? { ok: false, error: "no_fake" };
    return new Response(JSON.stringify(next), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("슬랙 클라이언트", () => {
  it("봇 이름으로 토큰을 고르고 채널 이름을 id로 바꿔 스레드에 보낸다", async () => {
    const { f, calls } = fakeFetch({
      "conversations.list": [
        { ok: true, channels: [{ id: "C1", name: "일정" }], response_metadata: { next_cursor: "p2" } },
        { ok: true, channels: [{ id: "C2", name: "어드민" }], response_metadata: { next_cursor: "" } },
      ],
      "chat.postMessage": [{ ok: true, channel: "C2", ts: "111.222" }],
    });
    const slack = createSlackClient({ bot: "beaver", env: { SLACK_BEAVER_BOT_TOKEN: "xoxb-b", SLACK_TOKKI_BOT_TOKEN: "xoxb-t" }, fetch: f });
    expect(await slack.postMessage({ text: "어드민 할 일 1건", threadTs: "100.1" })).toEqual({ channel: "C2", ts: "111.222" });
    expect(calls.map((c) => c.url.pathname)).toEqual(["/api/conversations.list", "/api/conversations.list", "/api/chat.postMessage"]);
    expect(calls[1].url.searchParams.get("cursor")).toBe("p2");
    expect((calls[2].init.headers as Record<string, string>).authorization).toBe("Bearer xoxb-b");
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({ channel: "C2", text: "어드민 할 일 1건", thread_ts: "100.1" });
  });

  it("SLACK_<BOT>_CHANNEL이 id면 찾지 않고 그대로, 이름이면 그 이름으로 찾는다", async () => {
    const byId = fakeFetch({ "chat.postMessage": [{ ok: true, channel: "C9ABCDEF", ts: "1" }] });
    await createSlackClient({ bot: "owl", env: { SLACK_OWL_BOT_TOKEN: "x", SLACK_OWL_CHANNEL: "C9ABCDEF" }, fetch: byId.f }).postMessage({ text: "t" });
    expect(byId.calls.map((c) => c.url.pathname)).toEqual(["/api/chat.postMessage"]);

    const byName = fakeFetch({
      "conversations.list": [{ ok: true, channels: [{ id: "C3", name: "지표-시험" }] }],
      "chat.postMessage": [{ ok: true, channel: "C3", ts: "1" }],
    });
    await createSlackClient({ bot: "owl", env: { SLACK_OWL_BOT_TOKEN: "x", SLACK_OWL_CHANNEL: "#지표-시험" }, fetch: byName.f }).postMessage({ text: "t" });
    expect(JSON.parse(String(byName.calls[1].init.body)).channel).toBe("C3");
  });

  it("슬랙이 ok:false를 주면 오류 코드를 담아 던진다", async () => {
    const { f } = fakeFetch({ "chat.postMessage": [{ ok: false, error: "not_in_channel" }] });
    const slack = createSlackClient({ bot: "beaver", env: { SLACK_BEAVER_BOT_TOKEN: "x", SLACK_BEAVER_CHANNEL: "C0AAAAAAA" }, fetch: f });
    await expect(slack.postMessage({ text: "t" })).rejects.toMatchObject({ code: "not_in_channel" });
    await expect(slack.postMessage({ text: "t" })).rejects.toBeInstanceOf(SlackApiError);
  });

  it("없는 채널이면 채널 이름을 담아 던진다", async () => {
    const { f } = fakeFetch({ "conversations.list": [{ ok: true, channels: [{ id: "C1", name: "일정" }] }] });
    const slack = createSlackClient({ bot: "chamsae", env: { SLACK_CHAMSAE_BOT_TOKEN: "x" }, fetch: f });
    await expect(slack.findChannelId()).rejects.toMatchObject({ code: "channel_not_found:#소식" });
  });

  it("스레드 답장을 쪽마다 이어 읽는다", async () => {
    const { f, calls } = fakeFetch({
      "conversations.replies": [
        { ok: true, messages: [{ ts: "1", text: "부모" }], response_metadata: { next_cursor: "n" } },
        { ok: true, messages: [{ ts: "2", text: "답", reactions: [{ name: "white_check_mark", users: ["U1"], count: 1 }] }] },
      ],
    });
    const slack = createSlackClient({ bot: "chamsae", env: { SLACK_CHAMSAE_BOT_TOKEN: "x" }, fetch: f });
    const msgs = await slack.replies("C0BBBBBBB", "1");
    expect(msgs.map((m) => m.ts)).toEqual(["1", "2"]);
    expect(calls[0].url.searchParams.get("channel")).toBe("C0BBBBBBB");
    expect(calls[1].url.searchParams.get("cursor")).toBe("n");
  });

  it("채널 최근 글은 latest 앞의 것만, 오래된 것 먼저", async () => {
    const { f, calls } = fakeFetch({
      "conversations.history": [{ ok: true, messages: [{ ts: "3", text: "새" }, { ts: "2", text: "옛" }] }],
    });
    const slack = createSlackClient({ bot: "penguin", env: { SLACK_PENGUIN_BOT_TOKEN: "x" }, fetch: f });
    const msgs = await slack.history("C0BBBBBBB", { latest: "4", limit: 8 });
    expect(msgs.map((m) => m.ts)).toEqual(["2", "3"]);
    expect(calls[0].url.searchParams.get("latest")).toBe("4");
    expect(calls[0].url.searchParams.get("inclusive")).toBe("false");
    expect(calls[0].url.searchParams.get("limit")).toBe("8");
  });

  it("토큰이 없으면 만들 때 멈추고, dry-run은 토큰 없이 부르지 않고 찍기만 한다", async () => {
    expect(() => createSlackClient({ bot: "penguin", env: {} })).toThrow("SLACK_PENGUIN_BOT_TOKEN");
    const lines: string[] = [];
    const { f, calls } = fakeFetch({});
    const slack = createSlackClient({ bot: "penguin", env: {}, fetch: f, dryRun: true, log: (s) => lines.push(s) });
    expect(await slack.postMessage({ text: "연락 1건" })).toEqual({ channel: "#연락", ts: "dry-run" });
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("우편펭귄 → #연락");
    expect(lines.join("\n")).toContain("연락 1건");
  });
});

describe("한글 이름과 아이콘", () => {
  it("보내기와 고치기에 한글 이름과 아이콘 주소를 붙인다", async () => {
    const { f, calls } = fakeFetch({
      "chat.postMessage": [{ ok: true, channel: "C0AAAAAAA", ts: "1.2" }],
      "chat.update": [{ ok: true }],
    });
    const slack = createSlackClient({ bot: "tokki", env: { SLACK_TOKKI_BOT_TOKEN: "x" }, fetch: f, hasIcon: () => true });
    await slack.postMessage({ text: "t", channel: "C0AAAAAAA" });
    await slack.updateMessage({ channel: "C0AAAAAAA", ts: "1.2", text: "u" });
    for (const c of calls) {
      expect(JSON.parse(String(c.init.body))).toMatchObject({ username: "달력토끼", icon_url: "https://roam.ai.kr/slack-bots/tokki.png" });
    }
  });

  it("아이콘 파일이 없으면 icon_url을 빼고 이름만 붙인다", async () => {
    const { f, calls } = fakeFetch({ "chat.postMessage": [{ ok: true, channel: "C0AAAAAAA", ts: "1" }] });
    const slack = createSlackClient({ bot: "owl", env: { SLACK_OWL_BOT_TOKEN: "x" }, fetch: f, hasIcon: () => false });
    await slack.postMessage({ text: "t", channel: "C0AAAAAAA" });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.username).toBe("지표부엉이");
    expect(body).not.toHaveProperty("icon_url");
  });

  it("봇 다섯 모두 한글 이름, 주소는 봇 코드 이름", () => {
    expect(SLACK_BOT_NAMES.map((b) => botIdentity(b, () => true))).toEqual([
      { username: "달력토끼", icon_url: botIconUrl("tokki") },
      { username: "우편펭귄", icon_url: "https://roam.ai.kr/slack-bots/penguin.png" },
      { username: "소식참새", icon_url: "https://roam.ai.kr/slack-bots/chamsae.png" },
      { username: "점검비버", icon_url: "https://roam.ai.kr/slack-bots/beaver.png" },
      { username: "지표부엉이", icon_url: "https://roam.ai.kr/slack-bots/owl.png" },
    ]);
  });

  it("기본 판단은 레포 루트의 public/slack-bots/{bot}.png가 있는지 본다", () => {
    const root = mkdtempSync(path.join(tmpdir(), "slack-icons-"));
    mkdirSync(path.join(root, "public/slack-bots"), { recursive: true });
    writeFileSync(path.join(root, "public/slack-bots/beaver.png"), "");
    expect(iconFileExists("beaver", root)).toBe(true);
    expect(iconFileExists("owl", root)).toBe(false);
  });
});

describe("서명 비밀값으로 앱 가르기", () => {
  const sign = (secret: string, ts: number, body: string) => "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");
  const env = { SLACK_SIGNING_SECRET: "old", SLACK_BEAVER_SIGNING_SECRET: "bv", SLACK_TOKKI_SIGNING_SECRET: "tk", SLACK_OWL_SIGNING_SECRET: "ignored" };

  it("버튼이 있는 봇과 옛 앱의 비밀값만 쓴다", () => {
    expect(signingSecrets(env).map((s) => s.app)).toEqual(["legacy", "tokki", "beaver"]);
    expect(signingSecrets({})).toEqual([]);
  });

  it("맞은 비밀값이 어느 앱인지 알려 준다", () => {
    const now = 1_800_000_000;
    for (const [secret, app] of [["old", "legacy"], ["bv", "beaver"], ["tk", "tokki"]] as const) {
      expect(matchSlackApp({ env, timestamp: String(now), signature: sign(secret, now, "b"), rawBody: "b", nowSec: now })).toEqual({ ok: true, app });
    }
    expect(matchSlackApp({ env, timestamp: String(now), signature: sign("x", now, "b"), rawBody: "b", nowSec: now })).toEqual({ ok: false, reason: "bad-signature" });
    expect(matchSlackApp({ env, timestamp: String(now - 600), signature: sign("bv", now - 600, "b"), rawBody: "b", nowSec: now })).toEqual({ ok: false, reason: "stale" });
    expect(matchSlackApp({ env: {}, timestamp: String(now), signature: "v0=x", rawBody: "b", nowSec: now })).toEqual({ ok: false, reason: "no-secret" });
  });

  it("앱 id는 넣었을 때만 본다", () => {
    expect(appIdMatches("beaver", "A1", {})).toBe(true);
    expect(appIdMatches("beaver", "A1", { SLACK_BEAVER_APP_ID: "A1" })).toBe(true);
    expect(appIdMatches("beaver", "A2", { SLACK_BEAVER_APP_ID: "A1" })).toBe(false);
    expect(appIdMatches("legacy", "A2", { SLACK_BEAVER_APP_ID: "A1" })).toBe(true);
  });
});

describe("확인했어요", () => {
  it("KST로 시각을 적는다", () => {
    expect(kstStamp(Date.parse("2026-12-02T05:07:00Z"))).toBe("12월 2일 14:07");
  });
  it("블록이 없는 메시지도 글을 살려 확인 줄을 붙인다", () => {
    const r = ackedMessage({ text: "새 오류 1건" }, "U1", Date.parse("2026-12-02T05:07:00Z"));
    expect(r.blocks).toEqual([
      { type: "section", text: { type: "mrkdwn", text: "새 오류 1건" } },
      { type: "context", elements: [{ type: "mrkdwn", text: "확인함(<@U1>, 12월 2일 14:07)" }] },
    ]);
  });
});
