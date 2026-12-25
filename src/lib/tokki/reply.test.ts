import { describe, expect, it } from "vitest";
import { parseReply, planReply } from "./reply";

const today = "2026-12-02";

describe("스레드 답장 문법", () => {
  it("마감 바꾸기, 빼기, 더하기", () => {
    expect(parseReply("2 12/10", today)).toEqual({ ok: true, commands: [{ kind: "due", no: 2, dueOn: "2026-12-10" }] });
    expect(parseReply("3 빼기", today)).toEqual({ ok: true, commands: [{ kind: "remove", no: 3 }] });
    expect(parseReply("+ 굿즈 사진 받기 12/12", today)).toEqual({
      ok: true,
      commands: [{ kind: "add", title: "굿즈 사진 받기", dueOn: "2026-12-12", assignee: null }],
    });
  });

  it("띄어쓰기, 번, 전각 숫자, 서식 기호를 너그럽게 받는다", () => {
    expect(parseReply("2번 12 / 10", today)).toMatchObject({ ok: true, commands: [{ kind: "due", no: 2 }] });
    expect(parseReply("3빼기", today)).toMatchObject({ ok: true, commands: [{ kind: "remove", no: 3 }] });
    expect(parseReply("`２ １２/１０`", today)).toMatchObject({ ok: true, commands: [{ kind: "due", no: 2, dueOn: "2026-12-10" }] });
    expect(parseReply("+굿즈 12/12", today)).toMatchObject({ ok: true, commands: [{ kind: "add", title: "굿즈" }] });
  });

  it("여러 줄은 줄마다 읽는다", () => {
    const r = parseReply("2 12/10\n\n3 빼기\n+ 현수막 주문 1/3", today);
    expect(r).toEqual({
      ok: true,
      commands: [
        { kind: "due", no: 2, dueOn: "2026-12-10" },
        { kind: "remove", no: 3 },
        { kind: "add", title: "현수막 주문", dueOn: "2027-01-03", assignee: null },
      ],
    });
  });

  it("담당 바꾸기와 담당 붙여 더하기(12-22). 모르는 이름은 받지 않는다", () => {
    expect(parseReply("2 @문무", today)).toEqual({ ok: true, commands: [{ kind: "assign", no: 2, assignee: "문무" }] });
    expect(parseReply("2번 @ted", today)).toEqual({ ok: true, commands: [{ kind: "assign", no: 2, assignee: "Ted" }] });
    expect(parseReply("3 <@U0ABCDEF1>", today)).toEqual({ ok: true, commands: [{ kind: "assign", no: 3, assignee: "U0ABCDEF1" }] });
    expect(parseReply("+ 현수막 발주 12/12 @문무", today)).toEqual({
      ok: true,
      commands: [{ kind: "add", title: "현수막 발주", dueOn: "2026-12-12", assignee: "문무" }],
    });
    expect(parseReply("2 @누구", today)).toEqual({ ok: false, line: "2 @누구" });
    expect(parseReply("+ 현수막 발주 12/12 @누구", today)).toMatchObject({ ok: false });
  });

  it("한 줄이라도 못 알아들으면 전체를 반영하지 않는다", () => {
    expect(parseReply("2 12/10\n좋아요", today)).toEqual({ ok: false, line: "좋아요" });
    expect(parseReply("2 2/30", today)).toEqual({ ok: false, line: "2 2/30" });
    expect(parseReply("+ 12/12", today)).toMatchObject({ ok: false });
    expect(parseReply("2 내일", today)).toMatchObject({ ok: false });
    expect(parseReply("   ", today)).toEqual({ ok: false, line: "" });
  });
});

describe("답장 → 할 일", () => {
  const tasks = [
    { id: "a", slackNo: 1, title: "참가 브랜드 인입" },
    { id: "b", slackNo: 2, title: "브랜드 연락 시작" },
    { id: "c", slackNo: 4, title: "카드뉴스 기획" },
  ];

  it("번호로 찾고, 새 할 일은 가장 큰 번호 다음", () => {
    const r = planReply(
      [
        { kind: "due", no: 2, dueOn: "2026-12-10" },
        { kind: "remove", no: 1 },
        { kind: "add", title: "굿즈 사진 받기", dueOn: "2026-12-12", assignee: null },
      ],
      tasks,
    );
    expect(r).toEqual({
      ok: true,
      ops: [
        { kind: "update", taskId: "b", dueOn: "2026-12-10" },
        { kind: "delete", taskId: "a" },
        { kind: "create", title: "굿즈 사진 받기", dueOn: "2026-12-12", slackNo: 5, assignee: null },
      ],
      summary: ["2번 마감 12/10", "1번 뺌", "5번 굿즈 사진 받기 더함(12/12까지)"],
    });
  });

  it("없는 번호(지운 번호 포함)가 있으면 아무것도 하지 않는다", () => {
    expect(planReply([{ kind: "remove", no: 3 }], tasks)).toMatchObject({ ok: false, message: expect.stringContaining("3번은 이 목록에 없어요") });
    expect(
      planReply(
        [
          { kind: "remove", no: 1 },
          { kind: "due", no: 1, dueOn: "2026-12-10" },
        ],
        tasks,
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("담당 답장 → 할 일", () => {
  it("번호로 담당을 바꾸고 요약에 남긴다", () => {
    const r = planReply(
      [
        { kind: "assign", no: 1, assignee: "Ted" },
        { kind: "add", title: "현수막 발주", dueOn: "2026-12-12", assignee: "문무" },
      ],
      [{ id: "a", slackNo: 1, title: "참가 브랜드 인입" }],
    );
    expect(r).toEqual({
      ok: true,
      ops: [
        { kind: "assign", taskId: "a", assignee: "Ted" },
        { kind: "create", title: "현수막 발주", dueOn: "2026-12-12", slackNo: 2, assignee: "문무" },
      ],
      summary: ["1번 담당 Ted", "2번 현수막 발주 더함(12/12까지, 담당 문무)"],
    });
  });
});
