import { describe, expect, it } from "vitest";
import { approverSetup, botTokens, buildPeople, maskEmail, maskSlackId, permissionsOf } from "./settings";

const env = {
  SLACK_APPROVER_USER_IDS: "UTED001",
  ADMIN_SLACK_USER_IDS: "ted@roam.kr:UTED001,mate@roam.kr:UMATE01,outside@roam.kr:UOUT001",
  SLACK_TOKKI_BOT_TOKEN: "xoxb-secret-token",
};

describe("설정 관리자와 권한", () => {
  it("메일과 슬랙 id는 가린 값만", () => {
    expect(maskEmail("ted@gmail.com")).toBe("t•••@g•••.com");
    expect(maskEmail("not-mail")).toBe("n•••");
    expect(maskSlackId("UTED001")).toBe("U•••");
  });

  it("관리자 목록과 슬랙 연결표의 사람, 관리자와 승인자 여부", () => {
    const people = buildPeople(["Ted@roam.kr", "mate@roam.kr"], env);
    expect(people.map((p) => [p.email, p.admin, p.approver, p.slack])).toEqual([
      ["ted@roam.kr", true, true, "U•••"],
      ["mate@roam.kr", true, false, "U•••"],
      ["outside@roam.kr", false, false, "U•••"],
    ]);
    expect(people.map((p) => p.key)).toEqual(["1", "2", "3"]);
    expect(JSON.stringify(people)).not.toContain("UTED001");
  });

  it("권한: 승인은 관리자이면서 승인자일 때만, 권한 바꾸기는 아무도", () => {
    const ted = permissionsOf({ admin: true, approver: true });
    const mate = permissionsOf({ admin: true, approver: false });
    const out = permissionsOf({ admin: false, approver: true });
    expect(ted.map((r) => r.allow)).toEqual(["yes", "yes", "yes", "yes", "nobody"]);
    expect(mate.map((r) => r.allow)).toEqual(["yes", "yes", "no", "yes", "nobody"]);
    expect(out.map((r) => r.allow)).toEqual(["no", "no", "no", "no", "nobody"]);
  });

  it("토큰은 있다 없다만, 값은 내지 않는다", () => {
    const t = botTokens(env);
    expect(t.find((x) => x.bot === "tokki")?.set).toBe(true);
    expect(t.find((x) => x.bot === "owl")?.set).toBe(false);
    expect(JSON.stringify(t)).not.toContain("xoxb");
    expect(approverSetup(env)).toEqual({ approvers: 1, links: 3 });
    expect(approverSetup({})).toEqual({ approvers: 0, links: 0 });
  });
});
