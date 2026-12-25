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

  describe("Aside 글(2026-12-22, Ted 계정 + [Aside] 머리말)", () => {
    const ASIDE_ENV = { SLACK_ASIDE_USER_ID: "UTED" };

    it("Ted 계정 글이 [Aside]로 시작하면 Aside 글이고 머리말을 뗀다", () => {
      expect(screenEnvelope(env({ ...msg, text: "[Aside] [새 연락]\n종류: 메일" }), ASIDE_ENV)).toEqual({
        ok: true,
        eventId: "Ev1",
        message: { user: "UTED", aside: true, text: "[새 연락]\n종류: 메일", ts: "100.1", threadTs: null, channel: "C0YEONRAK1" },
      });
      expect(screenEnvelope(env({ ...msg, text: "[Aside]\n보냄", thread_ts: "90.0" }), ASIDE_ENV)).toMatchObject({
        ok: true,
        message: { aside: true, text: "보냄", threadTs: "90.0" },
      });
      expect(screenEnvelope(env({ ...msg, text: "[aside] 못 보냄: 로그인 풀림" }), ASIDE_ENV)).toMatchObject({ ok: true, message: { aside: true, text: "못 보냄: 로그인 풀림" } });
    });

    it("머리말 없는 Ted 글은 사람 말이다", () => {
      const r = screenEnvelope(env(msg), ASIDE_ENV);
      expect(r).toMatchObject({ ok: true, message: { user: "UTED", text: "목록" } });
      expect(r.ok && r.message.aside).toBeFalsy();
      // 글 중간의 [Aside]는 머리말이 아니다.
      expect(screenEnvelope(env({ ...msg, text: "어제 [Aside] 글 봤어요" }), ASIDE_ENV)).toMatchObject({ ok: true, message: { text: "어제 [Aside] 글 봤어요" } });
    });

    it("다른 사람이 [Aside]를 붙여도 Aside 글이 아니다", () => {
      const r = screenEnvelope(env({ ...msg, user: "UOTHER", text: "[Aside] 보냄" }), ASIDE_ENV);
      expect(r).toMatchObject({ ok: true, message: { user: "UOTHER", text: "[Aside] 보냄" } });
      expect(r.ok && r.message.aside).toBeFalsy();
    });

    it("SLACK_ASIDE_USER_ID가 없으면 [Aside] 글도 사람 말로 둔다", () => {
      const r = screenEnvelope(env({ ...msg, text: "[Aside] 보냄" }), {});
      expect(r.ok && r.message.aside).toBeFalsy();
    });

    it("머리말만 있고 본문이 없으면 건너뛴다", () => {
      expect(screenEnvelope(env({ ...msg, text: "[Aside]  " }), ASIDE_ENV)).toEqual({ ok: false, reason: "empty" });
    });

    it("봇 글은 Aside 계정 id를 달고 와도 버린다(Aside 봇 가정 걷어 냄)", () => {
      expect(screenEnvelope(env({ ...msg, bot_id: "BASIDE", text: "[Aside] 보냄" }), ASIDE_ENV)).toEqual({ ok: false, reason: "bot" });
      expect(screenEnvelope(env({ type: "message", subtype: "bot_message", bot_id: "BASIDE", text: "보냄", ts: "200.2", channel: "C0YEONRAK1" }), ASIDE_ENV)).toEqual({
        ok: false,
        reason: "subtype",
      });
      // Aside env를 펭귄 id로 잘못 넣어도 자기 글은 읽지 않는다.
      expect(screenEnvelope(env({ ...msg, user: "UBOT", text: "[Aside] 보냄" }), { SLACK_ASIDE_USER_ID: "UBOT" })).toEqual({ ok: false, reason: "self" });
    });
  });
});
