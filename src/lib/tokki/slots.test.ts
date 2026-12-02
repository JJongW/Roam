import { describe, expect, it } from "vitest";
import { fairEvents, markSent, pickSlot, selectForSlot, sentToday, EMPTY_SLOT_STATE } from "./slots";
import { formatRecommendation, formatSlotMessage } from "./format";
import type { OpsTask } from "@/lib/types";

const at = (kst: string) => Date.parse(`${kst}+09:00`);
const today = "2026-12-02";

function task(id: string, dueOn: string, over: Partial<OpsTask> = {}): OpsTask {
  return {
    id,
    title: `할 일 ${id}`,
    dueOn,
    exhibitionId: null,
    assignee: null,
    status: "open",
    picked: true,
    source: "manual",
    recipeKey: null,
    slackTs: null,
    slackNo: null,
    doneAt: null,
    doneBy: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

describe("어느 회차를 보내나", () => {
  it("지난 회차 중 가장 늦은 것 하나, 안 보냈을 때만", () => {
    expect(pickSlot(at("2026-12-02T07:59:00"), [])).toBeNull();
    expect(pickSlot(at("2026-12-02T08:00:00"), [])).toBe(8);
    expect(pickSlot(at("2026-12-02T11:59:00"), [8])).toBeNull();
    expect(pickSlot(at("2026-12-02T12:00:00"), [8])).toBe(12);
    expect(pickSlot(at("2026-12-02T23:30:00"), [8, 12])).toBe(18);
    expect(pickSlot(at("2026-12-02T23:30:00"), [8, 12, 18])).toBeNull();
  });

  it("잠들었다 13시에 깨면 12시 하나만 보내고 8시는 건너뛴 것으로 적는다", () => {
    const now = at("2026-12-02T13:05:00");
    expect(pickSlot(now, sentToday(EMPTY_SLOT_STATE, now))).toBe(12);
    const next = markSent(EMPTY_SLOT_STATE, 12, now);
    expect(next).toEqual({ version: 1, date: "2026-12-02", sent: [8, 12] });
    expect(pickSlot(at("2026-12-02T17:00:00"), sentToday(next, now))).toBeNull();
  });

  it("어제 기록은 오늘 보낸 것으로 치지 않는다", () => {
    const y = markSent(EMPTY_SLOT_STATE, 18, at("2026-12-01T18:00:00"));
    expect(sentToday(y, at("2026-12-02T08:00:00"))).toEqual([]);
    expect(markSent(y, 8, at("2026-12-02T08:00:00")).sent).toEqual([8]);
  });
});

describe("회차마다 다른 목록", () => {
  const open = [
    task("over", "2026-11-30"),
    task("today", today),
    task("tmr", "2026-12-03"),
    task("d2", "2026-12-04"),
    task("d3", "2026-12-05"),
    task("done", today, { status: "done" }),
  ];

  it("8시: 지난 것, 오늘, 모레까지", () => {
    expect(selectForSlot(8, open, today).due.map((t) => t.id)).toEqual(["over", "today", "tmr", "d2"]);
  });
  it("12시: 아직 안 끝난 오늘까지만", () => {
    expect(selectForSlot(12, open, today)).toEqual({ due: [open[0], open[1]], tomorrow: [] });
  });
  it("18시: 오늘까지 안 끝난 것과 내일 할 일", () => {
    const s = selectForSlot(18, open, today);
    expect(s.due.map((t) => t.id)).toEqual(["over", "today"]);
    expect(s.tomorrow.map((t) => t.id)).toEqual(["tmr"]);
  });
});

describe("박람회 일정", () => {
  it("이레 전, 하루 전, 첫날, 마지막 날에만", () => {
    const fairs = [
      { id: "a", name: "문구전", startDate: "2026-12-09", endDate: "2026-12-12" },
      { id: "b", name: "새해준비상점", startDate: "2026-12-03", endDate: "2026-12-06" },
      { id: "c", name: "홈테이블데코페어", startDate: "2026-11-29", endDate: "2026-12-02" },
      { id: "d", name: "먼 박람회", startDate: "2027-02-01", endDate: "2027-02-03" },
    ];
    expect(fairEvents(fairs, today).map((e) => [e.fair.id, e.when])).toEqual([
      ["c", "last"],
      ["b", 1],
      ["a", 7],
    ]);
  });
});

describe("메시지 문장", () => {
  const fairNames = new Map([["ex1", "문구전"]]);

  it("8시: 첫 줄 몇 건, 줄마다 - 와 버튼, 끝에 할 일 한 줄. 가운뎃점과 느낌표 없음", () => {
    const sections = selectForSlot(8, [task("t1", today, { exhibitionId: "ex1", title: "배치도 확인" }), task("t2", "2026-12-04")], today);
    const msg = formatSlotMessage({
      slot: 8,
      sections,
      events: fairEvents([{ id: "ex1", name: "문구전", startDate: "2026-12-03", endDate: "2026-12-06" }], today),
      today,
      fairNames,
      adminUrl: "https://roam.ai.kr/admin/tasks",
    })!;
    expect(msg.text).toBe(
      [
        "오늘 할 일 2건(오늘까지 1건), 박람회 일정 1건",
        "- 문구전 배치도 확인, 오늘까지",
        "- 할 일 t2, 12/4까지",
        "박람회 일정",
        "- 문구전 내일 시작해요(12/3~12/6)",
        "할 일: 끝낸 줄은 [다 했어요], 오늘 못 할 줄은 [하루 미루기]를 눌러 주세요.",
      ].join("\n"),
    );
    expect(msg.text).not.toMatch(/[·!]/);
    const actions = msg.blocks.filter((b) => b.type === "actions");
    expect(actions).toHaveLength(2);
  });

  it("실을 게 없으면 보내지 않는다", () => {
    expect(
      formatSlotMessage({ slot: 12, sections: { due: [], tomorrow: [] }, events: [], today, fairNames, adminUrl: "" }),
    ).toBeNull();
  });

  it("18시: 두 덩어리면 소제목으로 나눈다", () => {
    const msg = formatSlotMessage({
      slot: 18,
      sections: { due: [task("a", "2026-11-30")], tomorrow: [task("b", "2026-12-03")] },
      events: [],
      today,
      fairNames,
      adminUrl: "",
    })!;
    expect(msg.text.split("\n").slice(0, 5)).toEqual([
      "오늘 마감인데 안 끝난 일 1건, 내일 할 일 1건",
      "오늘 마감",
      "- 할 일 a, 11/30까지(2일 지남)",
      "내일 할 일",
      "- 할 일 b, 내일까지",
    ]);
  });

  it("추천안: 번호 목록, 지난 단계 알림, 답장 쓰는 법", () => {
    const msg = formatRecommendation({
      fair: { name: "문구전", startDate: "2026-12-09", endDate: "2026-12-12", venue: "코엑스" },
      tasks: [
        task("b", "2026-12-06", { title: "카드뉴스 게시", slackNo: 2 }),
        task("a", "2026-12-02", { title: "배치도 확인과 부스 올리기", slackNo: 1 }),
        task("c", "2026-12-09", { title: "현장 점검", slackNo: 3, status: "done" }),
      ],
      skipped: [{ title: "참가 브랜드 인입" }],
      today,
    });
    expect(msg.text.split("\n")).toEqual([
      "새 박람회 1건, 할 일 추천 3건",
      "문구전(12/9~12/12, 코엑스)",
      "1. 배치도 확인과 부스 올리기, 오늘까지",
      "2. 카드뉴스 게시, 12/6까지",
      "~3. 현장 점검~ 다 했어요",
      "마감이 이미 지난 단계 1건은 뺐어요(참가 브랜드 인입).",
      "할 일: 마감이 다르면 이 스레드에 `2 12/10`처럼 답해 주세요. 빼려면 `3 빼기`, 더하려면 `+ 할 일 12/12`예요.",
    ]);
    // 끝낸 줄엔 버튼이 없다.
    expect(msg.blocks.filter((b) => b.type === "actions")).toHaveLength(2);
  });
});
