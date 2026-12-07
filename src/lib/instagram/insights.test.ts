import { describe, expect, it, vi } from "vitest";
import {
  collectInsights,
  flattenInsights,
  followerRows,
  graphGetter,
  mediaIdsByPermalink,
  needsRead,
  owlInstagramLine,
  pointAt,
  postViews,
  reachSum,
  rowsFromSnapshotFile,
  type IgMediaSnapshot,
} from "./insights";
import { createMemoryInsightsStore } from "./insights-store";
import { loadFairIgReach, loadInstagramView } from "@/lib/admin/ig-load";
import type { CardNewsEpisode } from "@/lib/types";

const TOKEN = "IGtest-token-abc";
const NOW = Date.parse("2026-12-08T04:30:00Z"); // KST 13:30
const hoursAgo = (h: number) => new Date(NOW - h * 36e5).toISOString();

type Route = (url: URL) => { status?: number; body: unknown };

/** 실제 Graph API 대신. 부른 주소와 헤더를 남긴다. */
function mockFetch(route: Route) {
  const calls: Array<{ url: URL; auth: string | null }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const r = route(url);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  return { fetchImpl: fn as unknown as typeof fetch, calls };
}

function snap(mediaId: string, ageHours: number, reach: number | null, extra: Partial<IgMediaSnapshot> = {}): IgMediaSnapshot {
  const postedAt = "2026-12-01T00:00:00.000Z";
  return {
    mediaId,
    postedAt,
    fetchedAt: new Date(Date.parse(postedAt) + ageHours * 36e5).toISOString(),
    mediaType: "CAROUSEL_ALBUM",
    permalink: `https://www.instagram.com/p/${mediaId}/`,
    captionHead: `캡션 ${mediaId}`,
    ageHours,
    metrics: { reach },
    insightsError: null,
    ...extra,
  };
}

describe("graphGetter", () => {
  it("토큰은 헤더로만 보내고 주소에 싣지 않는다", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ body: { ok: 1 } }));
    await graphGetter({ token: TOKEN, fetchImpl })("/me", { fields: "followers_count" });
    expect(calls[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].url.toString()).not.toContain(TOKEN);
    expect(calls[0].url.pathname).toBe("/v23.0/me");
  });

  it("오류 문장에 토큰 글자가 섞여 와도 지운다", async () => {
    const { fetchImpl } = mockFetch(() => ({ status: 400, body: { error: { message: `bad token ${TOKEN}`, code: 190 } } }));
    await expect(graphGetter({ token: TOKEN, fetchImpl })("/me")).rejects.toThrow(/bad token \[token\] \(code 190\)/);
  });
});

describe("flattenInsights, needsRead", () => {
  it("values와 total_value를 모두 읽고, 숫자가 아니면 비운다", () => {
    expect(
      flattenInsights([
        { name: "reach", values: [{ value: 140 }] },
        { name: "views", total_value: { value: 192 } },
        { name: "saved", values: [{ value: "x" }] },
        { name: "unknown_metric", values: [{ value: 1 }] },
      ]),
    ).toEqual({ reach: 140, views: 192, saved: null });
  });

  it("192시간 안은 매일, 30일까지는 일주일에 한 번, 그 밖은 읽지 않는다", () => {
    expect(needsRead(hoursAgo(10), hoursAgo(1), NOW)).toBe(true);
    expect(needsRead(hoursAgo(191), hoursAgo(20), NOW)).toBe(true);
    expect(needsRead(hoursAgo(200), hoursAgo(72), NOW)).toBe(false);
    expect(needsRead(hoursAgo(200), hoursAgo(167), NOW)).toBe(true);
    expect(needsRead(hoursAgo(200), undefined, NOW)).toBe(true);
    expect(needsRead(hoursAgo(31 * 24), undefined, NOW)).toBe(false);
  });
});

