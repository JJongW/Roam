import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AppEventStat, NewAccount } from "@/lib/types";
import { APP_EVENT_NAMES } from "@/lib/analytics/app-track";
import { IOS_EVENTS, WATCH_EVENTS, WEB_DECLARED_UNSENT, WEB_EVENTS } from "./events";
import { endedFairsToSummarize, fairPhase, openFairs, phaseLabel, startingToday, type FairLite } from "./fairs";
import { formatDailyReport, formatFairSummary, pickTodo, ratioText } from "./format";
import {
  accountPlatform,
  countDay,
  countNewDevices,
  mapReturn,
  retention,
  topBoothsByHeart,
  topBoothsByOpen,
  zeroCheck,
} from "./metrics";
import { dueSlot, EMPTY_OWL_STATE, parseOwlState, rememberSummarized, reportDays, type OwlState } from "./state";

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
const fair = (over: Partial<FairLite>): FairLite => ({
  id: "ex1",
  slug: "newyear",
  name: "새해 준비상점",
  startDate: "2026-12-04",
  endDate: "2026-12-06",
  ...over,
});

describe("숫자 세기", () => {
  it("하루는 KST 0시 기준이고 플랫폼을 나눈다", () => {
    const events = [
      ev({ name: "map_load_result", anonId: "a", createdAt: at("2026-12-01T23:59:00") }),
      ev({ name: "map_load_result", anonId: "a", createdAt: at("2026-12-01T10:00:00") }),
      ev({ name: "map_load_result", anonId: "b", createdAt: at("2026-12-01T11:00:00") }),
      ev({ name: "map_load_result", anonId: "c", platform: "ios", createdAt: at("2026-12-01T12:00:00") }),
      // 다음 날 0시는 다음 날
      ev({ name: "map_load_result", anonId: "d", createdAt: at("2026-12-02T00:00:00") }),
      // android는 세지 않는다
      ev({ name: "map_load_result", anonId: "e", platform: "android", createdAt: at("2026-12-01T12:00:00") }),
    ];
    const c = countDay(events, "2026-12-01");
    expect(c.web.mapOpen).toBe(2);
    expect(c.ios.mapOpen).toBe(1);
    expect(countDay(events, "2026-12-02").web.mapOpen).toBe(1);
  });

  it("하트는 되돌리기를 빼고, 검색과 로그인은 기기 수로 센다", () => {
    const d = "2026-12-01T10:00:00";
    const c = countDay(
      [
        ev({ name: "heart_add", anonId: "a", createdAt: at(d) }),
        ev({ name: "heart_add", anonId: "a", createdAt: at(d) }),
        ev({ name: "heart_add", anonId: "a", undo: true, createdAt: at(d) }),
        ev({ name: "visit_mark", anonId: "a", createdAt: at(d) }),
        ev({ name: "search_submit", anonId: "a", createdAt: at(d) }),
        ev({ name: "search_submit", anonId: "a", createdAt: at(d) }),
        ev({ name: "login_prompt_shown", anonId: "a", createdAt: at(d) }),
        ev({ name: "login_prompt_shown", anonId: "b", createdAt: at(d) }),
        ev({ name: "login_complete", anonId: "b", createdAt: at(d) }),
      ],
      "2026-12-01",
    );
    expect(c.web).toMatchObject({ heart: 2, visit: 1, search: 1, loginPrompt: 2, loginDone: 1, total: 9 });
  });

  it("박람회로 좁히면 그 박람회 줄만", () => {
    const events = [
      ev({ name: "heart_add", exhibitionId: "ex1", createdAt: at("2026-12-01T10:00:00") }),
      ev({ name: "heart_add", exhibitionId: "ex2", createdAt: at("2026-12-01T10:00:00") }),
      ev({ name: "heart_add", createdAt: at("2026-12-01T10:00:00") }),
    ];
    expect(countDay(events, "2026-12-01", "ex1").web.heart).toBe(1);
    expect(countDay(events, "2026-12-01").web.heart).toBe(3);
  });

  it("계정 플랫폼은 provider로 가른다", () => {
    expect(accountPlatform(null)).toBe("web");
    expect(accountPlatform("google")).toBe("web");
    expect(accountPlatform("apple_ios")).toBe("ios");
    expect(accountPlatform("google_ios")).toBe("ios");
    expect(accountPlatform("kakao")).toBeNull();
  });

  it("새 기기는 앞선 30일에 이벤트가 없던 기기", () => {
    const events = [
      ev({ name: "screen_view", anonId: "old", createdAt: at("2026-11-20T10:00:00") }),
      ev({ name: "screen_view", anonId: "old", createdAt: at("2026-12-01T10:00:00") }),
      // 31일 전에만 왔으면 새 기기로 본다
      ev({ name: "screen_view", anonId: "back", createdAt: at("2026-10-31T10:00:00") }),
      ev({ name: "screen_view", anonId: "back", createdAt: at("2026-12-01T10:00:00") }),
      ev({ name: "screen_view", anonId: "new", createdAt: at("2026-12-01T10:00:00") }),
    ];
    expect(countNewDevices(events, "2026-12-01").web).toBe(2);
  });

  it("다시 온 비율: 1일은 다음 날, 7일은 그 뒤 7일 안", () => {
    const events = [
      // 11-30 새 기기 셋: x는 12-01에 다시, y는 12-03에 다시, z는 안 옴
      ev({ name: "screen_view", anonId: "x", createdAt: at("2026-11-30T10:00:00") }),
      ev({ name: "screen_view", anonId: "y", createdAt: at("2026-11-30T10:00:00") }),
      ev({ name: "screen_view", anonId: "z", createdAt: at("2026-11-30T10:00:00") }),
      ev({ name: "screen_view", anonId: "x", createdAt: at("2026-12-01T10:00:00") }),
      ev({ name: "screen_view", anonId: "y", createdAt: at("2026-12-03T10:00:00") }),
      // 11-30 전에도 왔던 기기는 분모에 들지 않는다
      ev({ name: "screen_view", anonId: "w", createdAt: at("2026-11-25T10:00:00") }),
      ev({ name: "screen_view", anonId: "w", createdAt: at("2026-11-30T10:00:00") }),
      ev({ name: "screen_view", anonId: "w", createdAt: at("2026-12-01T10:00:00") }),
    ];
    expect(retention(events, "2026-12-01", 1).web).toEqual({ num: 1, den: 3 });
    expect(retention(events, "2026-12-07", 7).web).toEqual({ num: 2, den: 3 });
    // 7일 창 밖(12-08)에 온 것은 세지 않는다
    expect(retention([...events, ev({ name: "screen_view", anonId: "z", createdAt: at("2026-12-08T10:00:00") })], "2026-12-07", 7).web).toEqual({
      num: 2,
      den: 3,
    });
    expect(ratioText({ num: 1, den: 3 })).toBe("33%(1/3)");
    expect(ratioText({ num: 0, den: 0 })).toBe("-(0/0)");
  });

  it("인기 부스는 카드 연 기기 수, 하트 상위는 하트 수(되돌리기 빼고)", () => {
    const d = at("2026-12-04T10:00:00");
    const events = [
      ev({ name: "booth_card_open", anonId: "a", boothId: "b1", createdAt: d }),
      ev({ name: "booth_card_open", anonId: "a", boothId: "b1", createdAt: d }),
      ev({ name: "booth_card_open", anonId: "b", boothId: "b2", createdAt: d }),
      ev({ name: "booth_card_open", anonId: "c", platform: "ios", boothId: "b2", createdAt: d }),
      ev({ name: "heart_add", anonId: "a", boothId: "b1", createdAt: d }),
      ev({ name: "heart_add", anonId: "b", boothId: "b1", createdAt: d }),
      ev({ name: "heart_add", anonId: "b", boothId: "b2", undo: true, createdAt: d }),
    ];
    expect(topBoothsByOpen(events)).toEqual([
      { boothId: "b2", count: 2 },
      { boothId: "b1", count: 1 },
    ]);
    expect(topBoothsByHeart(events)).toEqual([{ boothId: "b1", count: 2 }]);
  });

  it("이틀 이상 지도 연 비율", () => {
    const events = [
      ev({ name: "map_load_result", anonId: "a", createdAt: at("2026-12-04T10:00:00") }),
      ev({ name: "map_load_result", anonId: "a", createdAt: at("2026-12-05T10:00:00") }),
      ev({ name: "map_load_result", anonId: "b", createdAt: at("2026-12-04T10:00:00") }),
      ev({ name: "map_load_result", anonId: "b", createdAt: at("2026-12-04T15:00:00") }),
    ];
    expect(mapReturn(events).web).toEqual({ num: 1, den: 2 });
  });
});

