import { describe, expect, it, vi } from "vitest";
import { readChannel, readChannels, slackChannelUrl } from "./slack-feed";

const ok = (body: unknown) => new Response(JSON.stringify({ ok: true, ...(body as object) }));

describe("소통 채널 읽기", () => {
  it("토큰이 없으면 읽지 않고 이유만", async () => {
    const fetchImpl = vi.fn();
    const r = await readChannel("penguin", {}, fetchImpl as unknown as typeof fetch);
    expect(r).toMatchObject({ state: "no-token" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("history를 읽어 새 글이 위로, 스레드 답은 빼고, 답 수를 단다", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("conversations.list")) return ok({ channels: [{ id: "C0123456", name: "연락" }] });
      return ok({
        messages: [
          { ts: "3.0", text: "새 글", bot_id: "B", username: "우편펭귄", reply_count: 2 },
          { ts: "2.5", text: "스레드 답", thread_ts: "1.0" },
          { ts: "1.0", text: "옛 글", user: "U1" },
        ],
      });
    });
    const r = await readChannel("penguin", { SLACK_PENGUIN_BOT_TOKEN: "xoxb-t" }, fetchImpl as unknown as typeof fetch);
    expect(r).toMatchObject({ state: "ok", channelId: "C0123456" });
    if (r.state !== "ok") throw new Error();
    expect(r.posts.map((p) => [p.text, p.author, p.replies])).toEqual([
      ["새 글", "우편펭귄", 2],
      ["옛 글", "사람", 0],
    ]);
    expect(String(fetchImpl.mock.calls[1][0])).toContain("conversations.history");
  });

  it("범위가 없으면 no-scope, 오류 문장에 토큰이 없다", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "missing_scope" })));
    const r = await readChannel("owl", { SLACK_OWL_BOT_TOKEN: "xoxb-secret", SLACK_OWL_CHANNEL: "C9" }, fetchImpl as unknown as typeof fetch);
    expect(r).toMatchObject({ state: "no-scope" });
    expect(JSON.stringify(r)).not.toContain("xoxb");
  });

  it("다섯 채널을 다 돌려주고, 슬랙 열기 주소", async () => {
    expect((await readChannels({})).map((f) => f.state)).toEqual(["no-token", "no-token", "no-token", "no-token", "no-token"]);
    expect(slackChannelUrl("C1")).toBe("https://slack.com/app_redirect?channel=C1");
  });
});
