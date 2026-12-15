import { describe, expect, it, vi } from "vitest";
import { codeOf, findOwnPost, parseMediaRef, resolveShareRef, SHARE_FAIL } from "./media-lookup";
import { createMemoryInsightsStore } from "./insights-store";
import { hasMetrics, postViews, stubSnapshot, type GraphGet, type IgMediaSnapshot } from "./insights";

const NOW = Date.parse("2026-12-14T10:40:00Z"); // KST 19:40
const PERMA = "https://www.instagram.com/p/DSabc123xyz/";

const collected: IgMediaSnapshot = {
  mediaId: "18034081121919389",
  fetchedAt: "2026-12-14T04:30:00.000Z",
  postedAt: "2026-12-14T03:00:12.000Z",
  mediaType: "CAROUSEL_ALBUM",
  permalink: PERMA,
  captionHead: "홈테이블데코페어 1편",
  ageHours: 1,
  metrics: { reach: 30 },
  insightsError: null,
};

describe("parseMediaRef", () => {
  it("숫자는 media id, 인스타 게시물 주소는 코드로 읽는다", () => {
    expect(parseMediaRef(" 17993887005110620 ")).toEqual({ kind: "id", mediaId: "17993887005110620" });
    expect(parseMediaRef(PERMA)).toEqual({ kind: "code", code: "DSabc123xyz" });
    expect(parseMediaRef("https://www.instagram.com/p/DSabc123xyz/?utm_source=ig_web_copy_link&igsh=x")).toEqual({ kind: "code", code: "DSabc123xyz" });
    expect(parseMediaRef("instagram.com/reel/DSabc123xyz")).toEqual({ kind: "code", code: "DSabc123xyz" });
    expect(parseMediaRef("https://www.instagram.com/withromi.con/p/DSabc123xyz/")).toEqual({ kind: "code", code: "DSabc123xyz" });
  });

  it("인스타 게시물이 아닌 주소와 글은 null", () => {
    expect(parseMediaRef("https://www.instagram.com/withromi.con/")).toBeNull();
    expect(parseMediaRef("https://example.com/p/DSabc123xyz/")).toBeNull();
    expect(parseMediaRef("홈테이블데코 1편")).toBeNull();
    expect(parseMediaRef("123")).toBeNull();
  });

  it("공유 링크(/share/…)는 쿼리를 버리고 www.instagram.com 주소로 다시 짠다", () => {
    expect(parseMediaRef("https://www.instagram.com/share/FPLhBTxHg")).toEqual({ kind: "share", url: "https://www.instagram.com/share/FPLhBTxHg" });
    expect(parseMediaRef("https://instagram.com/share/p/FPLhBTxHg/?igsh=abc")).toEqual({ kind: "share", url: "https://www.instagram.com/share/p/FPLhBTxHg/" });
    expect(parseMediaRef("instagram.com/share/reel/BAxyz12345")).toEqual({ kind: "share", url: "https://www.instagram.com/share/reel/BAxyz12345" });
    expect(parseMediaRef("https://www.instagram.com/share/")).toBeNull();
    expect(parseMediaRef("https://example.com/share/FPLhBTxHg")).toBeNull();
    expect(codeOf("https://www.instagram.com/share/FPLhBTxHg")).toBeNull();
  });

  it("codeOf는 permalink의 코드", () => {
    expect(codeOf(PERMA)).toBe("DSabc123xyz");
    expect(codeOf(null)).toBeNull();
  });
});

describe("stubSnapshot과 hasMetrics", () => {
  it("기본 줄은 숫자가 없어 24시간, 7일, 마지막 값으로 고르지 않는다", () => {
    const stub = stubSnapshot({ id: "1234567", timestamp: "2026-12-13T03:00:00+0000", permalink: PERMA, caption: "첫 줄\n둘째 줄" }, NOW);
    expect(stub).toMatchObject({ mediaId: "1234567", postedAt: "2026-12-13T03:00:00.000Z", captionHead: "첫 줄", ageHours: 32, metrics: {}, insightsError: null });
    expect(hasMetrics(stub)).toBe(false);
    const [view] = postViews([stub]);
    expect(view).toMatchObject({ mediaId: "1234567", permalink: PERMA, captionHead: "첫 줄", at24h: null, latest: null, lastError: null });
  });

  it("cron 숫자 줄이 뒤에 쌓이면 그 줄이 마지막 값이 되고, 기본 줄은 겹치지 않는다", async () => {
    const stub = stubSnapshot({ id: collected.mediaId, timestamp: collected.postedAt, permalink: PERMA }, Date.parse(collected.postedAt) + 60_000);
    const store = createMemoryInsightsStore({ snaps: [stub] });
    await store.addMediaSnapshots([collected]);
    const [view] = postViews(await store.listMediaSnapshots({ mediaIds: [collected.mediaId] }));
    expect(store.snaps).toHaveLength(2);
    expect(view.latest?.metrics.reach).toBe(30);
  });
});

