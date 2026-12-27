import { describe, expect, it } from "vitest";
import {
  fairEvents,
  markSent,
  pickSlots,
  selectBriefing,
  selectDueSoon,
  selectEscalations,
  sentToday,
  EMPTY_SLOT_STATE,
} from "./slots";
import { dayLabel, escalationNote, formatBriefing, formatDueSoon, formatEscalation, formatRecommendation } from "./format";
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

describe("어느 회차를 보내나(9시, 18시)", () => {
  it("지난 회차 가운데 안 보낸 것 전부, 이른 순", () => {
    expect(pickSlots(at("2026-12-02T08:59:00"), [])).toEqual([]);
    expect(pickSlots(at("2026-12-02T09:00:00"), [])).toEqual([9]);
    expect(pickSlots(at("2026-12-02T12:00:00"), [9])).toEqual([]);
    expect(pickSlots(at("2026-12-02T18:00:00"), [9])).toEqual([18]);
    expect(pickSlots(at("2026-12-02T23:30:00"), [9, 18])).toEqual([]);
  });

  it("잠들었다 19시에 깨면 9시 브리핑과 18시를 차례로 보낸다(당일 분 바로)", () => {
    const now = at("2026-12-02T19:05:00");
    expect(pickSlots(now, sentToday(EMPTY_SLOT_STATE, now))).toEqual([9, 18]);
    const after9 = markSent(EMPTY_SLOT_STATE, 9, now);
    expect(after9).toEqual({ version: 1, date: "2026-12-02", sent: [9] });
    expect(markSent(after9, 18, now).sent).toEqual([9, 18]);
  });

  it("어제 기록은 오늘 보낸 것으로 치지 않는다", () => {
    const y = markSent(EMPTY_SLOT_STATE, 18, at("2026-12-01T18:00:00"));
    expect(sentToday(y, at("2026-12-02T09:00:00"))).toEqual([]);
    expect(markSent(y, 9, at("2026-12-02T09:00:00")).sent).toEqual([9]);
  });
});

describe("싣는 것", () => {
  const open = [
    task("old", "2026-11-28"),
    task("over", "2026-11-29"),
    task("today", today),
    task("tmr", "2026-12-03"),
    task("d6", "2026-12-08"),
    task("d7", "2026-12-09"),
    task("done", today, { status: "done" }),
    task("prop", today, { status: "proposed" }),
  ];

  it("9시 브리핑: 지남(오래된 순), 오늘, 이번 주(내일부터 엿새 뒤까지)", () => {
    const b = selectBriefing(open, today);
    expect(b.overdue.map((t) => t.id)).toEqual(["old", "over"]);
    expect(b.today.map((t) => t.id)).toEqual(["today"]);
    expect(b.week.map((t) => t.id)).toEqual(["tmr", "d6"]);
  });

  it("18시: 내일 마감만", () => {
    expect(selectDueSoon(open, today).map((t) => t.id)).toEqual(["tmr"]);
  });

  it("에스컬: 마감 3일 지난 날과 그 뒤 3일마다", () => {
    expect(selectEscalations(open, today).map((t) => t.id)).toEqual(["over"]);
    expect(selectEscalations(open, "2026-12-04").map((t) => t.id)).toEqual(["old"]);
    expect(selectEscalations(open, "2026-12-03").map((t) => t.id)).toEqual([]);
  });

  it("같은 할 일은 하루 두 번까지: D-1과 에스컬은 겹치지 않는다", () => {
    for (const day of ["2026-12-02", "2026-12-05", "2026-12-08"]) {
      const soon = new Set(selectDueSoon(open, day).map((t) => t.id));
      expect(selectEscalations(open, day).some((t) => soon.has(t.id))).toBe(false);
    }
  });
});

describe("박람회 일정", () => {
  const fairs = [
    { id: "a", name: "문구전", startDate: "2026-12-09", endDate: "2026-12-12" },
    { id: "b", name: "새해준비상점", startDate: "2026-12-03", endDate: "2026-12-06" },
    { id: "c", name: "홈테이블데코페어", startDate: "2026-11-29", endDate: "2026-12-02" },
    { id: "e", name: "공예트렌드페어", startDate: "2026-11-30", endDate: "2026-12-04" },
    { id: "d", name: "먼 박람회", startDate: "2027-02-01", endDate: "2027-02-03" },
    { id: "p", name: "제안만 있는 박람회", startDate: "2026-12-03", endDate: "2026-12-04" },
  ];
  const plans: { exhibitionId: string; status: "proposed" | "confirmed" }[] = [
    ...["a", "b", "c", "d", "e"].map((id) => ({ exhibitionId: id, status: "confirmed" as const })),
    { exhibitionId: "p", status: "proposed" },
  ];

  it("확정한 박람회 가운데 이레 안에 시작하거나 진행 중인 것", () => {
    expect(fairEvents(fairs, plans, today).map((e) => [e.fair.id, e.when])).toEqual([
      ["c", "last"],
      ["e", "on"],
      ["b", 1],
      ["a", 7],
    ]);
  });
});

