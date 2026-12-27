import { describe, expect, it } from "vitest";
import { MENTION_RULES, asideUserIdOf, mentionsFor, resolveOwner, slackIdOf } from "./mentions";

const ENV = { SLACK_APPROVER_USER_IDS: "U0TED0001,U0MUNMU01", SLACK_CHAMSAE_PARTNER_USER_IDS: "U0MUNMU01" };

describe("멘션 규칙", () => {
  it("담당 이름(Ted, 문무)과 슬랙 id를 알아본다", () => {
    expect(resolveOwner("Ted")).toBe("ted");
    expect(resolveOwner("@문무")).toBe("munmu");
    expect(resolveOwner("<@U0OTHER01>")).toBe("id:U0OTHER01");
    expect(resolveOwner("")).toBeNull();
    expect(resolveOwner("누군가")).toBeNull();
  });

  it("할 일 줄은 담당만, 담당이 없으면 부르지 않는다", () => {
    expect(mentionsFor("tokki.task-line", { env: ENV, owner: "문무" })).toEqual({ text: "<@U0MUNMU01>", userIds: ["U0MUNMU01"], missing: [] });
    expect(mentionsFor("tokki.task-line", { env: ENV, owner: null }).text).toBe("");
  });

  it("에스컬과 수집 중단은 두 사람", () => {
    expect(mentionsFor("tokki.escalation", { env: ENV, owner: "Ted" }).userIds).toEqual(["U0TED0001", "U0MUNMU01"]);
    expect(mentionsFor("owl.collection-down", { env: ENV }).text).toBe("<@U0TED0001> <@U0MUNMU01>");
  });

  it("담당이 없으면 두 사람으로 넘기는 자리가 있다", () => {
    expect(mentionsFor("penguin.stale-reply", { env: ENV }).userIds).toEqual(["U0TED0001", "U0MUNMU01"]);
    expect(mentionsFor("penguin.stale-reply", { env: ENV, owner: "Ted" }).userIds).toEqual(["U0TED0001"]);
  });

  it("Aside 감시는 두 사람, 연락 대기 숫자와 실패와 브리핑은 부르지 않는다", () => {
    expect(mentionsFor("beaver.aside-watch", { env: ENV }).userIds).toEqual(["U0TED0001", "U0MUNMU01"]);
    for (const e of ["beaver.contact-count", "common.failure", "common.briefing"] as const) expect(mentionsFor(e, { env: ENV, owner: "Ted" }).text).toBe("");
  });

  it("슬랙 id가 env에 없으면 부르지 않고 missing에 남긴다", () => {
    expect(mentionsFor("owl.collection-down", { env: { SLACK_APPROVER_USER_IDS: "U0TED0001" } })).toEqual({
      text: "<@U0TED0001>",
      userIds: ["U0TED0001"],
      missing: ["문무"],
    });
    expect(mentionsFor("tokki.task-line", { env: ENV, owner: "누군가" }).missing).toEqual(["누군가"]);
  });

  it("슬랙 id는 승인자와 참새 동업자 env에서 꺼낸다", () => {
    expect(slackIdOf("ted", { SLACK_APPROVER_USER_IDS: "U0MUNMU01, U0TED0001", SLACK_CHAMSAE_PARTNER_USER_IDS: "U0MUNMU01" })).toBe("U0TED0001");
    expect(slackIdOf("munmu", ENV)).toBe("U0MUNMU01");
    expect(slackIdOf("munmu", {})).toBeNull();
    expect(asideUserIdOf(ENV)).toBe("U0TED0001");
    expect(asideUserIdOf({ ...ENV, SLACK_ASIDE_USER_ID: "U0ASIDE01" })).toBe("U0ASIDE01");
  });

  it("규칙마다 설명이 있다(어디서 왔는지 한 곳에서 본다)", () => {
    for (const r of Object.values(MENTION_RULES)) expect(r.note.length).toBeGreaterThan(0);
  });
});
