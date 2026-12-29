import { describe, expect, it } from "vitest";
import {
  actionFlags,
  applyContactResult,
  BOARD_STATUS_LABEL,
  boardStatus,
  buildRow,
  channelsOf,
  daysBetween,
  emailFromMailto,
  filterRows,
  funnel,
  handleCandidates,
  normalizeXHandle,
  partialReason,
  sortRows,
  STATUS_ORDER,
  statusKey,
  statusOfKey,
  type BoardSource,
} from "./board";
import { ANSWERED_STATUSES } from "./contact";
import { emptyView, type ContactView } from "./contact-actions";

const T = "2026-11-17";
let n = 0;
function src(o: Partial<Omit<BoardSource, "view">> & { view?: Partial<ContactView> | null } = {}): BoardSource {
  n++;
  const { view, ...rest } = o;
  return {
    ref: { participantId: `p${n}`, exhibitorId: `e${n}`, boothId: null },
    name: `브랜드${n}`,
    code: null,
    view: view === null || view === undefined ? null : { ...emptyView(), ...view },
    writable: true,
    logs: [],
    handles: [],
    ...rest,
  };
}

describe("할 일 판단", () => {
  it("보낸 지 7일을 넘기면(8일째부터) 답 기다림", () => {
    expect(daysBetween("2026-11-10", T)).toBe(7);
    expect(actionFlags({ status: "sent", sentAt: "2026-11-10" }, [], T)).toEqual([]);
    expect(actionFlags({ status: "sent", sentAt: "2026-11-09" }, [], T)).toEqual(["overdue"]);
    expect(actionFlags({ status: "read", sentAt: "2026-11-01" }, [], T)).toEqual(["overdue"]);
    // 답이 온 곳은 기다림이 아니다
    expect(actionFlags({ status: "granted", sentAt: "2026-11-01" }, [], T)).toEqual([]);
  });
  it("답장 처리 전: 상태가 답장이거나, 보냄인데 마지막 기록이 받은 연락", () => {
    expect(actionFlags({ status: "replied", sentAt: T }, [], T)).toEqual(["reply-unprocessed"]);
    const inbound = [{ direction: "inbound" as const, kind: "message" as const, occurredAt: "2026-11-16T00:00:00Z" }];
    expect(actionFlags({ status: "sent", sentAt: "2026-11-16" }, inbound, T)).toEqual(["reply-unprocessed"]);
    expect(actionFlags({ status: "granted", sentAt: "2026-11-16" }, inbound, T)).toEqual([]);
  });
  it("답장 상태라도 우리가 마지막으로 보냈으면 답할 차례가 아니라 허락 고르기 전(2026-12-28 Ted)", () => {
    const inbound = { direction: "inbound" as const, kind: "message" as const, occurredAt: "2026-11-15T00:00:00Z" };
    const outbound = { direction: "outbound" as const, kind: "message" as const, occurredAt: "2026-11-16T00:00:00Z" };
    const memo = { direction: "internal" as const, kind: "other" as const, occurredAt: "2026-11-16T00:00:00Z" };
    const ack = { direction: "inbound" as const, kind: "thanks" as const, occurredAt: "2026-11-16T02:00:00Z" };
    expect(actionFlags({ status: "replied", sentAt: T }, [inbound], T)).toEqual(["reply-unprocessed"]);
    expect(actionFlags({ status: "replied", sentAt: T }, [inbound, outbound], T)).toEqual(["decision-pending"]);
    // 내부 메모는 답이 아니다
    expect(actionFlags({ status: "replied", sentAt: T }, [inbound, memo], T)).toEqual(["reply-unprocessed"]);
    // 답한 뒤 온 감사 인사(ack)는 차례를 되돌리지 않는다
    expect(actionFlags({ status: "replied", sentAt: T }, [inbound, outbound, ack], T)).toEqual(["decision-pending"]);
    // 보냄 상태에서도 내부 메모만으로는 답한 것이 아니다
    expect(actionFlags({ status: "sent", sentAt: "2026-11-16" }, [inbound, memo], T)).toEqual(["reply-unprocessed"]);
  });
  it("다시 보낸 수정 요청은 닫히고, 내려 달라는 요청은 처리함 전까지 열려 있다", () => {
    const edit = { direction: "inbound" as const, kind: "edit-request" as const, occurredAt: "2026-11-15T00:00:00Z" };
    const takedown = { direction: "inbound" as const, kind: "takedown-request" as const, occurredAt: "2026-11-15T00:00:00Z" };
    const resent = { direction: "outbound" as const, kind: "message" as const, occurredAt: "2026-11-16T00:00:00Z" };
    expect(actionFlags({ status: "granted", sentAt: T }, [edit, resent], T)).toEqual([]);
    expect(actionFlags({ status: "granted", sentAt: T }, [takedown, resent], T)).toEqual(["request-open"]);
  });
  it("수정이나 내려 달라는 요청은 처리함 기록 전까지", () => {
    const req = { direction: "inbound" as const, kind: "edit-request" as const, occurredAt: "2026-11-16T00:00:00Z" };
    expect(actionFlags({ status: "granted", sentAt: T }, [req], T)).toEqual(["request-open"]);
    expect(
      actionFlags({ status: "granted", sentAt: T }, [req, { direction: "internal", kind: "edit-request", occurredAt: "2026-11-16T01:00:00Z" }], T),
    ).toEqual([]);
  });
});

