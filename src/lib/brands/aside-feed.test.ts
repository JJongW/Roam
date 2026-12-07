import { describe, expect, it } from "vitest";
import type { LogItem } from "@/lib/brands/outreach-store";
import type { PenguinDraft } from "@/lib/penguin/store";
import { asideRequests, openRequestCount, penguinStatusUndo, statusChangeNote } from "./aside-feed";

const log = (id: string, summary: string, actor: string | null, occurredAt: string): LogItem => ({
  id,
  participantId: "pt",
  direction: "internal",
  kind: "other",
  channel: null,
  summary,
  actor,
  occurredAt,
});

describe("penguinStatusUndo — 우편펭귄 상태 바꾸기 되돌리기 하나", () => {
  it("펭귄이 그때 새로 켠 연락 받음 체크도 같이 끈다", () => {
    expect(penguinStatusUndo("granted", [log("a", "상태 바꿈: 보냄 → 허락, 연락 받음 체크도 켬", "penguin:U1", "2026-12-07T08:00:00Z")])).toEqual({
      logId: "a",
      from: "sent",
      to: "granted",
      replyCheckOff: true,
    });
  });
  it("사람이 슬랙에서 친 명령은 되돌리기를 달지 않고 슬랙에서 바꿈으로 보인다", () => {
    const l = log("a", "상태 바꿈: 답장 → 허락", "slack:U1", "2026-12-07T08:00:00Z");
    expect(penguinStatusUndo("granted", [l])).toBeNull();
    expect(statusChangeNote(l)).toBe("슬랙에서 바꿈");
    expect(statusChangeNote({ ...l, actor: "penguin:U1" })).toBe("우편펭귄이 묻지 않고 바꿨어요");
    expect(statusChangeNote({ ...l, actor: "ted@roam" })).toBeNull();
    expect(statusChangeNote({ ...l, summary: "메모", actor: "penguin:U1" })).toBeNull();
  });
  it("가장 최근 상태 바꾸기가 펭귄 것이고 지금 상태가 그대로면 이전 상태로", () => {
    const logs = [
      log("a", "상태 바꿈: 답장 → 허락", "penguin:U1", "2026-12-07T08:00:00Z"),
      log("b", "메모", "ted@roam", "2026-12-07T09:00:00Z"),
    ];
    expect(penguinStatusUndo("granted", logs)).toEqual({
      logId: "a",
      from: "replied",
      to: "granted",
      replyCheckOff: false,
    });
  });
  it("관리자가 그 뒤에 상태를 바꿨거나 되돌렸으면 없다", () => {
    const logs = [
      log("a", "상태 바꿈: 답장 → 허락", "penguin:U1", "2026-12-07T08:00:00Z"),
      log("b", "상태 바꿈: 허락 → 답장", "ted@roam", "2026-12-07T09:00:00Z"),
    ];
    expect(penguinStatusUndo("replied", logs)).toBeNull();
  });
  it("지금 상태가 펭귄이 바꾼 상태와 다르면 없다", () => {
    expect(penguinStatusUndo("declined", [log("a", "상태 바꿈: 답장 → 허락", "penguin:U1", "2026-12-07T08:00:00Z")])).toBeNull();
  });
  it("아직 안 보냄처럼 띄어 쓴 이름도 읽는다", () => {
    expect(penguinStatusUndo("sent", [log("a", "상태 바꿈: 아직 안 보냄 → 보냄", "penguin:U1", "2026-12-07T08:00:00Z")])).toMatchObject({
      from: "not-sent",
    });
  });
});

describe("asideRequests", () => {
  const d = (id: string, status: PenguinDraft["status"], createdAt: string) => ({ id, status, createdAt }) as PenguinDraft;
  it("열린 요청이 먼저, 버린 초안은 뺀다", () => {
    const xs = [
      d("1", "sent", "2026-12-07T09:00:00Z"),
      d("2", "handed", "2026-12-06T09:00:00Z"),
      d("3", "discarded", "2026-12-07T10:00:00Z"),
    ];
    expect(asideRequests(xs).map((x) => x.id)).toEqual(["2", "1"]);
    expect(openRequestCount(xs)).toBe(1);
  });
});