describe("collectInsights(mock fetch)", () => {
  const media = [
    { id: "100001", timestamp: hoursAgo(30), media_type: "CAROUSEL_ALBUM", permalink: "https://www.instagram.com/p/A/", caption: "\n새해 준비상점 6편\n둘째 줄" },
    { id: "100002", timestamp: hoursAgo(26), media_type: "VIDEO", permalink: "https://www.instagram.com/p/B/" },
    { id: "100003", timestamp: hoursAgo(10 * 24), media_type: "IMAGE", permalink: "https://www.instagram.com/p/C/" },
    { id: "100004", timestamp: hoursAgo(12 * 24), media_type: "IMAGE", permalink: "https://www.instagram.com/p/D/" },
    { id: "100005", timestamp: hoursAgo(40 * 24), media_type: "IMAGE", permalink: "https://www.instagram.com/p/E/" },
  ];
  const route: Route = (url) => {
    if (url.pathname.endsWith("/me")) return { body: { followers_count: 12, media_count: 30 } };
    if (url.pathname.endsWith("/me/media")) return { body: { data: media, paging: { cursors: { after: "x" } } } };
    const id = url.pathname.split("/")[2];
    if (id === "100002") return { status: 400, body: { error: { message: "Unsupported metric", code: 100 } } };
    const names = url.searchParams.get("metric")!.split(",");
    return { body: { data: names.map((n, i) => ({ name: n, values: [{ value: Number(id.slice(-1)) * 10 + i }] })) } };
  };

  it("계정 하루치와 읽을 게시물만 쌓는다. 지표를 못 읽은 게시물은 이유를 남긴다", async () => {
    const store = createMemoryInsightsStore({
      // 100003은 사흘 전에 읽어 이번엔 건너뛰고, 100004는 8일 전에 읽어 이번에 다시 읽는다.
      snaps: [snap("100003", 0, 1, { fetchedAt: hoursAgo(72) }), snap("100004", 0, 1, { fetchedAt: hoursAgo(8 * 24) })],
    });
    const { fetchImpl, calls } = mockFetch(route);
    const r = await collectInsights({ get: graphGetter({ token: TOKEN, fetchImpl }), store, nowMs: NOW });

    expect(r).toEqual({ followers: 12, recent: 4, read: 3, failed: 1 });
    expect(store.days).toEqual([{ day: "2026-12-08", followers: 12, mediaCount: 30, fetchedAt: new Date(NOW).toISOString() }]);
    const fresh = store.snaps.filter((s) => s.fetchedAt === new Date(NOW).toISOString());
    expect(fresh.map((s) => s.mediaId).sort()).toEqual(["100001", "100002", "100004"]);
    const a = fresh.find((s) => s.mediaId === "100001")!;
    expect(a).toMatchObject({ ageHours: 30, captionHead: "새해 준비상점 6편", mediaType: "CAROUSEL_ALBUM" });
    expect(a.metrics.reach).toBe(10);
    expect(a.metrics.follows).toBe(18);
    expect(fresh.find((s) => s.mediaId === "100002")!.insightsError).toMatch(/Unsupported metric/);
    // 릴스와 동영상엔 profile_visits, follows를 요청하지 않는다.
    const videoCall = calls.find((c) => c.url.pathname.endsWith("/100002/insights"))!;
    expect(videoCall.url.searchParams.get("metric")).not.toContain("follows");
    // 토큰은 어느 주소에도 없다.
    expect(calls.every((c) => !c.url.toString().includes(TOKEN) && c.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("계정 숫자를 못 읽으면 던지고 아무것도 쓰지 않는다", async () => {
    const store = createMemoryInsightsStore();
    const { fetchImpl } = mockFetch(() => ({ status: 400, body: { error: { message: "permission", code: 10 } } }));
    await expect(collectInsights({ get: graphGetter({ token: TOKEN, fetchImpl }), store, nowMs: NOW })).rejects.toThrow(/permission/);
    expect(store.days).toEqual([]);
    expect(store.snaps).toEqual([]);
  });
});

describe("백필 파일", () => {
  const f21 = {
    fetchedAt: "2026-10-21T04:54:46.336Z",
    account: { username: "withromi.con", followers: 4, mediaCount: 11 },
    media: [{ mediaId: "179", timestamp: "2026-10-19T08:00:21+0000", ageHours: 45, permalink: "https://www.instagram.com/p/X/", type: "CAROUSEL_ALBUM", reach: 140, total_interactions: 4, profile_visits: 5 }],
  };
  const f20 = {
    fetchedAt: "2026-10-20",
    account: { followers: 4, mediaCount: 11 },
    media: [
      { timestamp: "2026-10-19T08:00:21Z", permalink: "https://www.instagram.com/p/X/", type: "CAROUSEL_ALBUM", reach: 107, totalInteractions: 4, profileVisits: 4 },
      { timestamp: "2026-10-01T08:00:00Z", permalink: "https://www.instagram.com/p/NOID/", reach: 9 },
    ],
  };

  it("10-21 파일은 그대로, 10-20 파일은 주소로 media id를 찾고 날짜 정오(KST)로 둔다", () => {
    const by = mediaIdsByPermalink([f20, f21]);
    const r21 = rowsFromSnapshotFile(f21, by);
    const r20 = rowsFromSnapshotFile(f20, by);
    if (!r21.ok || !r20.ok) throw new Error("파일을 읽지 못함");
    expect(r21.approxTime).toBe(false);
    expect(r21.account).toMatchObject({ day: "2026-10-21", followers: 4 });
    expect(r21.media[0]).toMatchObject({ mediaId: "179", ageHours: 45, metrics: { reach: 140, total_interactions: 4, profile_visits: 5 } });
    expect(r20.approxTime).toBe(true);
    expect(r20.media[0]).toMatchObject({ mediaId: "179", fetchedAt: "2026-10-20T03:00:00.000Z", ageHours: 19, metrics: { reach: 107, total_interactions: 4, profile_visits: 4 } });
    expect(r20.skipped).toEqual(["https://www.instagram.com/p/NOID/"]);
    expect(r20.account?.day).toBe("2026-10-20");
  });

  it("두 번 넣어도 줄이 늘지 않는다", async () => {
    const store = createMemoryInsightsStore();
    const r = rowsFromSnapshotFile(f21);
    if (!r.ok) throw new Error("x");
    await store.addMediaSnapshots(r.media);
    await store.addMediaSnapshots(r.media);
    expect(store.snaps).toHaveLength(1);
  });

  it("모양이 틀리면 이유를 돌려준다", () => {
    expect(rowsFromSnapshotFile({})).toEqual({ ok: false, reason: "media 목록이 없어요" });
    expect(rowsFromSnapshotFile({ fetchedAt: "어제", media: [] })).toMatchObject({ ok: false });
  });
});

describe("읽기: 24시간, 7일, 도달 합, 팔로워", () => {
  it("24시간 값은 24~72시간, 7일 값은 168~216시간 사이 첫 읽기. 없으면 메우지 않는다", () => {
    const list = [snap("m", 19, 107), snap("m", 45, 140), snap("m", 69, 150), snap("m", 230, 170)];
    expect(pointAt(list, 24)?.metrics.reach).toBe(140);
    expect(pointAt(list, 168)).toBeNull();
    const [v] = postViews(list);
    expect(v).toMatchObject({ mediaId: "m", at7d: null });
    expect(v.at24h?.ageHours).toBe(45);
    expect(v.latest?.metrics.reach).toBe(170);
  });

  it("마지막 읽기가 실패면 그 전 숫자를 latest로 두고 이유를 남긴다", () => {
    const [v] = postViews([snap("m", 30, 100), snap("m", 54, null, { insightsError: "rate limit" })]);
    expect(v.latest?.metrics.reach).toBe(100);
    expect(v.lastError).toBe("rate limit");
  });

  it("도달 합은 숫자가 있는 게시물만 더한다. 하나도 없으면 null", () => {
    expect(reachSum(postViews([snap("a", 30, 100), snap("b", 30, 40), snap("c", 30, null)]))).toEqual({ sum: 140, posts: 2 });
    expect(reachSum(postViews([snap("c", 30, null)]))).toBeNull();
  });

  it("팔로워 변화는 바로 전날 기록이 있을 때만", () => {
    const rows = followerRows([
      { day: "2026-12-07", followers: 10, mediaCount: null, fetchedAt: "" },
      { day: "2026-12-05", followers: 9, mediaCount: null, fetchedAt: "" },
      { day: "2026-12-08", followers: 12, mediaCount: null, fetchedAt: "" },
    ]);
    expect(rows.map((r) => [r.day, r.change])).toEqual([
      ["2026-12-05", null],
      ["2026-12-07", null],
      ["2026-12-08", 2],
    ]);
  });
});

describe("owlInstagramLine", () => {
  const days = [
    { day: "2026-12-06", followers: 10, mediaCount: null, fetchedAt: "" },
    { day: "2026-12-07", followers: 12, mediaCount: null, fetchedAt: "" },
  ];
  it("그날 계정 기록이 없으면 줄을 뺀다", () => {
    expect(owlInstagramLine("2026-12-08", days, [], () => null)).toBeNull();
    expect(owlInstagramLine("2026-12-07", [], [], () => null)).toBeNull();
  });
  it("팔로워 변화와 그날 읽은 게시물 가운데 도달이 가장 큰 것", () => {
    const snaps = [
      { ...snap("a", 29, 140), fetchedAt: "2026-12-07T04:30:00.000Z" },
      { ...snap("b", 100, 300), fetchedAt: "2026-12-06T04:30:00.000Z" },
      { ...snap("c", 53, 90), fetchedAt: "2026-12-07T04:30:00.000Z" },
    ];
    expect(owlInstagramLine("2026-12-07", days, snaps, (id) => (id === "a" ? "새해 준비상점 6편" : null))).toBe(
      '- 인스타 팔로워 12(전날 10, +2), 도달 가장 큰 게시물 "새해 준비상점 6편" 도달 140(게시 29시간)',
    );
    expect(owlInstagramLine("2026-12-06", days.slice(0, 1), [], () => null)).toBe("- 인스타 팔로워 10(전날 기록 없음)");
  });
});

describe("ig-load", () => {
  const ep = (id: string, exhibitionId: string, no: number, mediaId: string | null) => ({ id, exhibitionId, no, title: `제목 ${no}`, mediaId }) as CardNewsEpisode;
  const fairs = [
    { id: "f1", name: "2026 새해 준비상점" },
    { id: "f2", name: "문구전" },
  ];

  it("고른 행사의 게시물이 먼저, 회차 이름이 붙는다. 90일보다 오래돼도 이은 게시물은 보인다", async () => {
    const old = { ...snap("old", 30, 5), postedAt: "2026-01-01T00:00:00.000Z" };
    const store = createMemoryInsightsStore({ snaps: [snap("a", 30, 100), { ...snap("b", 30, 50), postedAt: "2026-12-05T00:00:00.000Z" }, old] });
    const v = await loadInstagramView(store, { episodes: [ep("e1", "f1", 6, "a"), ep("e2", "f2", 1, "old")], fairs, fairId: "f2", nowMs: NOW });
    expect(v.error).toBeNull();
    expect(v.posts.map((p) => [p.mediaId, p.thisFair, p.episode?.label ?? null])).toEqual([
      ["old", true, "문구전 1편"],
      ["b", false, null],
      ["a", false, expect.stringContaining("6편")],
    ]);
  });

  it("표를 읽지 못하면 숫자를 비우고 이유를 돌려준다", async () => {
    const store = createMemoryInsightsStore();
    store.listMediaSnapshots = async () => {
      throw new Error('relation "ig_media_snapshot" does not exist');
    };
    const v = await loadInstagramView(store, { episodes: [], fairs, fairId: null, nowMs: NOW });
    expect(v).toMatchObject({ error: expect.stringContaining("ig_media_snapshot"), posts: [], followers: [] });
    expect(await loadFairIgReach(store, [ep("e1", "f1", 1, "a")], "f1")).toMatchObject({ linked: 1, reach: null, error: expect.any(String) });
  });

  it("행사 도달 합: 이은 게시물이 없으면 linked 0", async () => {
    const store = createMemoryInsightsStore({ snaps: [snap("a", 30, 100), snap("b", 30, 40)] });
    expect(await loadFairIgReach(store, [ep("e1", "f1", 1, "a"), ep("e2", "f1", 2, "b"), ep("e3", "f2", 1, null)], "f1")).toEqual({
      error: null,
      linked: 2,
      reach: { sum: 140, posts: 2 },
    });
    expect(await loadFairIgReach(store, [ep("e3", "f2", 1, null)], "f2")).toEqual({ error: null, linked: 0, reach: null });
  });
});