describe("0건 이벤트 판정", () => {
  it("받은 게 없으면 전부, 있으면 지켜보는 이름 중 0건만", () => {
    const d = at("2026-12-01T10:00:00");
    const events = WATCH_EVENTS.web.filter((n) => n !== "heart_add").map((name) => ev({ name, createdAt: d }));
    const check = zeroCheck(countDay(events, "2026-12-01"));
    expect(check.web).toEqual({ allZero: false, zero: ["heart_add"], unknown: [] });
    expect(check.ios).toEqual({ allZero: true, zero: [], unknown: [] });
  });

  it("목록에 없는 이름을 플랫폼별로 잡는다", () => {
    const d = at("2026-12-01T10:00:00");
    const check = zeroCheck(
      countDay(
        [
          // memo_save는 iOS 이름. 웹이 보내면 목록 밖이다.
          ev({ name: "memo_save", createdAt: d }),
          ev({ name: "memo_save", platform: "ios", createdAt: d }),
        ],
        "2026-12-01",
      ),
    );
    expect(check.web.unknown).toEqual([{ name: "memo_save", count: 1 }]);
    expect(check.ios.unknown).toEqual([]);
  });

  it("할 일은 하나: 통째로 0건이 먼저, 그다음 목록 밖 이름", () => {
    const none = { allZero: false, zero: [], unknown: [] };
    expect(pickTodo({ web: none, ios: none })).toBeNull();
    expect(pickTodo({ web: { ...none, zero: ["heart_add"] }, ios: none })).toBeNull();
    expect(pickTodo({ web: { ...none, unknown: [{ name: "x", count: 1 }] }, ios: { ...none, allZero: true } })).toBe(
      "iOS 이벤트가 서버에 오는지 확인",
    );
    expect(pickTodo({ web: { ...none, unknown: [{ name: "x", count: 1 }] }, ios: none })).toBe(
      "src/lib/owl/events.ts 목록에 새 이름 반영(웹 x)",
    );
  });
});

