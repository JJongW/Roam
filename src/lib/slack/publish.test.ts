import { describe, expect, it } from "vitest";
import { createSlackClient } from "./client";
import { createFailureReporter, failureCode, failureKey, failureText, FAILURE_KIND } from "./failure";
import { canNotify, createRecordedSlack } from "./publish";
import { createMemorySlackRecordStore, type SlackRecordStore } from "./records";

const ENV = {
  SLACK_OWL_BOT_TOKEN: "xoxb-o",
  SLACK_OWL_CHANNEL: "C0OWL0001",
  SLACK_BEAVER_BOT_TOKEN: "xoxb-b",
  SLACK_BEAVER_CHANNEL: "C0BEAVER1",
};
// 2026-12-22 09:00 KST
const NOW = Date.parse("2026-12-22T00:00:00Z");

type Call = { method: string; body: Record<string, unknown> };
function fakeSlack(responses: Record<string, unknown[]>) {
  const calls: Call[] = [];
  let n = 0;
  const f = (async (u: string, init: RequestInit) => {
    const method = new URL(u).pathname.replace("/api/", "");
    const body = init.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method, body });
    const queued = responses[method]?.shift();
    const next = queued ?? (method === "chat.postMessage" ? { ok: true, channel: body.channel, ts: `${100 + ++n}.0` } : { ok: true });
    return new Response(JSON.stringify(next), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

function setup(opts: { responses?: Record<string, unknown[]>; store?: SlackRecordStore; now?: number } = {}) {
  const { f, calls } = fakeSlack(opts.responses ?? {});
  const mem = createMemorySlackRecordStore();
  const store = opts.store ?? mem;
  const hasIcon = () => false;
  const owl = createSlackClient({ bot: "owl", env: ENV, fetch: f, hasIcon });
  const beaver = createSlackClient({ bot: "beaver", env: ENV, fetch: f, hasIcon });
  const logs: string[] = [];
  const log = (m: string) => void logs.push(m);
  const nowMs = () => opts.now ?? NOW;
  const reportFailure = createFailureReporter({ beaver, store, nowMs, log });
  const slack = createRecordedSlack({ client: owl, store, reportFailure, nowMs, log });
  return { slack, calls, mem, logs };
}

describe("같은 대상은 원래 메시지를 고친다(upsert)", () => {
  it("처음엔 보내고, 다음엔 chat.update로 고치고, 이력은 스레드에 단다", async () => {
    const { slack, calls, mem } = setup();
    const t = { kind: "owl-alert", targetKey: "fair-1" };
    expect(await slack.upsert(t, { text: "지도 연 사람 0", threadNote: "09:00 처음" })).toEqual({ mode: "posted", channel: "C0OWL0001", ts: "101.0" });
    expect(await slack.upsert(t, { text: "지도 연 사람 3", threadNote: "12:00 3으로" })).toEqual({ mode: "updated", channel: "C0OWL0001", ts: "101.0" });
    expect(calls.map((c) => c.method)).toEqual(["chat.postMessage", "chat.postMessage", "chat.update", "chat.postMessage"]);
    expect(calls[1].body).toMatchObject({ thread_ts: "101.0", text: "09:00 처음" });
    expect(calls[2].body).toMatchObject({ channel: "C0OWL0001", ts: "101.0", text: "지도 연 사람 3" });
    expect(calls[3].body).toMatchObject({ thread_ts: "101.0", text: "12:00 3으로" });
    const row = await mem.getMessage({ bot: "owl", ...t });
    expect(row).toMatchObject({ ts: "101.0", notifyDay: "2026-12-22", notifyCount: 2, closedAt: null });
    expect(mem.logs.map((l) => `${l.action}:${l.ok}`)).toEqual(["post:true", "thread:true", "update:true", "thread:true"]);
  });

  it("원래 메시지가 지워졌으면 새로 보내고 표를 덮는다", async () => {
    const { slack, calls, mem } = setup({ responses: { "chat.update": [{ ok: false, error: "message_not_found" }] } });
    const t = { kind: "k", targetKey: "x" };
    await slack.upsert(t, { text: "하나" });
    expect(await slack.upsert(t, { text: "둘" })).toEqual({ mode: "posted", channel: "C0OWL0001", ts: "102.0" });
    expect(calls.map((c) => c.method)).toEqual(["chat.postMessage", "chat.update", "chat.postMessage"]);
    expect((await mem.getMessage({ bot: "owl", ...t }))?.ts).toBe("102.0");
  });

  it("닫은 대상은 다음 변화 때 새 메시지로 시작한다", async () => {
    const { slack, mem } = setup();
    const t = { kind: "beaver-item", targetKey: "articles" };
    await slack.upsert(t, { text: "승인 대기 1건" });
    expect(await slack.close(t, { text: "승인 대기 해소됨" })).toBe(true);
    expect((await mem.getMessage({ bot: "owl", ...t }))?.closedAt).not.toBeNull();
    expect(await slack.close(t)).toBe(false);
    expect((await slack.upsert(t, { text: "승인 대기 1건" })).mode).toBe("posted");
  });

  it("notify: false는 알림 횟수를 올리지 않는다", async () => {
    const { slack, mem } = setup();
    const t = { kind: "k", targetKey: "quiet" };
    await slack.upsert(t, { text: "1" });
    await slack.upsert(t, { text: "2", notify: false });
    expect((await mem.getMessage({ bot: "owl", ...t }))?.notifyCount).toBe(1);
    expect(await slack.mayNotify(t)).toBe(true);
    await slack.upsert(t, { text: "3" });
    expect(await slack.mayNotify(t)).toBe(false);
  });
});

describe("기록이 막혀도 보내기는 간다", () => {
  const broken: SlackRecordStore = {
    getMessage: async () => {
      throw new Error("exceed_egress_quota");
    },
    saveMessage: async () => {
      throw new Error("exceed_egress_quota");
    },
    closeMessage: async () => {
      throw new Error("exceed_egress_quota");
    },
    appendLog: async () => {
      throw new Error("exceed_egress_quota");
    },
  };

  it("표를 못 읽으면 새로 보내고, 기록 실패는 로그로만 남긴다", async () => {
    const { slack, calls, logs } = setup({ store: broken });
    expect((await slack.upsert({ kind: "k", targetKey: "x" }, { text: "보고" })).mode).toBe("posted");
    expect(calls.map((c) => c.method)).toEqual(["chat.postMessage"]);
    expect(logs.some((l) => l.includes("메시지 표 읽기 실패"))).toBe(true);
    expect(logs.some((l) => l.includes("보낸 기록 쓰기 실패"))).toBe(true);
  });
});

describe("실패는 점검비버 채널에 알리고 같은 실패는 묶는다", () => {
  it("보내기 실패를 기록하고 #어드민에 한 번 알린 뒤, 같은 날 같은 실패는 그 메시지를 고친다", async () => {
    const { slack, calls, mem } = setup({
      responses: { "chat.postMessage": [{ ok: false, error: "not_in_channel" }, { ok: true, channel: "C0BEAVER1", ts: "900.0" }, { ok: false, error: "not_in_channel" }] },
    });
    await expect(slack.post({ text: "보고" })).rejects.toThrow("not_in_channel");
    await expect(slack.post({ text: "보고" })).rejects.toThrow("not_in_channel");
    expect(calls.map((c) => `${c.method}:${c.body.channel}`)).toEqual([
      "chat.postMessage:C0OWL0001",
      "chat.postMessage:C0BEAVER1",
      "chat.postMessage:C0OWL0001",
      "chat.update:C0BEAVER1",
    ]);
    expect(String(calls[1].body.text)).toBe("지표부엉이: #지표에 보내지 못했어요.\n이유: not_in_channel\n시각: 12월 22일 09:00");
    expect(String(calls[3].body.text)).toContain("오늘 같은 실패 2번, 마지막 12월 22일 09:00");
    expect(mem.logs.filter((l) => l.bot === "owl" && l.action === "fail")).toHaveLength(2);
    const row = await mem.getMessage({ bot: "beaver", kind: FAILURE_KIND, targetKey: "owl:post:not_in_channel" });
    expect(row).toMatchObject({ ts: "900.0", notifyCount: 2 });
  });

  it("날이 바뀌면 새 메시지로 알린다", async () => {
    const store = createMemorySlackRecordStore();
    const first = setup({ store, responses: { "chat.postMessage": [{ ok: false, error: "x_err" }] } });
    await expect(first.slack.post({ text: "a" })).rejects.toThrow();
    const next = setup({ store, now: NOW + 24 * 3600_000, responses: { "chat.postMessage": [{ ok: false, error: "x_err" }] } });
    await expect(next.slack.post({ text: "a" })).rejects.toThrow();
    expect(next.calls.map((c) => c.method)).toEqual(["chat.postMessage", "chat.postMessage"]);
  });

  it("점검비버 토큰이 없으면 로그만 남긴다", async () => {
    const logs: string[] = [];
    const report = createFailureReporter({ beaver: null, store: null, log: (m) => void logs.push(m) });
    await report({ bot: "tokki", what: "x", step: "post", error: new Error("boom") });
    expect(logs).toEqual(["[slack] 봇 실패"]);
  });

  it("실패 코드와 열쇠: 슬랙 코드는 그대로, 그 밖은 숫자를 걷어 묶는다", () => {
    expect(failureCode(new Error("timeout after 3000ms\nstack"))).toBe("timeout after #ms");
    expect(failureKey({ bot: "owl", step: "report", error: new Error("row 12 failed") })).toBe("owl:report:row # failed");
    expect(failureText({ bot: "tokki", what: "알림을 만들지 못했어요.", step: "job", error: new Error("DB 막힘") }, 1, NOW)).toBe(
      "달력토끼: 알림을 만들지 못했어요.\n이유: DB 막힘\n시각: 12월 22일 09:00",
    );
  });
});

describe("하루 알림 상한", () => {
  it("같은 날 두 번까지", () => {
    expect(canNotify(null, "2026-12-22")).toBe(true);
    expect(canNotify({ notifyDay: "2026-12-21", notifyCount: 5 }, "2026-12-22")).toBe(true);
    expect(canNotify({ notifyDay: "2026-12-22", notifyCount: 1 }, "2026-12-22")).toBe(true);
    expect(canNotify({ notifyDay: "2026-12-22", notifyCount: 2 }, "2026-12-22")).toBe(false);
  });
});

describe("dry-run", () => {
  it("dry-run 클라이언트는 기록하지 않는다", async () => {
    const mem = createMemorySlackRecordStore();
    const client = createSlackClient({ bot: "owl", dryRun: true, log: () => {}, hasIcon: () => false });
    const slack = createRecordedSlack({ client, store: mem, log: () => {} });
    await slack.upsert({ kind: "k", targetKey: "x" }, { text: "a" });
    expect(mem.messages.size).toBe(0);
    expect(mem.logs).toEqual([]);
  });
});
