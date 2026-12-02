import { describe, expect, it } from "vitest";
import { screenEnvelope, type SlackEnvelope } from "./events";

const env = (e: SlackEnvelope["event"], extra: Partial<SlackEnvelope> = {}): SlackEnvelope => ({
  type: "event_callback",
  event_id: "Ev1",
  authorizations: [{ user_id: "UBOT", is_bot: true }],
  event: e,
  ...extra,
});

const msg = { type: "message", user: "UTED", text: "목록", ts: "100.1", channel: "C0YEONRAK1" };

describe("이벤트 거르기", () => {
  it("사람이 새로 쓴 글만 통과한다", () => {
    expect(screenEnvelope(env(msg), {})).toEqual({
      ok: true,
      eventId: "Ev1",
      message: { user: "UTED", text: "목록", ts: "100.1", threadTs: null, channel: "C0YEONRAK1" },
    });
  });

  it("스레드 답장은 threadTs가 붙고, 부모 글 자신은 채널 글로 본다", () => {
    expect(screenEnvelope(env({ ...msg, thread_ts: "90.0" }), {})).toMatchObject({ ok: true, message: { threadTs: "90.0" } });
    expect(screenEnvelope(env({ ...msg, thread_ts: "100.1" }), {})).toMatchObject({ ok: true, message: { threadTs: null } });
  });

  it("봇 글, 펭귄 자신, 고친 글은 무시한다(무한 루프 막기)", () => {
    expect(screenEnvelope(env({ ...msg, bot_id: "B1" }), {})).toEqual({ ok: false, reason: "bot" });
    expect(screenEnvelope(env({ ...msg, user: "UBOT" }), {})).toEqual({ ok: false, reason: "self" });
    expect(screenEnvelope(env({ ...msg, subtype: "message_changed" }), {})).toEqual({ ok: false, reason: "subtype" });
    expect(screenEnvelope(env({ ...msg, subtype: "bot_message" }), {})).toEqual({ ok: false, reason: "subtype" });
  });

  it("message가 아니거나 비었거나 event_id가 없으면 건너뛴다", () => {
    expect(screenEnvelope(env({ ...msg, type: "app_mention" }), {})).toEqual({ ok: false, reason: "not-message" });
    expect(screenEnvelope(env({ ...msg, text: "  " }), {})).toEqual({ ok: false, reason: "empty" });
    expect(screenEnvelope({ ...env(msg), event_id: undefined }, {})).toEqual({ ok: false, reason: "no-event-id" });
    expect(screenEnvelope({ type: "url_verification" }, {})).toEqual({ ok: false, reason: "not-event" });
  });

  it("SLACK_PENGUIN_CHANNEL이 채널 id면 그 채널만, 이름이면 거르지 않는다", () => {
    expect(screenEnvelope(env(msg), { SLACK_PENGUIN_CHANNEL: "C0OTHER111" })).toEqual({ ok: false, reason: "other-channel" });
    expect(screenEnvelope(env(msg), { SLACK_PENGUIN_CHANNEL: "C0YEONRAK1" }).ok).toBe(true);
    expect(screenEnvelope(env(msg), { SLACK_PENGUIN_CHANNEL: "#연락" }).ok).toBe(true);
  });
});