describe("박람회 시작과 끝", () => {
  it("단계는 지표 날 기준", () => {
    const f = fair({});
    expect(fairPhase(f, "2026-12-02")).toEqual({ kind: "upcoming", daysLeft: 2 });
    expect(fairPhase(f, "2026-12-04")).toEqual({ kind: "running", dayN: 1, last: false });
    expect(fairPhase(f, "2026-12-06")).toEqual({ kind: "running", dayN: 3, last: true });
    expect(fairPhase(f, "2026-12-07")).toBeNull();
    // 7일 넘게 남으면 싣지 않는다
    expect(fairPhase(f, "2026-11-26")).toBeNull();
    expect(fairPhase(f, "2026-11-27")).toEqual({ kind: "upcoming", daysLeft: 7 });
    expect(phaseLabel({ kind: "running", dayN: 3, last: true })).toBe("3일째, 마지막 날");
  });

  it("열린 박람회만 시작 순으로, 오늘 시작은 보고 날 기준", () => {
    const fairs = [
      fair({ id: "b", name: "나중", startDate: "2026-12-06", endDate: "2026-12-07" }),
      fair({ id: "a", name: "먼저", startDate: "2026-12-02", endDate: "2026-12-03" }),
      fair({ id: "old", name: "끝남", startDate: "2026-11-01", endDate: "2026-11-30" }),
    ];
    expect(openFairs(fairs, "2026-12-01").map((x) => x.fair.id)).toEqual(["a", "b"]);
    expect(startingToday(fairs, "2026-12-01").map((f) => f.id)).toEqual(["a"]);
  });

  it("끝난 다음 날 아침에 요약, 이미 보낸 것은 거른다", () => {
    const fairs = [fair({ id: "x", endDate: "2026-12-06" }), fair({ id: "y", endDate: "2026-12-05" })];
    expect(endedFairsToSummarize(fairs, "2026-12-06", "2026-12-06", new Set()).map((f) => f.id)).toEqual(["x"]);
    // 잠들어 빠진 날에 끝난 것도 같이, 끝난 순
    expect(endedFairsToSummarize(fairs, "2026-12-05", "2026-12-06", new Set()).map((f) => f.id)).toEqual(["y", "x"]);
    expect(endedFairsToSummarize(fairs, "2026-12-05", "2026-12-06", new Set(["y"])).map((f) => f.id)).toEqual(["x"]);
  });
});

