import { describe, expect, it } from "vitest";
import { parseCommand } from "./commands";
import {
  CHAT_MAX_NOS,
  chatUserPrompt,
  confirmQuestion,
  decodeConfirm,
  encodeConfirm,
  parseIntent,
  penguinSays,
  planIntent,
  type PenguinIntent,
} from "./intent";
import type { PenguinListItem } from "./store";

const item = (no: number, name: string): PenguinListItem => ({
  no,
  participantId: `pt_${no}`,
  exhibitionId: "exh_newyear",
  name,
  exhibitionName: "새해 준비상점",
});
const LIST3 = [item(1, "두유라이크"), item(2, "타임맵"), item(3, "키므 & 더로바")];
const plan = (intent: PenguinIntent, list: PenguinListItem[] | null = LIST3, extra: Partial<Parameters<typeof planIntent>[0]> = {}) =>
  planIntent({ intent, list, activeDraft: null, inboundThread: false, ...extra });

describe("의도 JSON 읽기", () => {
  it("코드 블록이나 앞뒤 말이 붙어도 JSON 하나를 꺼낸다", () => {
    expect(parseIntent('{"intent":"draft","nos":[2]}')).toEqual({ intent: "draft", nos: [2] });
    expect(parseIntent('```json\n{"intent":"status","nos":["2"],"status":"허락"}\n```')).toEqual({ intent: "status", nos: [2], status: "허락" });
    expect(parseIntent('알겠어요. {"intent":"list"}')).toEqual({ intent: "list" });
    expect(parseIntent('{"intent":"draft"}')).toEqual({ intent: "draft", nos: [] });
  });

  it("모양이 틀리면 null(모르는 의도, 빈 말, 틀린 상태, JSON 아님)", () => {
    expect(parseIntent('{"intent":"send_to_brand"}')).toBeNull();
    expect(parseIntent('{"intent":"chat","text":"  "}')).toBeNull();
    expect(parseIntent('{"intent":"status","nos":[1],"status":"보류"}')).toBeNull();
    expect(parseIntent("네 초안 쓸게요")).toBeNull();
    expect(parseIntent("{intent: list}")).toBeNull();
  });
});

describe("의도 → 할 일(번호를 지어내지 않는다)", () => {
  it("번호 없이 '그래 답장 초안 써봐'면 목록을 보기로 되묻는다", () => {
    expect(plan({ intent: "draft", nos: [] })).toEqual([
      { do: "reply", text: "어느 곳 답장을 쓸까요? 1 두유라이크, 2 타임맵, 3 키므 & 더로바" },
    ]);
  });

  it("목록이 한 곳뿐이면 그곳, Aside 새 연락 스레드면 번호 없이 그 연락", () => {
    expect(plan({ intent: "draft", nos: [] }, [item(1, "두유라이크")])).toEqual([{ do: "command", cmd: { kind: "draft", no: 1 } }]);
    expect(plan({ intent: "draft", nos: [] }, LIST3, { inboundThread: true })).toEqual([{ do: "command", cmd: { kind: "draft", no: null } }]);
  });

  it("'1이랑 2'는 각각 초안, 목록에 없는 번호는 알려 준다", () => {
    expect(plan({ intent: "draft", nos: [1, 2, 2, 9] })).toEqual([
      { do: "command", cmd: { kind: "draft", no: 1 } },
      { do: "command", cmd: { kind: "draft", no: 2 } },
      { do: "reply", text: "9번은 마지막 목록에 없어요. `목록`으로 다시 봐 주세요." },
    ]);
  });

  it(`한 번에 ${CHAT_MAX_NOS}곳까지만`, () => {
    const many = Array.from({ length: 7 }, (_, i) => item(i + 1, `브랜드${i + 1}`));
    const steps = plan({ intent: "draft", nos: [1, 2, 3, 4, 5, 6, 7] }, many);
    expect(steps.filter((s) => s.do === "command")).toHaveLength(CHAT_MAX_NOS);
    expect(steps.at(-1)).toEqual({ do: "reply", text: `한 번에 ${CHAT_MAX_NOS}곳까지만 해요. 나머지는 이어서 말해 주세요.` });
  });

  it("목록이 없으면 먼저 목록을 부탁한다", () => {
    expect(plan({ intent: "draft", nos: [2] }, null)).toEqual([{ do: "reply", text: "아직 올린 목록이 없어요. 먼저 `목록`이라고 써 주세요." }]);
    expect(plan({ intent: "status", nos: [2], status: "허락" }, [])).toEqual([
      { do: "reply", text: "아직 올린 목록이 없어요. 먼저 `목록`이라고 써 주세요." },
    ]);
  });

  it("상태 바꾸기는 바로 하지 않고 확인을 받는다(출전 id를 담는다)", () => {
    expect(plan({ intent: "status", nos: [2], status: "허락" })).toEqual([
      { do: "confirm", action: { k: "status", pid: "pt_2", no: 2, name: "타임맵", word: "허락" } },
    ]);
    expect(plan({ intent: "done", nos: [3] })).toEqual([{ do: "confirm", action: { k: "done", pid: "pt_3", no: 3, name: "키므 & 더로바" } }]);
    expect(plan({ intent: "status", nos: [], status: "거절" })).toEqual([
      { do: "reply", text: "몇 번을 거절로 기록할까요? 1 두유라이크, 2 타임맵, 3 키므 & 더로바" },
    ]);
  });

  it("보내기와 버리기도 확인을 받고, 초안이 없으면 없다고 한다", () => {
    expect(plan({ intent: "send" }, LIST3, { activeDraft: { id: "d1", brand: "타임맵" } })).toEqual([
      { do: "confirm", action: { k: "send", draftId: "d1", brand: "타임맵" } },
    ]);
    expect(plan({ intent: "discard" })).toEqual([{ do: "reply", text: "이 스레드에 버릴 초안이 없어요. 초안 스레드에서 말해 주세요." }]);
  });

  it("목록, 도움말은 명령으로, 되묻기와 대답은 그 말로", () => {
    expect(plan({ intent: "list" })).toEqual([{ do: "command", cmd: { kind: "list" } }]);
    expect(plan({ intent: "help" })).toEqual([{ do: "command", cmd: { kind: "help" } }]);
    expect(plan({ intent: "ask", text: "어느 곳인지 알려 주시겠어요?" })).toEqual([{ do: "reply", text: "어느 곳인지 알려 주시겠어요?" }]);
  });
});

