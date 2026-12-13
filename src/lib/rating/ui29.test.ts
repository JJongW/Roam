import { beforeEach, describe, expect, it } from "vitest";
import {
  daysAfterEnd,
  readRateState,
  swipeDeck,
  updateRateState,
  visitedHere,
  withPickMemo,
  withVerdict,
} from "./ui29";

// Node 25의 내장 localStorage가 jsdom 것을 가려 clear가 없다(fair-entry.test.ts도 같은 이유로 깨진다). 메모리 저장소로 바꿔 둔다.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
Object.defineProperty(window, "localStorage", { value: memoryStorage(), configurable: true });


const booths = [
  { id: "a", kind: "exhibitor" },
  { id: "b", kind: "exhibitor" },
  { id: "c", kind: "exhibitor" },
  { id: "d", kind: "exhibitor" },
  { id: "wc", kind: "facility" },
];
const rec = {
  a: { visited: true, visitedAt: "2026-11-09T05:00:00Z" },
  b: { visited: true, visitedAt: "2026-11-09T03:00:00Z" },
  c: { visited: true, verdict: "good" as const, visitedAt: "2026-11-09T04:00:00Z" },
  d: { heart: true },
  wc: { visited: true },
};

describe("UI 29 평가 경험", () => {
  beforeEach(() => window.localStorage.clear());

  it("E5 목록은 다녀온 곳만(하트만 남긴 곳과 편의시설은 빼고), 먼저 다녀온 순", () => {
    expect(visitedHere(booths, rec).map((b) => b.id)).toEqual(["b", "c", "a"]);
  });

  it("E3는 평가 없고 전에 넘기지 않은 곳만", () => {
    expect(swipeDeck(booths, rec, new Set()).map((b) => b.id)).toEqual(["b", "a"]);
    expect(swipeDeck(booths, rec, new Set(["b"])).map((b) => b.id)).toEqual(["a"]);
  });

  it("꼽기는 verdict=좋았어요(이미 좋았어요여도 풀리지 않음), 다녀온 기록은 그대로", () => {
    expect(withVerdict(rec.c, "good")).toMatchObject({ verdict: "good", visited: true });
    expect(withVerdict(rec.a, "bad")).toMatchObject({ verdict: "bad", visitedAt: rec.a.visitedAt });
  });

  it("한 줄 메모는 빈 칸이면 그대로, 있던 메모는 지우지 않고 아래에 붙인다", () => {
    expect(withPickMemo({ memo: "원래" }, "  ").memo).toBe("원래");
    expect(withPickMemo(undefined, "좋았던 점").memo).toBe("좋았던 점");
    expect(withPickMemo({ memo: "원래" }, "새 줄").memo).toBe("원래\n새 줄");
  });

  it("넘긴 곳과 꼽은 곳은 이 브라우저에 박람회마다 남는다", () => {
    expect(readRateState("x")).toEqual({ passed: [], pickedId: null, heartAsked: false });
    updateRateState("x", (s) => ({ ...s, passed: ["a"], pickedId: "b", heartAsked: true }));
    expect(readRateState("x")).toEqual({ passed: ["a"], pickedId: "b", heartAsked: true });
    expect(readRateState("y").passed).toEqual([]);
  });

  it("끝난 날부터 며칠(W-25)", () => {
    expect(daysAfterEnd("2026-11-09", "2026-11-12")).toBe(3);
    expect(daysAfterEnd("2026-11-09T00:00:00+09:00", "2026-11-09")).toBe(0);
  });
});