describe("회차", () => {
  const ms = (kst: string) => Date.parse(`${kst}+09:00`);
  const st = (over: Partial<OwlState>): OwlState => ({ ...EMPTY_OWL_STATE, summarized: [], ...over });

  it("9시에 그날 회차, 끝냈으면 다시 안 돈다", () => {
    expect(dueSlot(st({ lastSlot: "2026-12-01" }), ms("2026-12-02T09:00:05"))).toBe("2026-12-02");
    expect(dueSlot(st({ lastSlot: "2026-12-02" }), ms("2026-12-02T20:00:00"))).toBeNull();
    expect(dueSlot(st({ lastSlot: "2026-12-01" }), ms("2026-12-02T08:00:00"))).toBeNull();
    expect(dueSlot(st({}), ms("2026-12-02T08:00:00"))).toBe("2026-12-01");
  });

  it("빠진 날을 묶는다(최대 7일), 처음이면 전날 하루", () => {
    expect(reportDays(st({}), "2026-12-02")).toEqual(["2026-12-01"]);
    expect(reportDays(st({ lastSlot: "2026-12-01" }), "2026-12-02")).toEqual(["2026-12-01"]);
    expect(reportDays(st({ lastSlot: "2026-11-29" }), "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(reportDays(st({ lastSlot: "2026-11-01" }), "2026-12-02")).toHaveLength(7);
  });

  it("상태 파일 모양이 다르면 빈 상태", () => {
    expect(parseOwlState({ version: 2 })).toEqual(EMPTY_OWL_STATE);
    expect(parseOwlState({ version: 1, lastSlot: "2026-12-01", summarized: ["a", 3] })).toEqual({
      version: 1,
      lastSlot: "2026-12-01",
      summarized: ["a"],
    });
    expect(rememberSummarized(["a", "b"], ["a"])).toEqual(["b", "a"]);
  });
});

describe("메시지 틀", () => {
  const d = (h: string) => at(`2026-12-01T${h}`);
  const events: AppEventStat[] = [
    ev({ name: "map_load_result", anonId: "w1", exhibitionId: "ex1", createdAt: d("10:00:00") }),
    ev({ name: "map_load_result", anonId: "w2", createdAt: d("10:00:00") }),
    ev({ name: "map_load_result", anonId: "w1", createdAt: at("2026-11-30T10:00:00") }),
    ev({ name: "heart_add", anonId: "w1", exhibitionId: "ex1", boothId: "b1", createdAt: d("10:01:00") }),
    ev({ name: "search_submit", anonId: "w1", exhibitionId: "ex1", createdAt: d("10:02:00") }),
  ];
  const accounts: NewAccount[] = [
    { id: "u1", provider: "google", createdAt: d("11:00:00") },
    { id: "u2", provider: "apple_ios", createdAt: d("11:00:00") },
    { id: "u3", provider: null, createdAt: at("2026-11-30T11:00:00") },
  ];

  it("제목, 전체, 열린 박람회, 측정 점검, 할 일", () => {
    const { text, todo } = formatDailyReport({
      day: "2026-12-01",
      isYesterday: true,
      events,
      accounts,
      fairs: [fair({}), fair({ id: "far", name: "먼 박람회", startDate: "2027-01-10", endDate: "2027-01-12" })],
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("*12월 1일 지표: 새 사용자 웹 1 iOS 1*");
    expect(text).toContain("- 새 사용자 웹 1(전날 1) iOS 1(전날 0)");
    expect(text).toContain("- 지도 연 사람 웹 2(전날 1) iOS 0(전날 0)");
    expect(text).toContain("- 로그인 웹 0(제안 0, 전날 0) iOS 0(제안 0, 전날 0)");
    expect(text).toContain("*새해 준비상점(12/4~12/6, 3일 남음)*");
    expect(text).not.toContain("먼 박람회");
    expect(text).toContain("- 어제 0건 iOS: 전부(받은 이벤트 0건)");
    expect(text).toContain("- 어제 0건 웹: screen_view, booth_card_open, visit_mark");
    expect(todo).toBe("iOS 이벤트가 서버에 오는지 확인");
    expect(lines[lines.length - 1]).toBe("할 일: iOS 이벤트가 서버에 오는지 확인");
    // 박람회 줄은 그 박람회 이벤트만
    const fairBlock = text.slice(text.indexOf("*새해 준비상점"));
    expect(fairBlock).toContain("- 지도 연 사람 웹 1(전날 0) iOS 0(전날 0)");
    // 브랜드 규칙: 가운뎃점, "전시" 없음
    expect(text).not.toMatch(/[·]|전시/);
  });

  it("오늘 시작 줄과 빠진 날, 날짜를 준 날은 '어제' 대신 날짜", () => {
    const { text } = formatDailyReport({
      day: "2026-12-03",
      isYesterday: false,
      events,
      accounts,
      fairs: [fair({})],
      missedDays: ["2026-12-01", "2026-12-02"],
    });
    expect(text.split("\n")[1]).toBe("오늘 시작: 새해 준비상점");
    expect(text).toContain("*빠진 날*");
    expect(text).toContain("- 12월 1일: 새 사용자 웹 1 iOS 1, 지도 연 사람 웹 2 iOS 0, 하트 웹 1 iOS 0, 다녀왔어요 웹 0 iOS 0");
    expect(text).toContain("- 12월 3일 0건 웹: 전부(받은 이벤트 0건)");
  });

  it("인스타 줄은 있을 때만 전체 끝에 한 줄", () => {
    const base = { day: "2026-12-03", isYesterday: true, events, accounts, fairs: [] };
    expect(formatDailyReport(base).text).not.toContain("인스타");
    const line = '- 인스타 팔로워 12(전날 10, +2), 도달 가장 큰 게시물 "새해 준비상점 6편" 도달 140(게시 29시간)';
    const lines = formatDailyReport({ ...base, instagramLine: line }).text.split("\n");
    expect(lines[lines.indexOf(line) - 1]).toMatch(/^- 다시 온 비율 7일/);
  });

  it("회차 요약", () => {
    const text = formatFairSummary(
      {
        fair: fair({ name: "새해 <준비> 상점" }),
        events: [ev({ name: "booth_card_open", anonId: "a", boothId: "b1", createdAt: at("2026-12-04T10:00:00") })],
        accounts: [],
        boothNames: new Map([["b1", { name: "꽃잠", code: "A-12" }]]),
      },
      { opens: [{ boothId: "b1", count: 1 }], hearts: [] },
    );
    expect(text.split("\n")[0]).toBe("*새해 &lt;준비&gt; 상점 회차 요약(12/4~12/6)*");
    expect(text).toContain("1. 꽃잠(A-12) 1명");
    expect(text).toContain("*하트 상위*\n- 없음");
    expect(text).not.toMatch(/[·]|전시/);
  });
});

/** src 아래 .ts/.tsx(테스트 빼고). */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe("웹 이벤트 목록 고정", () => {
  it("events.ts의 웹 목록 = src에서 track()으로 실제 부르는 이름", () => {
    const sent = new Set<string>();
    for (const file of sourceFiles(join(process.cwd(), "src"))) {
      if (file.endsWith("lib/analytics/app-track.ts")) continue;
      const src = readFileSync(file, "utf8");
      if (!src.includes("@/lib/analytics/app-track")) continue;
      for (const m of src.matchAll(/\btrack\(\s*([^,)]+)/g)) for (const s of m[1].matchAll(/"([a-z_]+)"/g)) sent.add(s[1]);
    }
    expect([...sent].sort()).toEqual([...WEB_EVENTS].sort());
  });

  it("웹 목록과 부르지 않는 이름을 합치면 APP_EVENT_NAMES", () => {
    expect([...new Set([...WEB_EVENTS, ...WEB_DECLARED_UNSENT])].sort()).toEqual([...new Set(APP_EVENT_NAMES)].sort());
  });

  it("지켜보는 이름은 그 플랫폼 목록 안에 있다", () => {
    for (const n of WATCH_EVENTS.web) expect(WEB_EVENTS).toContain(n);
    for (const n of WATCH_EVENTS.ios) expect(IOS_EVENTS).toContain(n);
  });
});

describe("mock 저장소 읽기", () => {
  it("받은 시각 [from, to)와 박람회로 거르고 undo만 꺼낸다", async () => {
    const { MockRepository } = await import("@/lib/mock/repository");
    const repo = new MockRepository();
    const row = (eventId: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
      eventId,
      name: "heart_add",
      clientTs: createdAt,
      createdAt,
      platform: "ios" as const,
      anonId: "a",
      userId: null,
      exhibitionId: "ex1",
      boothId: "b1",
      props: {},
      ...extra,
    });
    repo.seedAppEvents(
      [
        row("e1", at("2026-12-01T00:00:00")),
        row("e2", at("2026-12-01T12:00:00"), { props: { undo: true, surface: "card" } }),
        row("e3", at("2026-12-01T13:00:00"), { exhibitionId: "ex2" }),
        row("e4", at("2026-12-02T00:00:00")),
      ],
      [{ id: "u1", provider: "apple_ios", createdAt: at("2026-12-01T09:00:00") }],
    );
    const from = at("2026-12-01T00:00:00");
    const to = at("2026-12-02T00:00:00");
    const all = await repo.listAppEventStats(from, to);
    expect(all.map((e) => [e.name, e.undo, e.exhibitionId])).toEqual([
      ["heart_add", false, "ex1"],
      ["heart_add", true, "ex1"],
      ["heart_add", false, "ex2"],
    ]);
    expect(await repo.listAppEventStats(from, to, { exhibitionId: "ex2" })).toHaveLength(1);
    expect(await repo.listAccountsCreated(from, to)).toEqual([
      { id: "u1", provider: "apple_ios", createdAt: at("2026-12-01T09:00:00") },
    ]);
  });
});