describe("findOwnPost", () => {
  it("수집 표에 있으면 Graph를 부르지 않는다(id와 주소 둘 다)", async () => {
    const store = createMemoryInsightsStore({ snaps: [collected] });
    const graph = vi.fn(async () => null);
    expect(await findOwnPost({ ref: { kind: "id", mediaId: collected.mediaId }, store, graph, nowMs: NOW })).toMatchObject({ ok: true, source: "collected" });
    expect(await findOwnPost({ ref: { kind: "code", code: "DSabc123xyz" }, store, graph, nowMs: NOW })).toMatchObject({
      ok: true,
      post: { mediaId: collected.mediaId, permalink: PERMA },
    });
    expect(graph).not.toHaveBeenCalled();
  });

  it("수집 전 게시물은 주소로 /me/media를 넘기며 찾고 기본 줄을 남긴다", async () => {
    const store = createMemoryInsightsStore();
    const get = vi.fn<GraphGet>(async (_path, params) =>
      params?.after
        ? { data: [{ id: "17993887005110620", timestamp: "2026-12-14T10:00:05+0000", media_type: "CAROUSEL_ALBUM", permalink: "https://www.instagram.com/p/DSnew2/", caption: "2편" }] }
        : { data: [{ id: "1", timestamp: "2026-12-10T00:00:00+0000", permalink: "https://www.instagram.com/p/OLD1/" }], paging: { cursors: { after: "c1" }, next: "n" } },
    );
    const r = await findOwnPost({ ref: { kind: "code", code: "DSnew2" }, store, graph: async () => get, nowMs: NOW });
    expect(r).toEqual({ ok: true, source: "graph", post: { mediaId: "17993887005110620", postedAt: "2026-12-14T10:00:05.000Z", permalink: "https://www.instagram.com/p/DSnew2/" } });
    expect(get).toHaveBeenCalledTimes(2);
    expect(store.snaps).toHaveLength(1);
    expect(store.snaps[0]).toMatchObject({ mediaId: "17993887005110620", captionHead: "2편", metrics: {} });
  });

  it("media id는 /{id}로 확인한다. 우리 게시물이 아니면(Graph 오류) 사람이 읽을 이유", async () => {
    const store = createMemoryInsightsStore();
    const ok = vi.fn<GraphGet>(async () => ({ id: "17993887005110620", timestamp: "2026-12-14T10:00:05+0000", permalink: "https://www.instagram.com/p/DSnew2/" }));
    expect(await findOwnPost({ ref: { kind: "id", mediaId: "17993887005110620" }, store, graph: async () => ok, nowMs: NOW })).toMatchObject({ ok: true, source: "graph" });
    const bad = vi.fn<GraphGet>(async () => {
      throw new Error("Instagram API 400: Unsupported get request (code 100)");
    });
    const r = await findOwnPost({ ref: { kind: "id", mediaId: "99999999" }, store, graph: async () => bad, nowMs: NOW });
    expect(r).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(!r.ok && r.reason).toContain("@withromi.con");
    expect(!r.ok && r.reason).not.toContain("code 100");
  });

  it("주소가 최근 게시물에 없거나 토큰이 없으면 이유를 돌려준다", async () => {
    const store = createMemoryInsightsStore();
    const empty = vi.fn<GraphGet>(async () => ({ data: [] }));
    const miss = await findOwnPost({ ref: { kind: "code", code: "NOPE1" }, store, graph: async () => empty, nowMs: NOW });
    expect(miss).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(!miss.ok && miss.reason).toContain("최근 게시물 250개");
    const noToken = await findOwnPost({ ref: { kind: "code", code: "NOPE1" }, store, graph: async () => null, nowMs: NOW });
    expect(noToken).toMatchObject({ ok: false, code: "UNPROCESSABLE" });
    expect(!noToken.ok && noToken.reason).toContain("토큰");
    expect(store.snaps).toHaveLength(0);
  });
});

describe("resolveShareRef", () => {
  const SHARE = { kind: "share" as const, url: "https://www.instagram.com/share/FPLhBTxHg" };
  const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

  it("302 Location의 /p/ 주소를 게시물 코드로 읽는다. 토큰, 쿠키 없이 리디렉트를 따라가지 않는 요청", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => redirect("https://www.instagram.com/p/Dg7MLn-Dybx/?evlk=x&utm_source=ig_web_copy_link"));
    expect(await resolveShareRef(SHARE, { fetchImpl })).toEqual({ ok: true, ref: { kind: "code", code: "Dg7MLn-Dybx" } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(SHARE.url);
    expect(init).toMatchObject({ redirect: "manual", credentials: "omit" });
    expect(init?.headers).toBeUndefined();
  });

  it("instagram.com 안의 리디렉트는 몇 번 따라가고, 상대 주소도 읽는다", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(redirect("https://instagram.com/share/p/FPLhBTxHg/"))
      .mockResolvedValueOnce(redirect("/reel/BAxyz12345/", 301));
    expect(await resolveShareRef(SHARE, { fetchImpl })).toEqual({ ok: true, ref: { kind: "code", code: "BAxyz12345" } });
    expect(fetchImpl.mock.calls[1][0]).toBe("https://www.instagram.com/share/p/FPLhBTxHg/");
  });

  it("다른 호스트, 로그인 화면, 리디렉트 없음, 끝없는 리디렉트, 네트워크 오류는 다시 넣어 달라는 이유", async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => redirect("https://evil.example.com/p/Dg7MLn-Dybx/"),
      async () => redirect("http://www.instagram.com/p/Dg7MLn-Dybx/"),
      async () => redirect("https://www.instagram.com/accounts/login/?next=%2Fshare%2FFPLhBTxHg"),
      async () => new Response("<html></html>", { status: 200 }),
      async () => redirect("https://www.instagram.com/share/FPLhBTxHg"),
      async () => {
        throw new Error("timeout");
      },
    ];
    for (const impl of cases) {
      const fetchImpl = vi.fn<typeof fetch>(impl);
      const r = await resolveShareRef(SHARE, { fetchImpl });
      expect(r).toEqual({ ok: false, reason: SHARE_FAIL });
      expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(3);
    }
    expect(SHARE_FAIL).toContain("media id");
  });
});