describe("메시지 문장", () => {
  const fairNames = new Map([["ex1", "문구전"]]);
  const mentionOf = (a: string | null) => (a === "문무" ? "<@UMUNMU>" : "");

  it("9시 브리핑: 날짜, 지남, 오늘, 박람회, 이번 주. 할 일 줄마다 담당 멘션. 가운뎃점, 느낌표, 주세요 없음", () => {
    const tasks = [
      task("o", "2026-11-30", { exhibitionId: "ex1", title: "배치도 확인과 부스 올리기", assignee: "문무" }),
      task("t", today, { title: "현장 점검", assignee: "Ted" }),
      task("w", "2026-12-07", { title: "회고와 지표", assignee: "문무" }),
    ];
    const msg = formatBriefing({
      briefing: selectBriefing(tasks, today),
      events: fairEvents([{ id: "ex1", name: "문구전", startDate: "2026-12-03", endDate: "2026-12-06" }], [{ exhibitionId: "ex1", status: "confirmed" }], today),
      today,
      fairNames,
      mentionOf,
    })!;
    expect(msg.text).toBe(
      [
        "12/2(수)",
        "지남 1",
        "- 문구전 배치도 확인과 부스 올리기, 11/30까지(2일 지남) <@UMUNMU>",
        "오늘 1",
        "- 현장 점검, 오늘까지",
        "박람회",
        "- 문구전 내일 시작(12/3~12/6)",
        "이번 주 1",
        "- 회고와 지표, 12/7 <@UMUNMU>",
      ].join("\n"),
    );
    expect(msg.text).not.toMatch(/[·!—]|주세요/);
    const actions = msg.blocks.filter((b) => b.type === "actions") as { elements: { text: { text: string }; value: string }[] }[];
    expect(actions).toHaveLength(2);
    expect(actions[0].elements.map((e) => e.text.text)).toEqual(["완료", "미루기"]);
    expect(JSON.parse(actions[0].elements[0].value)).toMatchObject({ id: "o", m: "<@UMUNMU>" });
  });

  it("실을 게 없으면 보내지 않는다", () => {
    expect(formatBriefing({ briefing: { overdue: [], today: [], week: [] }, events: [], today, fairNames })).toBeNull();
    expect(formatDueSoon({ tasks: [], today, fairNames })).toBeNull();
  });

  it("18시: 내일 마감만, 버튼과 담당 멘션", () => {
    const msg = formatDueSoon({ tasks: [task("b", "2026-12-03", { assignee: "문무" })], today, fairNames, mentionOf })!;
    expect(msg.text.split("\n")).toEqual(["내일 마감 1", "- 할 일 b, 내일까지 <@UMUNMU>"]);
    expect(msg.blocks.filter((b) => b.type === "actions")).toHaveLength(1);
  });

  it("에스컬: 머리 줄 따로, 두 사람 멘션, 다시 알릴 때 스레드 한 줄", () => {
    const t = task("x", "2026-11-29", { exhibitionId: "ex1", title: "배치도 확인과 부스 올리기" });
    const msg = formatEscalation({ task: t, today, fairNames, mentions: "<@UMUNMU> <@UTED>" });
    expect(msg.text.split("\n")).toEqual(["마감 3일 지남", "- 문구전 배치도 확인과 부스 올리기, 11/29까지(3일 지남) <@UMUNMU> <@UTED>"]);
    expect(msg.blocks[0]).toMatchObject({ text: { text: "*마감 3일 지남*" } });
    expect(escalationNote(t, "2026-12-05", "<@UMUNMU> <@UTED>")).toBe("<@UMUNMU> <@UTED> 마감 6일 지남");
  });

  it("요일 표시", () => {
    expect(dayLabel("2026-12-17")).toBe("12/17(목)");
    expect(dayLabel("2026-12-22")).toBe("12/22(화)");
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
      "~3. 현장 점검~ 완료",
      "마감이 이미 지난 단계 1건은 뺐어요(참가 브랜드 인입).",
      "스레드 답장: `2 12/10` 마감, `3 빼기`, `2 @문무` 담당, `+ 할 일 12/12 @Ted` 더하기.",
    ]);
    // 끝낸 줄엔 버튼이 없다.
    expect(msg.blocks.filter((b) => b.type === "actions")).toHaveLength(2);
  });
});