describe("줄 만들기", () => {
  it("계정은 브랜드 연락처 > 부스 링크 > 프로필 순, 신뢰도와 함께", () => {
    const a = buildRow(src({ view: { handle: "@mine" }, handles: [{ value: "https://instagram.com/booth", confidence: "official" }] }), T);
    expect([a.handle, a.handleConfidence]).toEqual(["mine", "confirmed"]);
    const b = buildRow(src({ handles: [{ value: null, confidence: "official" }, { value: "@cand", confidence: "candidate" }] }), T);
    expect([b.handle, b.handleConfidence]).toEqual(["cand", "candidate"]);
    const c = buildRow(src({ view: { handle: "a@b.kr" } }), T);
    expect([c.handle, c.email]).toEqual([null, "a@b.kr"]);
  });
  it("부스 없는 출전도 줄이 된다(부스 번호는 선택)", () => {
    const r = buildRow(src(), T);
    expect(r).toMatchObject({ code: null, status: "not-sent", writable: true, daysSinceSent: null });
  });
});

describe("깔때기 숫자", () => {
  it("상태별 개수, 할 일, 계정 모름, 저장 못 하는 줄", () => {
    const rows = [
      buildRow(src({ view: { status: "sent", sentAt: "2026-11-01" }, handles: [{ value: "@a", confidence: "official" }] }), T),
      buildRow(src({ view: { status: "granted", sentAt: "2026-11-01" } }), T),
      buildRow(src({ view: null, writable: false }), T),
      buildRow(src({ view: { status: "replied", sentAt: T } }), T),
    ];
    const f = funnel(rows);
    expect(f.total).toBe(4);
    expect(f.byStatus).toMatchObject({ "not-sent": 1, sent: 1, granted: 1, replied: 1, read: 0 });
    expect(Object.values(f.byStatus).reduce((a, b) => a + b, 0)).toBe(4);
    expect(f.flags).toEqual({ overdue: 1, "reply-unprocessed": 1, "decision-pending": 0, "request-open": 0 });
    expect(f.noHandle).toBe(3);
    expect(f.readOnly).toBe(1);
    // 할 일 있는 브랜드 수는 줄 단위다(표시 합과 다를 수 있다). 관리자 홈 숫자가 이것이다.
    expect(f.todo).toBe(2);
  });

  it("늦은 답은 답이 옴으로 세고, 거절과 답장 처리 전 할 일로는 세지 않는다(2026-12-08 Ted)", () => {
    const inbound = [{ direction: "inbound" as const, kind: "message" as const, summary: "답장 받음", occurredAt: "2026-11-16T00:00:00Z" }];
    const rows = [
      buildRow(src({ view: { status: "late", sentAt: "2026-11-01" }, logs: inbound }), T),
      buildRow(src({ view: { status: "late", sentAt: "2026-11-01" } }), T),
      buildRow(src({ view: { status: "declined", sentAt: "2026-11-01" } }), T),
      buildRow(src({ view: { status: "replied", sentAt: T } }), T),
    ];
    const f = funnel(rows);
    expect(f.byStatus).toMatchObject({ late: 2, declined: 1, replied: 1 });
    expect(f.flags["reply-unprocessed"]).toBe(1);
    expect(f.flags.overdue).toBe(0);
    expect(f.todo).toBe(1);
    const answered = ANSWERED_STATUSES.reduce((n, s) => n + f.byStatus[s], 0);
    expect(answered).toBe(4);
    expect(actionFlags({ status: "late", sentAt: "2026-11-01" }, inbound, T)).toEqual([]);
  });

  it("상태 숫자 키: 1~9 다음 늦은 답은 0, 연락 수단 없음은 키 없음", () => {
    expect(STATUS_ORDER.at(-1)).toBe("late");
    expect(statusKey("not-sent")).toBe("1");
    expect(statusKey("withdrawn")).toBe("9");
    expect(statusKey("late")).toBe("0");
    expect(statusKey("no-channel")).toBeNull();
    expect(statusOfKey("0")).toBe("late");
    expect(statusOfKey("1")).toBe("not-sent");
    expect(statusOfKey("x")).toBeNull();
    expect(BOARD_STATUS_LABEL.late).toBe("늦은 답");
  });

  it("한 브랜드에 표시가 둘이면 할 일은 한 곳으로 센다", () => {
    const row = { ...buildRow(src(), T), flags: ["overdue", "request-open"] as const };
    const f = funnel([{ ...row, flags: [...row.flags] }]);
    expect(f.todo).toBe(1);
    expect(f.flags.overdue + f.flags["request-open"]).toBe(2);
  });
});

