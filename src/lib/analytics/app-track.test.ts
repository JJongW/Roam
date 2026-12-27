import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appEventBatchSchema } from "@/lib/schemas";
import { APP_EVENT_NAMES, batchBody, SCREEN } from "./app-track";

describe("웹 이름 붙은 이벤트", () => {
  it("묶음 본문이 수신구 스키마(iOS와 같은 모양)를 통과한다", () => {
    const body = batchBody(
      [
        {
          eventId: "2f1c7c1e-0c1a-4b8e-9b55-1f2a3b4c5d6e",
          name: "heart_add",
          clientTs: new Date().toISOString(),
          screenId: SCREEN.boothCard,
          exhibitionSlug: "sif-2026",
          boothId: "b1",
          props: { surface: "card" },
        },
      ],
      { anonId: "8a1c7c1e-0c1a-4b8e-9b55-1f2a3b4c5d6e", sessionId: "s1" },
    );
    expect(appEventBatchSchema.safeParse(body).success).toBe(true);
  });

  it("이름은 전부 snake_case다", () => {
    for (const n of APP_EVENT_NAMES) expect(n).toMatch(/^[a-z][a-z0-9_]*$/);
  });
});

describe("lenBucket", () => {
  it("iOS LengthBucket과 같은 경계", async () => {
    const { lenBucket } = await import("./app-track");
    expect([0, 1, 5, 6, 20, 21, 100, 101].map(lenBucket)).toEqual([
      "0", "1-5", "1-5", "6-20", "6-20", "21-100", "21-100", "100+",
    ]);
  });
});

describe("보내는 때", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "sendBeacon");
  });

  it("10초 동안 모아서 한 번에 보낸다", async () => {
    const { track, FLUSH_MS } = await import("./app-track");
    expect(FLUSH_MS).toBe(10_000);
    track("heart_add", { screen: SCREEN.boothCard });
    track("heart_remove", { screen: SCREEN.boothCard });
    vi.advanceTimersByTime(9_999);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.events.map((e: { name: string }) => e.name)).toEqual(["heart_add", "heart_remove"]);
    expect(appEventBatchSchema.safeParse(body).success).toBe(true);
  });

  it("탭을 떠나면 기다리지 않고 sendBeacon으로 보낸다", async () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
    const { track } = await import("./app-track");
    track("screen_view", { screen: SCREEN.map });
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, payload] = beacon.mock.calls[0] as unknown as [string, string];
    expect(url).toBe("/api/analytics/events");
    expect(appEventBatchSchema.safeParse(JSON.parse(payload)).success).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("비컨이 거절하면 keepalive fetch로 보낸다", async () => {
    Object.defineProperty(navigator, "sendBeacon", { value: vi.fn(() => false), configurable: true });
    const { track } = await import("./app-track");
    track("screen_view", { screen: SCREEN.map });
    window.dispatchEvent(new Event("pagehide"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].keepalive).toBe(true);
  });
});
