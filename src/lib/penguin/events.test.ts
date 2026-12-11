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

  it("펭귄 자신이 쓴 [헤더] 글도 맨 먼저 버린다(Aside env를 펭귄 id로 잘못 넣어도)", () => {
    const own = { ...msg, user: "UBOT", bot_id: "BPENGUIN", text: "[헤더] 헤더에게 넘겼어요." };
    expect(screenEnvelope(env(own), { SLACK_ASIDE_USER_ID: "UBOT" })).toEqual({ ok: false, reason: "self" });
    expect(screenEnvelope(env({ ...own, user: "UASIDE", bot_id: "BASIDE" }), { SLACK_ASIDE_USER_ID: "UASIDE" })).toMatchObject({
      ok: true,
      message: { user: "UASIDE", viaBot: true },
    });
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

  describe("Aside 봇 글(2026-12-07, Aside는 봇으로 쓴다)", () => {
    const ASIDE_ENV = { SLACK_ASIDE_USER_ID: "UASIDE", SLACK_ASIDE_BOT_ID: "BASIDE" };
    const asideMsg = { type: "message", user: "UASIDE", bot_id: "BASIDE", text: "[새 연락]\n종류: 메일", ts: "200.1", channel: "C0YEONRAK1" };

    it("봇의 사용자 id가 SLACK_ASIDE_USER_ID와 같으면 받는다", () => {
      expect(screenEnvelope(env({ ...asideMsg, bot_id: "BOTHER" }), { SLACK_ASIDE_USER_ID: "UASIDE" })).toMatchObject({
        ok: true,
        message: { user: "UASIDE", text: "[새 연락]\n종류: 메일" },
      });
    });

    it("bot_id가 SLACK_ASIDE_BOT_ID와 같으면 받고, 사용자 id를 Aside로 맞춘다", () => {
      expect(screenEnvelope(env({ ...asideMsg, user: "UOTHERBOT" }), ASIDE_ENV)).toMatchObject({ ok: true, message: { user: "UASIDE" } });
    });

    it("user 없는 옛 방식 bot_message도 bot_id로 받고 Aside 사용자 id를 붙인다", () => {
      const legacy = { type: "message", subtype: "bot_message", bot_id: "BASIDE", text: "보냄", ts: "200.2", thread_ts: "150.0", channel: "C0YEONRAK1" };
      expect(screenEnvelope(env(legacy), ASIDE_ENV)).toEqual({
        ok: true,
        eventId: "Ev1",
        message: { user: "UASIDE", viaBot: true, text: "보냄", ts: "200.2", threadTs: "150.0", channel: "C0YEONRAK1" },
      });
    });

    it("다른 봇, 펭귄 자신, Aside의 고친 글과 지운 글은 여전히 버린다", () => {
      expect(screenEnvelope(env({ ...asideMsg, user: "UOTHERBOT", bot_id: "BOTHER" }), ASIDE_ENV)).toEqual({ ok: false, reason: "bot" });
      expect(screenEnvelope(env({ ...asideMsg, user: undefined, subtype: "bot_message", bot_id: "BOTHER" }), ASIDE_ENV)).toEqual({ ok: false, reason: "subtype" });
      expect(screenEnvelope(env({ ...asideMsg, user: "UBOT", bot_id: "BPENGUIN" }), ASIDE_ENV)).toEqual({ ok: false, reason: "self" });
      // Aside env를 펭귄 id로 잘못 넣어도 자기 글은 읽지 않는다.
      expect(screenEnvelope(env({ ...asideMsg, user: "UBOT" }), { SLACK_ASIDE_USER_ID: "UBOT" })).toEqual({ ok: false, reason: "self" });
      expect(screenEnvelope(env({ ...asideMsg, subtype: "message_changed" }), ASIDE_ENV)).toEqual({ ok: false, reason: "subtype" });
      expect(screenEnvelope(env({ ...asideMsg, subtype: "message_deleted" }), ASIDE_ENV)).toEqual({ ok: false, reason: "subtype" });
    });

    it("SLACK_ASIDE_USER_ID가 없으면 bot_id가 맞아도 봇 글은 받지 않는다", () => {
      expect(screenEnvelope(env(asideMsg), { SLACK_ASIDE_BOT_ID: "BASIDE" })).toEqual({ ok: false, reason: "bot" });
      expect(screenEnvelope(env(asideMsg), {})).toEqual({ ok: false, reason: "bot" });
    });
  });
});