describe("거르기와 정렬", () => {
  const rows = [
    buildRow(src({ name: "가나", code: "B-2", view: { status: "sent", sentAt: "2026-11-01" }, handles: [{ value: "@gana", confidence: "high" }] }), T),
    buildRow(src({ name: "다라", code: "A-10", view: { status: "granted", sentAt: "2026-11-15" } }), T),
    buildRow(src({ name: "마바", code: null }), T),
    buildRow(src({ name: "사아", code: "A-2", view: { status: "sent", sentAt: "2026-11-16" } }), T),
  ];
  it("상태, 계정 유무, 신뢰도, 할 일, 이름", () => {
    expect(filterRows(rows, { statuses: ["sent"] }).map((r) => r.name)).toEqual(["가나", "사아"]);
    expect(filterRows(rows, { hasHandle: true }).map((r) => r.name)).toEqual(["가나"]);
    expect(filterRows(rows, { confidence: "none" })).toHaveLength(3);
    expect(filterRows(rows, { confidence: "high" }).map((r) => r.name)).toEqual(["가나"]);
    expect(filterRows(rows, { flag: "overdue" }).map((r) => r.name)).toEqual(["가나"]);
    expect(filterRows(rows, { q: "GANA" }).map((r) => r.name)).toEqual(["가나"]);
    expect(filterRows(rows, { q: "a-1" }).map((r) => r.name)).toEqual(["다라"]);
  });
  it("부스 번호순은 숫자로, 부스 없는 줄은 뒤로. 보낸 지 오래된 순", () => {
    expect(sortRows(rows, "code").map((r) => r.code)).toEqual(["A-2", "A-10", "B-2", null]);
    expect(sortRows(rows, "days").map((r) => r.name)).toEqual(["가나", "다라", "사아", "마바"]);
  });
});

describe("저장 결과 반영", () => {
  it("상태, 날짜, 할 일을 다시 계산한다", () => {
    const row = buildRow(src({ view: { status: "sent", sentAt: "2026-11-01" } }), T);
    expect(row.flags).toEqual(["overdue"]);
    const next = applyContactResult(
      row,
      { ...emptyView(), status: "granted", sentAt: "2026-11-01", allowedUse: ["tag"] },
      { direction: "inbound", kind: "permission", summary: "상태 바꿈: 보냄 → 허락", occurredAt: "2026-11-17T01:00:00Z" },
      T,
    );
    expect(next).toMatchObject({ status: "granted", flags: [], allowedUse: ["tag"], lastLog: { summary: "상태 바꿈: 보냄 → 허락" } });
  });
});

