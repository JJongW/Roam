import { describe, expect, it } from "vitest";
import { changedHandoffRows } from "./handoff";
import {
  ackLine,
  dueSlot,
  parseChamsaeState,
  readSince,
  rememberSent,
  newsDateLabel,
  wasAcknowledged,
  EMPTY_CHAMSAE_STATE,
  SENT_KEEP,
  type ChamsaeState,
} from "./state";

const at = (kst: string) => Date.parse(`${kst}+09:00`);
const st = (over: Partial<ChamsaeState>): ChamsaeState => ({ ...EMPTY_CHAMSAE_STATE, sent: [], ...over });

describe("하루 한 번 회차", () => {
  it("21시에 그날 회차, 끝냈으면 다시 안 돈다", () => {
    expect(dueSlot(st({ lastSlot: "2026-12-01" }), at("2026-12-02T21:00:05"))).toBe("2026-12-02");
    expect(dueSlot(st({ lastSlot: "2026-12-02" }), at("2026-12-02T23:00:00"))).toBeNull();
    // 21시 전에 다시 깨도 어제 회차는 이미 끝냈다.
    expect(dueSlot(st({ lastSlot: "2026-12-01" }), at("2026-12-02T10:00:00"))).toBeNull();
  });

  it("잠들어 놓쳤으면 깨어난 뒤 한 번 돈다", () => {
    const s = st({ lastSlot: "2026-11-28" });
    expect(dueSlot(s, at("2026-12-03T08:00:00"))).toBe("2026-12-02");
  });

  it("처음이면 가장 최근 회차, 하루치만 읽는다", () => {
    const now = at("2026-12-02T21:00:00");
    expect(dueSlot(st({}), now)).toBe("2026-12-02");
    expect(readSince(st({}), now)).toBe("2026-12-01T12:00:00.000Z");
    expect(readSince(st({ since: "2026-11-30T12:00:00.000Z" }), now)).toBe("2026-11-30T12:00:00.000Z");
    expect(readSince(st({}), now, "2026-12-01")).toBe("2026-11-30T15:00:00.000Z");
  });
});

describe("제목 날짜 = 실린 항목의 실제 날짜(KST)", () => {
  it("12-02 14:33 첫 실행: 회차는 12-01이어도 항목이 전부 12/2 머지면 \"12월 2일\"", () => {
    const now = at("2026-12-02T14:33:00");
    expect(dueSlot(st({}), now)).toBe("2026-12-01");
    expect(newsDateLabel(["2026-12-02T01:10:00Z", "2026-12-02T04:20:00Z"], now)).toBe("12월 2일");
  });

  it("KST 날짜로 센다(UTC로는 12/1이어도 KST 12/2)", () => {
    expect(newsDateLabel(["2026-12-01T15:30:00Z"], at("2026-12-02T21:00:00"))).toBe("12월 2일");
  });

  it("여러 날이면 처음~끝, 순서는 상관없다", () => {
    const now = at("2026-12-03T08:00:00");
    expect(newsDateLabel(["2026-12-02T03:00:00Z", "2026-11-29T03:00:00Z", "2026-12-01T03:00:00Z"], now)).toBe("11월 29일~12월 2일");
  });

  it("시각 있는 항목이 없으면(인계 현황 줄만) 지금의 KST 날짜", () => {
    expect(newsDateLabel([], at("2026-12-02T21:00:00"))).toBe("12월 2일");
    expect(newsDateLabel(["?"], at("2026-12-02T21:00:00"))).toBe("12월 2일");
  });
});

describe("지난 소식 확인", () => {
  const parent = (reactions: { name: string; users: string[]; count: number }[] = []) => ({ ts: "100.1", bot_id: "B1", text: "소식", reactions });

  it("반응이나 사람 답장이 있으면 확인함", () => {
    expect(wasAcknowledged([parent([{ name: "eyes", users: ["U2"], count: 1 }])], "100.1", [])).toBe(true);
    expect(wasAcknowledged([parent(), { ts: "100.2", user: "U2", text: "봤어요" }], "100.1", [])).toBe(true);
    expect(wasAcknowledged([parent()], "100.1", [])).toBe(false);
  });

  it("동업자를 정했으면 그 사람만 센다", () => {
    const msgs = [parent([{ name: "eyes", users: ["UTED"], count: 1 }]), { ts: "100.2", user: "UTED", text: "메모" }];
    expect(wasAcknowledged(msgs, "100.1", ["UPARTNER"])).toBe(false);
    expect(wasAcknowledged([...msgs, { ts: "100.3", user: "UPARTNER", text: "확인" }], "100.1", ["UPARTNER"])).toBe(true);
  });

  it("봇 답장은 확인이 아니고, 못 읽었으면 줄을 싣지 않는다", () => {
    expect(wasAcknowledged([parent(), { ts: "100.2", user: "U3", bot_id: "B9", text: "x" }], "100.1", [])).toBe(false);
    expect(wasAcknowledged([], "100.1", [])).toBeNull();
    expect(ackLine({ channel: "C1", ts: "100.1", slot: "2026-12-01" }, "2026-12-02", null)).toBeNull();
  });

  it("어제 회차면 어제 소식, 아니면 날짜", () => {
    const last = { channel: "C1", ts: "100.1", slot: "2026-12-01" };
    expect(ackLine(last, "2026-12-02", true)).toBe("어제 소식: 확인함");
    expect(ackLine(last, "2026-12-04", false)).toBe("지난 소식(12/1): 아직");
    expect(ackLine(null, "2026-12-02", true)).toBeNull();
  });
});

describe("상태 파일", () => {
  it("모양이 다르면 빈 상태, 보낸 것은 오래된 것부터 버린다", () => {
    expect(parseChamsaeState({ version: 2 })).toEqual(EMPTY_CHAMSAE_STATE);
    expect(parseChamsaeState({ version: 1, lastSlot: "2026-12-01", since: null, last: { channel: "C", ts: "1" }, sent: ["a", 3] })).toEqual({
      version: 1,
      lastSlot: "2026-12-01",
      since: null,
      last: null,
      sent: ["a"],
    });
    const many = Array.from({ length: SENT_KEEP }, (_, i) => `k${i}`);
    const next = rememberSent(many, ["new", "k5"]);
    expect(next).toHaveLength(SENT_KEEP);
    expect(next.slice(-2)).toEqual(["new", "k5"]);
    expect(next).not.toContain("k0");
  });
});

describe("인계 현황 바뀐 줄", () => {
  const table = (rows: string[]) =>
    ["# 현황", "", "| 섹션 | 결정일 | iOS (상태, PR) | 웹 (상태, PR) |", "|---|---|---|---|", ...rows, "", "끝"].join("\n");

  it("바뀐 칸만, 새 섹션은 새 줄, 그대로인 줄은 없음", () => {
    const before = table(["| UI 1 홈 | 11-12 | 완료, #1 | 없음 |", "| UI 2 지도 | 11-13 | 완료 | 완료 |"]);
    const after = table(["| UI 1 홈 | 11-12 | 완료, #1 | 완료, #255 |", "| UI 2 지도 | 11-13 | 완료 | 완료 |", "| UI 3 줌 | 12-02 | 진행 중 | 없음 |"]);
    expect(changedHandoffRows(before, after)).toEqual(["UI 1 홈: 웹 완료, #255", "UI 3 줌: 새 줄"]);
  });

  it("비교할 옛 파일이 없으면 줄을 쏟지 않는다", () => {
    expect(changedHandoffRows(null, table(["| UI 1 홈 | 11-12 | 완료 | 완료 |"]))).toEqual([]);
  });
});
