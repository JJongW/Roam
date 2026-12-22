import { describe, expect, it } from "vitest";
import type { AppEventStat } from "@/lib/types";
import { briefingFailedText, formatBriefing, notableLine, unknownKey } from "./briefing";
import { collectionPlans } from "./collection";
import type { DailyInput } from "./format";

const at = (kst: string) => new Date(`${kst}+09:00`).toISOString();
let seq = 0;
const ev = (over: Partial<AppEventStat> & { name: string; createdAt: string }): AppEventStat => ({
  platform: "web",
  anonId: `dev-${++seq}`,
  userId: null,
  exhibitionId: null,
  boothId: null,
  undo: false,
  ...over,
});

const DAY = "2026-12-21";
const URL = "https://roam.ai.kr/reports/owl/2026-12-21";

function input(over: Partial<DailyInput> = {}): DailyInput {
  return {
    day: DAY,
    isYesterday: true,
    events: [
      ev({ name: "map_load_result", anonId: "a", createdAt: at("2026-12-21T10:00:00") }),
      ev({ name: "map_load_result", anonId: "b", createdAt: at("2026-12-20T10:00:00") }),
      ev({ name: "map_load_result", anonId: "c", createdAt: at("2026-12-20T11:00:00") }),
      ev({ name: "app_open", platform: "ios", anonId: "i", createdAt: at("2026-12-21T09:00:00") }),
    ],
    accounts: [],
    fairs: [],
    ...over,
  };
}

function clean(s: string) {
  expect(s).not.toMatch(/·/);
  expect(s).not.toMatch(/전시/);
  expect(s).not.toMatch(/—/);
  expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
}

describe("아침 브리핑", () => {
  it("특이와 점검이 없으면 두 줄로 끝나고 리포트 링크를 단다", () => {
    const b = formatBriefing({ ...input(), reportUrl: URL, todo: null });
    expect(b.text.split("\n")).toEqual([
      `*12월 21일 지표* <${URL}|리포트>`,
      "새 사용자 웹 0 iOS 0, 지도 연 사람 웹 1(전날 2) iOS 0(전날 0)",
    ]);
    expect(b.newUnknown).toEqual([]);
    clean(b.text);
  });

  it("5줄 안팎: 특이, 점검, 할 일이 있을 때만 붙는다", () => {
    const b = formatBriefing({
      ...input({
        events: [ev({ name: "rate_prompt_a", createdAt: at("2026-12-21T10:00:00") }), ev({ name: "rate_prompt_a", createdAt: at("2026-12-21T11:00:00") })],
        fairs: [
          { id: "f1", slug: "a", name: "새해 준비상점", startDate: "2026-12-21", endDate: "2026-12-23" },
          { id: "f2", slug: "b", name: "K-핸드메이드페어", startDate: "2026-12-17", endDate: "2026-12-20" },
        ],
      }),
      reportUrl: URL,
      todo: "src/lib/owl/events.ts 목록에 새 이름 반영(웹 rate_prompt_a)",
    });
    const lines = b.text.split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[2]).toBe("특이: 새해 준비상점 첫날, K-핸드메이드페어 전날 끝남");
    expect(lines[3]).toBe("점검: iOS 받은 이벤트 0건, 목록에 없는 이름 웹 rate_prompt_a 2건(새로)");
    expect(lines[4]).toMatch(/^할 일: /);
    expect(b.newUnknown).toEqual([unknownKey("web", "rate_prompt_a")]);
    clean(b.text);
  });

  it("지난 브리핑에 실은 이름은 다시 새 발견으로 쓰지 않는다", () => {
    const b = formatBriefing({
      ...input({ events: [ev({ name: "rate_prompt_a", createdAt: at("2026-12-21T10:00:00") }), ev({ name: "app_open", platform: "ios", createdAt: at("2026-12-21T10:00:00") })] }),
      reportUrl: URL,
      todo: null,
      knownUnknown: [unknownKey("web", "rate_prompt_a")],
    });
    expect(b.text).toContain("점검: 목록에 없는 이름 웹 rate_prompt_a 1건");
    expect(b.text).not.toContain("(새로)");
    expect(b.newUnknown).toEqual([]);
  });

  it("빠진 날은 한 줄로", () => {
    const b = formatBriefing({ ...input({ missedDays: ["2026-12-20"] }), reportUrl: URL, todo: null });
    expect(b.text.split("\n").pop()).toBe("빠진 날: 12월 20일 지도 연 사람 웹 2 iOS 0");
  });

  it("특이는 시작과 끝 같은 확인되는 일만", () => {
    expect(notableLine([{ id: "x", slug: "x", name: "하루장", startDate: DAY, endDate: DAY }], DAY)).toBe("특이: 하루장 하루 행사");
    expect(notableLine([{ id: "x", slug: "x", name: "긴 행사", startDate: "2026-12-01", endDate: "2026-12-30" }], DAY)).toBeNull();
  });

  it("집계 실패도 알린다", () => {
    const t = briefingFailedText(DAY, new Error("exceed_egress_quota\nstack"));
    expect(t).toBe("12월 21일 지표 리포트를 만들지 못했어요. 이유: exceed_egress_quota");
    clean(t);
  });
});

describe("수집 끊김", () => {
  const NOW = Date.parse("2026-12-22T00:00:00Z");
  it("0건이면 끊김, 있으면 해소, 못 읽으면 건너뜀", () => {
    const plans = collectionPlans({ web: 0, ios: null }, 24, NOW);
    expect(plans[0]).toMatchObject({ platform: "web", state: "down", text: "*수집 끊김 의심: 웹* 지난 24시간 받은 앱 이벤트 0건(확인 12월 22일 09:00)" });
    expect(plans[0].line).toBe("웹 앱 이벤트가 24시간째 0건이에요. 수집이 끊겼는지 확인해 주세요.");
    expect(plans[1].state).toBe("skip");
    const ok = collectionPlans({ web: 3, ios: 0 }, 24, NOW);
    expect(ok[0].state).toBe("ok");
    expect(ok[0].text).toContain("해소됨");
    for (const p of [...plans, ...ok]) clean(p.text + p.line);
  });
});