describe("인스타 계정 후보 순서(handleCandidates)", () => {
  it("브랜드 계정이 부스 계정보다 먼저예요", () => {
    const row = buildRow(
      src({ handles: handleCandidates({ profile: null, brandOfficial: "https://instagram.com/brand_ig", booth: "https://instagram.com/booth_ig" }) }),
      T,
    );
    expect(row.handle).toBe("brand_ig");
  });

  it("브랜드 프로필 links 칸이 공식 링크보다 먼저이고, 브랜드 쪽이 비면 부스로 내려가요", () => {
    const withProfile = handleCandidates({ profile: { url: "@from_profile", confidence: "high" }, brandOfficial: "@official", booth: "@booth" });
    expect(buildRow(src({ handles: withProfile }), T)).toMatchObject({ handle: "from_profile", handleConfidence: "high" });
    const onlyBooth = handleCandidates({ profile: null, brandOfficial: null, booth: "@booth" });
    expect(buildRow(src({ handles: onlyBooth }), T).handle).toBe("booth");
  });

  it("연락에 실제로 쓴 계정은 그보다도 먼저예요", () => {
    const h = handleCandidates({ profile: null, brandOfficial: "@official", booth: "@booth" });
    expect(buildRow(src({ view: { handle: "@used" }, handles: h }), T)).toMatchObject({ handle: "used", handleConfidence: "confirmed" });
  });
});

describe("partialReason", () => {
  it("일부 허락이 아니면 이유를 적지 않는다", () => {
    expect(partialReason("granted", {}, [])).toBeNull();
    expect(partialReason("sent", {}, [])).toBeNull();
  });
  it("사진과 소개 글이 다 빠졌으면 둘 다 적는다", () => {
    expect(partialReason("partial", { "reply-received": "2026-11-25" }, [])).toBe("사진 아직, 소개 글 아직");
  });
  it("사진은 받았고 글만 남았으면 글만 적는다", () => {
    expect(partialReason("partial", { "image-received": "2026-11-25" }, [])).toBe("소개 글 아직");
  });
  it("계정 사진을 써도 되면 사진은 빠진 것으로 보지 않는다", () => {
    expect(partialReason("partial", { "text-received": "2026-11-25" }, ["account-photo"])).toBe("허락 범위 확인");
  });
  it("사진 칩 없이 글 사용만 있으면 글로만 소개한다고 적는다", () => {
    expect(partialReason("partial", { "text-received": "2026-11-25" }, ["text"])).toBe("사진 없이 글로만 소개");
  });
});

