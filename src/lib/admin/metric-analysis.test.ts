import { describe, expect, it, vi } from "vitest";
import { DEFAULT_THRESHOLDS } from "./metric-thresholds";
import { ANALYSIS_SYSTEM, buildFacts, filterSentences, numbersIn, writeAnalysis, type AnalysisInput } from "./metric-analysis";
import type { SeriesPoint } from "./fair-metrics";

const point = (day: string, phase: SeriesPoint["phase"], mapOpen: number, markers: SeriesPoint["markers"] = []): SeriesPoint => ({
  day,
  phase,
  mapOpen,
  prevMapOpen: null,
  markers,
});

const input = (mapOpen: number): AnalysisInput => ({
  fair: { id: "f1", name: "서울일러스트레이션페어V.22", startDate: "2026-12-04", endDate: "2026-12-06" },
  during: {
    funnel: { mapOpen, heart: 12, visit: 5 },
    heartRate: { num: 12, den: mapOpen },
    visitRate: { num: 5, den: 12 },
    mapFail: { num: 2, den: 50 },
  },
  comparison: {
    prevName: "새해 준비상점",
    days: 3,
    cur: { funnel: { mapOpen, heart: 12, visit: 5 }, heartRate: { num: 12, den: mapOpen }, visitRate: { num: 5, den: 12 }, mapFail: { num: 0, den: 0 } },
    prev: { funnel: { mapOpen: 30, heart: 15, visit: 3 }, heartRate: { num: 15, den: 30 }, visitRate: { num: 3, den: 15 }, mapFail: { num: 0, den: 0 } },
  },
  series: [
    point("2026-12-02", "before", 3, [{ kind: "ours", label: "카드뉴스 게시: #12" }]),
    point("2026-12-04", "during", 20, [{ kind: "outside", label: "개막" }]),
    point("2026-12-05", "during", 25),
    point("2026-12-06", "during", 15, [{ kind: "outside", label: "폐막" }]),
  ],
  boothsByOpen: [{ name: "감도 공방", count: 9 }],
  boothsByHeart: [{ name: "감도 공방", count: 4 }],
});

describe("분석 근거(buildFacts)", () => {
  it("화면과 같은 숫자를 줄마다 담는다", () => {
    const facts = buildFacts(input(48));
    const byKey = Object.fromEntries(facts.map((f) => [f.key, f.text]));
    expect(byKey.map_open).toBe("기간 중 지도 연 사람 48명");
    expect(byKey.heart).toContain("25.0%");
    expect(byKey.peak_day).toBe("기간 중 지도 연 사람이 가장 많은 날 12월 5일 25명");
    expect(byKey.posts).toContain("1편");
    expect(byKey.prev_map_open).toBe("개막 후 3일 기준 지도 연 사람 이번 48명, 직전 행사 새해 준비상점 30명");
    expect(byKey.booth_open_1).toBe("부스 카드 연 사람 1위 감도 공방 9명");
    expect(JSON.stringify(facts)).not.toMatch(/·|전시/);
  });
});