describe("확인 문장과 버튼 값", () => {
  it("받침에 맞는 조사와 상태 말", () => {
    expect(confirmQuestion({ k: "status", pid: "p", no: 2, name: "타임맵", word: "허락" })).toBe("2 타임맵을 허락으로 기록할까요?");
    expect(confirmQuestion({ k: "status", pid: "p", no: 1, name: "두유라이크", word: "거절" })).toBe("1 두유라이크를 거절로 기록할까요?");
    expect(confirmQuestion({ k: "status", pid: "p", no: 4, name: "ABC", word: "일부 허락" })).toBe("4 ABC을(를) 일부 허락으로 기록할까요?");
    expect(confirmQuestion({ k: "done", pid: "p", no: 3, name: "키므 & 더로바" })).toBe("3 키므 & 더로바 줄에 처리함을 기록할까요?");
  });

  it("버튼 값은 그대로 되돌아오고, 틀린 값은 null", () => {
    const a = { k: "status", pid: "pt_2", no: 2, name: "타임맵", word: "일부 허락" } as const;
    expect(decodeConfirm(encodeConfirm(a))).toEqual(a);
    expect(encodeConfirm({ ...a, name: "가".repeat(500) }).length).toBeLessThan(2000);
    expect(decodeConfirm('{"k":"send"}')).toBeNull();
    expect(decodeConfirm("not json")).toBeNull();
    expect(decodeConfirm(undefined)).toBeNull();
  });
});

describe("펭귄 말 거르기(브랜드 규칙)", () => {
  it("가운뎃점과 '전시'를 고치고, 목록의 고유명사 안 '전시'는 둔다", () => {
    expect(penguinSays("두유라이크·타임맵 전시회 답장이에요")).toBe("두유라이크, 타임맵 박람회 답장이에요");
    expect(penguinSays("전시장 입구에서 만나요")).toBe("행사장 입구에서 만나요");
    expect(penguinSays("서울전시박람회 일이에요. 전시 준비 중이죠?", ["서울전시박람회"])).toBe("서울전시박람회 일이에요. 행사 준비 중이죠?");
  });
});

describe("프롬프트 맥락", () => {
  it("목록, 스레드, 최근 대화(잘라서), 방금 쓴 글이 들어가고 연락처는 없다", () => {
    const p = chatUserPrompt({
      text: "그래 답장 초안 써봐",
      list: LIST3,
      thread: null,
      recent: [{ who: "펭귄", text: "답 안 한 연락 3건이에요.\n`1` 두유라이크" + "가".repeat(400) }],
    });
    expect(p).toContain("1 두유라이크(새해 준비상점)");
    expect(p).toContain("이 스레드: 초안 스레드가 아니다");
    expect(p).toContain("- 펭귄: 답 안 한 연락 3건이에요. `1` 두유라이크");
    expect(p).not.toContain("가".repeat(300));
    expect(p).toContain("<<<\n그래 답장 초안 써봐\n>>>");
  });
});

describe("정규식이 먼저다", () => {
  it("정확한 명령은 정규식으로 읽혀 대화 길로 가지 않는다", () => {
    expect(parseCommand("2 허락")).toEqual({ kind: "status", no: 2, status: "granted", word: "허락" });
    expect(parseCommand("2 초안")).toEqual({ kind: "draft", no: 2 });
    expect(parseCommand("목록")).toEqual({ kind: "list" });
  });

  it("평소 말투는 정규식에 안 걸려 대화 길로 간다", () => {
    for (const t of ["그래 답장 초안 써봐", "타임맵은 허락해 줬어", "1이랑 2 초안", "목록 좀 보여 줄래?"]) expect(parseCommand(t)).toBeNull();
  });
});