describe("안 보냄과 연락 수단 없음 나누기(2026-11-28)", () => {
  it("안 보냄인데 인스타, 메일, X, 기타 어느 것도 없으면 연락 수단 없음", () => {
    expect(boardStatus(buildRow(src(), T))).toBe("no-channel");
    expect(boardStatus(buildRow(src({ handles: [{ value: "@a", confidence: "official" }] }), T))).toBe("not-sent");
    expect(boardStatus(buildRow(src({ view: { handle: "a@b.kr" } }), T))).toBe("not-sent");
    expect(boardStatus(buildRow(src({ profileX: "https://x.com/Brand_X" }), T))).toBe("not-sent");
    expect(boardStatus(buildRow(src({ profileEmail: "hi@brand.kr" }), T))).toBe("not-sent");
    expect(boardStatus(buildRow(src({ view: { handle: "pf.kakao.com/_abc", channel: "other" } }), T))).toBe("not-sent");
  });
  it("저장 상태는 그대로이고, 보낸 뒤 상태는 수단이 없어도 그대로 보인다", () => {
    const r = buildRow(src(), T);
    expect(r.status).toBe("not-sent");
    expect(boardStatus(buildRow(src({ view: { status: "sent", sentAt: T } }), T))).toBe("sent");
  });
  it("무엇으로 보낼지: 인스타 → 메일 → X → 기타 순", () => {
    const r = buildRow(
      src({ view: { handle: "a@b.kr" }, handles: [{ value: "@ig", confidence: "official" }], profileX: "@xx" }),
      T,
    );
    expect(channelsOf(r)).toEqual(["instagram", "email", "x"]);
    expect([r.handle, r.email, r.x]).toEqual(["ig", "a@b.kr", "xx"]);
  });
  it("개수는 안 보냄과 연락 수단 없음을 나눠 세고, 합은 저장값 안 보냄과 같다", () => {
    const rows = [
      buildRow(src(), T),
      buildRow(src(), T),
      buildRow(src({ handles: [{ value: "@a", confidence: "official" }] }), T),
      buildRow(src({ view: { status: "sent", sentAt: T } }), T),
    ];
    const f = funnel(rows);
    expect(f.byBoardStatus).toMatchObject({ "not-sent": 1, "no-channel": 2, sent: 1 });
    expect(f.byBoardStatus["not-sent"] + f.byBoardStatus["no-channel"]).toBe(f.byStatus["not-sent"]);
    expect(filterRows(rows, { statuses: ["no-channel"] })).toHaveLength(2);
    expect(filterRows(rows, { statuses: ["not-sent"] })).toHaveLength(1);
  });
  it("연락처를 확정하면(저장 결과 반영) 바로 안 보냄으로 돌아간다", () => {
    const row = buildRow(src(), T);
    expect(boardStatus(row)).toBe("no-channel");
    const ig = applyContactResult(row, { ...emptyView(), handle: "@found", channel: "instagram" }, null, T);
    expect(boardStatus(ig)).toBe("not-sent");
    const mail = applyContactResult(row, { ...emptyView(), handle: "hi@b.kr", channel: "email" }, null, T);
    expect([boardStatus(mail), mail.email]).toEqual(["not-sent", "hi@b.kr"]);
  });
  it("X 계정과 mailto 모양 읽기", () => {
    expect(normalizeXHandle("https://twitter.com/Abc_1?s=20")).toBe("abc_1");
    expect(normalizeXHandle("x.com/abc")).toBe("abc");
    expect(normalizeXHandle("@abc")).toBe("abc");
    expect(normalizeXHandle("https://x.com/intent/follow")).toBeNull();
    expect(normalizeXHandle("https://box.com/abc")).toBeNull();
    expect(emailFromMailto("mailto:hi%40b.kr?subject=x")).toBe("hi@b.kr");
    expect(emailFromMailto("https://b.kr")).toBeNull();
  });
});

describe("보드 상태 이름", () => {
  it("sent는 답 기다림, 화면에서 계산하는 상태는 연락 수단 없음", () => {
    expect(BOARD_STATUS_LABEL.sent).toBe("답 기다림");
    expect(BOARD_STATUS_LABEL["no-channel"]).toBe("연락 수단 없음");
    expect(BOARD_STATUS_LABEL["not-sent"]).toBe("아직 안 보냄");
  });
});

describe("허락 고르기 전(decision-pending, 2026-12-28 Ted)", () => {
  it("현황판 할 일에는 세지만 우편펭귄 답 안 한 연락에는 넣지 않는다", async () => {
    const { pickUnanswered } = await import("@/lib/penguin/pick");
    const logs = [
      { direction: "inbound" as const, kind: "message" as const, summary: "답장 받음", occurredAt: "2026-11-15T00:00:00Z" },
      { direction: "outbound" as const, kind: "message" as const, summary: "답장 보냄", occurredAt: "2026-11-16T00:00:00Z" },
    ];
    const answered = buildRow(src({ view: { status: "replied", sentAt: T }, logs }), T);
    const waiting = buildRow(src({ view: { status: "replied", sentAt: T }, logs: logs.slice(0, 1) }), T);
    expect(answered.flags).toEqual(["decision-pending"]);
    const f = funnel([answered, waiting]);
    expect(f.flags).toMatchObject({ "decision-pending": 1, "reply-unprocessed": 1 });
    expect(f.todo).toBe(2);
    expect(filterRows([answered, waiting], { flag: "decision-pending" })).toEqual([answered]);
    const fair = { id: "f", name: "박람회", startDate: "2026-11-20" };
    const picked = pickUnanswered([answered, waiting].map((row) => ({ exhibition: fair, row })));
    expect(picked.map((p) => p.participantId)).toEqual([waiting.ref.participantId]);
  });
});
