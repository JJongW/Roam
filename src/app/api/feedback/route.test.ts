// 앱 안 의견 보내기(0091): 검사, 횟수 제한, 표 없음 503, 로그인 계정 붙이기, 원문을 로그에 남기지 않기.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import { feedbackLimiter } from "@/lib/voc/limiter";

const h = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, getUserId: async () => h.userId };
});

import { POST } from "./route";

const post = (body: unknown, ip = "203.0.113.7") =>
  POST(
    new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const base = { entry: "settings", platform: "web", text: "지도에서 내 위치를 찾기 어려웠어요" };

async function rows() {
  const list = await (await getRepository()).listVocFeedback({ limit: 100 });
  if (list === "not-ready") throw new Error("not-ready");
  return list;
}

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  feedbackLimiter.reset();
  h.userId = null;
});
afterEach(() => vi.restoreAllMocks());

describe("POST /api/feedback", () => {
  it("로그인 없이 받고 201 { ok: true }, 앞뒤 공백은 자르고 원문은 그대로", async () => {
    const res = await post({
      ...base,
      text: "  번호로 찾기  어려웠어요\n ",
      appVersion: "1.0.1",
      exhibitionSlug: "newyear-store-2026",
      screen: "UI 7-01",
      deviceId: "dev-1",
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    const [row] = await rows();
    expect(row).toMatchObject({
      source: "app",
      entry: "settings",
      platform: "web",
      text: "번호로 찾기  어려웠어요",
      appVersion: "1.0.1",
      exhibitionSlug: "newyear-store-2026",
      screen: "UI 7-01",
      deviceId: "dev-1",
      userId: null,
      status: "new",
    });
  });

  it("로그인한 분이면 계정 id를 붙인다", async () => {
    h.userId = "user-42";
    expect((await post(base)).status).toBe(201);
    expect((await rows())[0].userId).toBe("user-42");
  });

  it.each([
    ["빈 글", { ...base, text: "   " }, "invalid-text"],
    ["2000자 넘음", { ...base, text: "가".repeat(2001) }, "invalid-text"],
    ["모르는 입구", { ...base, entry: "home" }, "invalid-entry"],
    ["모르는 플랫폼", { ...base, platform: "android" }, "invalid-platform"],
    ["글 없음", { entry: "romi", platform: "ios" }, "invalid-text"],
  ])("%s → 400", async (_n, body, error) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(await rows()).toHaveLength(0);
  });

  it("2000자 딱은 받는다(이모지는 한 글자로 센다)", async () => {
    expect((await post({ ...base, text: "😀".repeat(2000) })).status).toBe(201);
  });

  it("JSON이 아니면 400", async () => {
    const res = await post("{not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad-json" });
  });

  it("같은 IP는 10분에 5번까지, 여섯 번째는 429", async () => {
    for (let i = 0; i < 5; i++) expect((await post(base)).status).toBe(201);
    const res = await post(base);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate-limited" });
    // 다른 IP는 받는다.
    expect((await post(base, "198.51.100.1")).status).toBe(201);
  });

  it("같은 기기는 IP가 바뀌어도 5번까지", async () => {
    for (let i = 0; i < 5; i++) expect((await post({ ...base, deviceId: "dev-9" }, `192.0.2.${i}`)).status).toBe(201);
    expect((await post({ ...base, deviceId: "dev-9" }, "192.0.2.99")).status).toBe(429);
  });

  it("계정이 app_user에 없어 외래 키 오류(23503)가 나면 계정 없이 한 번만 다시 넣는다", async () => {
    h.userId = "bearer-only-user";
    const repo = await getRepository();
    const real = repo.insertVocFeedback.bind(repo);
    const spy = vi
      .spyOn(repo, "insertVocFeedback")
      .mockRejectedValueOnce(new Error("VOC 의견 저장 실패: insert or update violates foreign key constraint (23503)"))
      .mockImplementation(real);
    const res = await post(base);
    expect(res.status).toBe(201);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][0].userId).toBeNull();
    expect((await rows())[0].userId).toBeNull();
  });

  it("외래 키 오류가 또 나면 더 다시 넣지 않고 500", async () => {
    h.userId = "bearer-only-user";
    const repo = await getRepository();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi
      .spyOn(repo, "insertVocFeedback")
      .mockRejectedValue(new Error("VOC 의견 저장 실패: fk (23503)"));
    expect((await post(base)).status).toBe(500);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("표가 없으면(0091 적용 전) 500이 아니라 503 not-ready", async () => {
    const repo = await getRepository();
    vi.spyOn(repo, "insertVocFeedback").mockResolvedValue("not-ready");
    const res = await post(base);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not-ready" });
  });

  it("원문을 로그에 남기지 않는다(저장 실패 때도)", async () => {
    const secret = "아주 개인적인 불편 이야기 7731";
    const logs: unknown[][] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    const repo = await getRepository();
    vi.spyOn(repo, "insertVocFeedback").mockRejectedValueOnce(new Error(`VOC 의견 저장 실패: ${secret}`));
    const failed = await post({ ...base, text: secret });
    expect(failed.status).toBe(500);
    expect(await post({ ...base, text: secret })).toHaveProperty("status", 201);
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(secret);
  });
});