describe("문장 거르기(filterSentences)", () => {
  const facts = buildFacts(input(48));
  const run = (sentences: unknown[]) => filterSentences(JSON.stringify({ sentences }), facts, "서울일러스트레이션페어V.22");

  it("근거 숫자가 맞는 문장만 남긴다", () => {
    const r = run([
      { text: "기간 중 지도를 연 사람은 48명이에요.", facts: ["map_open"] },
      // 근거에 없는 숫자(50명)
      { text: "지도를 연 사람이 50명쯤이에요.", facts: ["map_open"] },
      // 근거를 대지 않음
      { text: "지도를 연 사람이 48명이에요.", facts: [] },
      // 없는 근거 열쇠
      { text: "지도를 연 사람이 48명이에요.", facts: ["nope"] },
      // 숫자가 없는 문장(추측)
      { text: "카드뉴스가 효과가 있었던 것 같아요.", facts: ["posts"] },
      // 해요체가 아님
      { text: "지도 연 사람 48명.", facts: ["map_open"] },
      // 전시 금지
      { text: "전시 기간 중 48명이 지도를 열었어요.", facts: ["map_open"] },
    ]);
    expect(r.sentences).toEqual([{ text: "기간 중 지도를 연 사람은 48명이에요.", facts: ["map_open"] }]);
    expect(r.dropped).toBe(6);
  });

  it("여러 근거를 대면 그 숫자를 다 쓸 수 있다. 행사 이름의 숫자는 근거가 없어도 된다. 가운뎃점은 쉼표로", () => {
    const r = run([{ text: "서울일러스트레이션페어V.22는 12월 5일에 25명·가장 많았어요", facts: ["peak_day"] }]);
    expect(r.sentences).toEqual([{ text: "서울일러스트레이션페어V.22는 12월 5일에 25명, 가장 많았어요.", facts: ["peak_day"] }]);
  });

  it("숫자와 단위를 짝으로 본다(검증 #296 줄 댓글): 단위 바꿈, 부호, 반올림, %p는 버린다", () => {
    const bad = [
      { text: "하트 남긴 사람은 25명이에요.", facts: ["heart"] }, // 25.0%를 25명으로
      { text: "지도 열기 실패는 50%예요.", facts: ["map_fail"] }, // 50번을 50%로
      { text: "지도 연 사람은 -48명이에요.", facts: ["map_open"] }, // 부호
      { text: "하트 남긴 비율은 25%보다 +2%p 높아요.", facts: ["heart"] },
      { text: "하트 남긴 비율은 지도 연 사람 중 25.1%예요.", facts: ["heart"] }, // 소수 바꿈
      { text: "지도 열기 실패 비율은 4%예요, 시도는 50번이에요.", facts: ["map_fail"] }, // 4.0% → 4%는 같은 값이라 받는다(아래 good)
    ];
    const r = run(bad.slice(0, 5));
    expect(r.sentences).toEqual([]);
    expect(r.dropped).toBe(5);
    expect(run([{ text: "하트 남긴 사람은 12명, 지도 연 사람 중 25%예요.", facts: ["heart"] }]).sentences).toHaveLength(1);
    expect(run([bad[5]]).sentences).toHaveLength(1);
    // 단위 없는 숫자는 못 읽어 버린다.
    expect(run([{ text: "지도 연 사람은 48이에요.", facts: ["map_open"] }]).sentences).toEqual([]);
  });

  it("한글 수, 배수, 어림말은 근거 숫자가 맞아도 버린다(검증 #296 줄 댓글)", () => {
    const cases = [
      "지도 연 사람 48명으로 두 배 늘었어요.",
      "하트 비율이 직전 행사의 절반이에요. 지도 연 사람 48명이에요.",
      "지도 연 사람 48명 가운데 세 명이 다시 왔어요.",
      "기간 중 지도 연 사람 48명, 열 곳을 넘게 봤어요.",
      "지도 연 사람 48명이 이틀 동안 왔어요.",
      "지도 연 사람 48명 대부분이 하트를 남겼어요.",
      "지도 연 사람이 48명으로 2배예요.",
      "지도 연 사람 48명, 몇 명은 다녀왔어요.",
    ];
    const r = run(cases.map((text) => ({ text, facts: ["map_open"] })));
    expect(r.sentences).toEqual([]);
    expect(r.dropped).toBe(cases.length);
  });

  it("비교 낱말은 직전 행사 근거의 방향과 맞아야 한다", () => {
    // 이번 48명, 직전 30명: 늘었다는 맞고 줄었다는 틀림. 비교 근거 없이 비교하면 버림.
    expect(run([{ text: "개막 후 3일 기준 지도 연 사람이 이번 48명으로 직전 행사 30명보다 많아요.", facts: ["prev_map_open"] }]).sentences).toHaveLength(1);
    expect(run([{ text: "개막 후 3일 기준 지도 연 사람이 이번 48명으로 직전 행사 30명보다 줄었어요.", facts: ["prev_map_open"] }]).sentences).toEqual([]);
    expect(run([{ text: "지도 연 사람 48명으로 늘었어요.", facts: ["map_open"] }]).sentences).toEqual([]);
    expect(run([{ text: "지도 연 사람 48명으로 직전보다 높아요.", facts: ["map_open"] }]).sentences).toEqual([]);
    // 하트 비율은 이번 25.0%, 직전 50.0%: 낮다는 맞음.
    expect(run([{ text: "하트 남긴 비율은 이번 25.0%로 직전 행사 50.0%보다 낮아요.", facts: ["prev_heart_rate"] }]).sentences).toHaveLength(1);
    // 늘고 줄었다가 섞이면 방향을 못 읽어 버림.
    expect(run([{ text: "이번 48명, 직전 행사 30명으로 늘었다가 줄었어요.", facts: ["prev_map_open"] }]).sentences).toEqual([]);
  });

  it("가장 많다는 순위나 가장 많은 날 근거로만. 부스와 직전 행사 이름 속 숫자는 주장이 아니다", () => {
    expect(run([{ text: "12월 5일에 25명으로 가장 많았어요.", facts: ["peak_day"] }]).sentences).toHaveLength(1);
    expect(run([{ text: "지도 연 사람 48명으로 가장 많았어요.", facts: ["map_open"] }]).sentences).toEqual([]);
    const named = filterSentences(
      JSON.stringify({ sentences: [{ text: "쉐리925가 9명으로 1위였어요.", facts: ["booth_open_1"] }] }),
      buildFacts({ ...input(48), boothsByOpen: [{ name: "쉐리925", count: 9 }] }),
      "x",
    );
    expect(named.sentences).toHaveLength(1);
  });

  it("%포인트, 퍼센트포인트, 포인트는 %p처럼 버린다(재검증 #296)", () => {
    const cases = [
      "하트 남긴 비율은 이번 25.0%로 직전 행사 50.0%보다 25%포인트 낮아요.",
      "하트 남긴 비율은 이번 25.0%로 직전 행사 50.0%보다 25퍼센트포인트 낮아요.",
      "하트 남긴 비율은 이번 25.0%로 직전 행사 50.0%보다 25포인트 낮아요.",
      "하트 남긴 비율은 이번 25.0%로 직전 행사 50.0%보다 25 %p 낮아요.",
    ];
    const r = run(cases.map((text) => ({ text, facts: ["prev_heart_rate"] })));
    expect(r.sentences).toEqual([]);
    expect(r.dropped).toBe(cases.length);
  });

  it("숫자만이거나 한 글자인 이름은 숫자를 쪼개지 않고, 그런 이름이 든 문장은 버린다(재검증 #296)", () => {
    const withBooth = (name: string) => buildFacts({ ...input(48), boothsByOpen: [{ name, count: 37 }] });
    const go = (name: string, text: string) =>
      filterSentences(JSON.stringify({ sentences: [{ text, facts: ["booth_open_1"] }] }), withBooth(name), "x").sentences;
    // 이름 "3": "37명"이 "7명"으로 쪼개지면 안 되고, 이름이 든 문장이라 버린다.
    expect(go("3", "부스 카드 연 사람 1위는 3, 37명이에요.")).toEqual([]);
    expect(go("미", "부스 카드 연 사람 1위는 미, 37명이에요.")).toEqual([]);
    // 숫자가 붙은 보통 이름은 그대로 받는다. 이름 앞뒤가 숫자면 지우지 않는다.
    expect(go("쉐리925", "부스 카드 연 사람 1위는 쉐리925, 37명이에요.")).toHaveLength(1);
    expect(go("925", "부스 카드 연 사람 1위는 9257명이에요.")).toEqual([]);
  });

  it("모델 답이 JSON이 아니면 남는 문장이 없다", () => {
    expect(filterSentences("모르겠어요", facts, "x")).toEqual({ sentences: [], dropped: 0 });
  });

  it("숫자 읽기: 쉼표 자릿수, 소수, 앞 0", () => {
    expect(numbersIn("1,234명, 25.0%, 12-04")).toEqual([1234, 25, 12, 4]);
  });
});

