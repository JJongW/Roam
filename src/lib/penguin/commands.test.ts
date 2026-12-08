import { describe, expect, it } from "vitest";
import { PENGUIN_HELP, parseCommand } from "./commands";

describe("우편펭귄 명령 읽기", () => {
  it("목록", () => {
    for (const t of ["목록", "답 안 한 것", "답안한거", "답 안 한 연락", "목록.", "<@U0PENGUIN> 목록"]) expect(parseCommand(t)).toEqual({ kind: "list" });
  });

  it("번호 초안", () => {
    expect(parseCommand("2 초안")).toEqual({ kind: "draft", no: 2 });
    expect(parseCommand("2번 초안")).toEqual({ kind: "draft", no: 2 });
    expect(parseCommand("12 답장 써 줘")).toEqual({ kind: "draft", no: 12 });
    expect(parseCommand("２ 답장")).toEqual({ kind: "draft", no: 2 });
    expect(parseCommand("초안")).toEqual({ kind: "draft", no: null });
  });

  it("상태 바꾸기와 끝", () => {
    expect(parseCommand("3 허락")).toEqual({ kind: "status", no: 3, status: "granted", word: "허락" });
    expect(parseCommand("3 일부 허락")).toEqual({ kind: "status", no: 3, status: "partial", word: "일부 허락" });
    expect(parseCommand("3 일부허락")).toMatchObject({ status: "partial", word: "일부 허락" });
    expect(parseCommand("3 거절")).toMatchObject({ status: "declined" });
    expect(parseCommand("3 늦은 답")).toEqual({ kind: "status", no: 3, status: "late", word: "늦은 답" });
    expect(parseCommand("3번 늦은답")).toMatchObject({ status: "late", word: "늦은 답" });
    expect(parseCommand("4 끝")).toEqual({ kind: "done", no: 4 });
  });

  it("보내, 버리기, 도움말", () => {
    expect(parseCommand("보내")).toEqual({ kind: "send" });
    expect(parseCommand("보내 주세요")).toEqual({ kind: "send" });
    expect(parseCommand("버리기")).toEqual({ kind: "discard" });
    expect(parseCommand("도움말")).toEqual({ kind: "help" });
  });

  it("문장은 명령이 아니다(고칠 지시나 도움말로 넘어간다)", () => {
    for (const t of ["더 짧게", "사진 요청 빼 줘", "2 보류", "2번 브랜드한테 보내", "목록 보여주고 2번 초안", "보내지 마"]) expect(parseCommand(t)).toBeNull();
  });

  it("도움말 한 줄에 가운뎃점과 '전시'가 없다", () => {
    expect(PENGUIN_HELP).not.toMatch(/[·]|전시/);
    expect(PENGUIN_HELP.includes("\n")).toBe(false);
  });
});