describe("분석 하나 쓰기(writeAnalysis)", () => {
  it("지도 연 사람이 최소 표본보다 적으면 모델을 부르지 않고 판단 보류", async () => {
    const write = vi.fn();
    const a = await writeAnalysis(input(29), DEFAULT_THRESHOLDS, write, "2026-12-07T00:00:00.000Z");
    expect(write).not.toHaveBeenCalled();
    expect(a.status).toBe("hold");
    expect(a.reason).toContain("29명");
    expect(a.reason).toContain("30명");
    expect(a.facts.length).toBeGreaterThan(0);
  });

  it("문장이 다 걸러지면 empty, 남으면 ok. 프롬프트에는 근거 목록만 간다", async () => {
    const empty = await writeAnalysis(input(48), DEFAULT_THRESHOLDS, async () => '{"sentences":[{"text":"좋았어요.","facts":["map_open"]}]}', "t");
    expect(empty).toMatchObject({ status: "empty", dropped: 1 });
    const write = vi.fn<(prompt: string) => Promise<string>>(async () => '{"sentences":[{"text":"지도를 연 사람은 48명이에요.","facts":["map_open"]}]}');
    const ok = await writeAnalysis(input(48), DEFAULT_THRESHOLDS, write, "t");
    expect(ok).toMatchObject({ status: "ok", sentences: [{ text: "지도를 연 사람은 48명이에요." }] });
    const prompt = JSON.parse(write.mock.calls[0][0]);
    expect(Object.keys(prompt)).toEqual(["fair", "facts"]);
  });

  it("시스템 프롬프트가 근거 밖 숫자와 전시를 막는다", () => {
    expect(ANALYSIS_SYSTEM).toContain("근거 목록 밖의 숫자");
    expect(ANALYSIS_SYSTEM).toContain("'전시'라는 말을 쓰지 않는다");
  });
});
