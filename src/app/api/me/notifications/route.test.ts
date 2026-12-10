import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { NotificationLog, User } from "@/lib/types";

const state = vi.hoisted(() => ({ user: null as User | null }));
vi.mock("@/lib/api/session", () => ({ getCurrentUser: async () => state.user }));

import { GET } from "./route";
import { POST as READ } from "./read/route";
import { GET as GET_PREFS, PUT as PUT_PREFS } from "../notification-prefs/route";

const logs = () => (globalThis as unknown as { __roamStore: { notificationLogs: NotificationLog[] } }).__roamStore.notificationLogs;

describe("/api/me/notifications", () => {
  const repo = new MockRepository();
  let other: User;
  let fairId = "";

  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    state.user = await repo.createUser("알림");
    other = await repo.createUser("남");
    // 알림함은 서비스에 올린 행사(0101)의 줄만 보인다. 올린 행사를 하나 만든다.
    const fair = await repo.createExhibition({ slug: "newyear-store-2026", name: "새해준비상점", venue: "코엑스", description: "", startDate: "2026-12-11", endDate: "2026-12-14", mapWidth: 1000, mapHeight: 700, tips: {} });
    await repo.setExhibitionPublished(fair.id, true, "test");
    fairId = fair.id;
    const payload = (exhibitorId: string, boothId?: string) => ({
      exhibitorId,
      brandName: `${exhibitorId}상점`,
      exhibitionId: fair.id,
      slug: "newyear-store-2026",
      fairName: "새해준비상점",
      startDate: "2026-12-11",
      endDate: "2026-12-14",
      participantId: `pt-${exhibitorId}`,
      ...(boothId ? { boothId } : {}),
    });
    const rows = await repo.insertNotifications([
      { userId: state.user.id, kind: "brand_appear", title: "a상점이 새해준비상점에 나와요", body: "하트 남겨 두신 브랜드예요. 지도에서 자리를 볼 수 있어요.", payload: payload("a", "booth-a"), dedupeKey: "k1" },
      { userId: state.user.id, kind: "brand_appear", title: "b상점이 새해준비상점에 나와요", body: "하트 남겨 두신 브랜드예요.", payload: payload("b"), dedupeKey: "k2" },
      { userId: state.user.id, kind: "brand_appear", title: "c", body: "c", payload: payload("c"), dedupeKey: "k3" },
      { userId: other.id, kind: "brand_appear", title: "d", body: "d", payload: payload("d"), dedupeKey: "k4" },
    ]);
    await repo.updateNotifications([rows[0].id], { status: "sent", sentAt: new Date().toISOString() });
    await repo.updateNotifications([rows[1].id, rows[3].id], { status: "no_device" });
    // rows[2]는 queued — 알림함에 안 보인다.
    logs()[0].createdAt = "2026-11-19T01:00:00.000Z";
    logs()[1].createdAt = "2026-11-19T02:00:00.000Z";
  });

  it("로그인이 필요하다", async () => {
    state.user = null;
    expect((await GET()).status).toBe(401);
    expect((await READ(new Request("http://x", { method: "POST", body: JSON.stringify({ all: true }) }))).status).toBe(401);
  });

  it("내 줄만, 보낸 것과 기기 없는 것만, 최신순. landing은 푸시와 같은 모양", async () => {
    const { data } = await (await GET()).json();
    expect(data.unread).toBe(2);
    expect(data.items.map((i: { title: string }) => i.title)).toEqual(["b상점이 새해준비상점에 나와요", "a상점이 새해준비상점에 나와요"]);
    expect(data.items[1]).toMatchObject({
      landing: { kind: "brand", slug: "newyear-store-2026", exhibitorIds: ["a"], boothId: "booth-a" },
      brand: { exhibitorId: "a", name: "a상점" },
      fair: { slug: "newyear-store-2026", name: "새해준비상점" },
      readAt: null,
    });
    expect(data.items[0].landing).not.toHaveProperty("boothId");
  });

  it("서비스에서 내린 행사(0101)의 줄은 알림함에 안 보이고, 다시 올리면 보인다(지우지 않는다)", async () => {
    await repo.setExhibitionPublished(fairId, false, "test");
    const hidden = (await (await GET()).json()).data;
    expect(hidden.items).toEqual([]);
    expect(hidden.unread).toBe(0);
    await repo.setExhibitionPublished(fairId, true, "test");
    expect((await (await GET()).json()).data.items).toHaveLength(2);
  });

  it("읽음 표시: ids 또는 all, 남의 줄은 못 고친다", async () => {
    const otherId = logs().find((n) => n.userId === other.id)!.id;
    const first = logs()[0].id;
    const r1 = await READ(new Request("http://x", { method: "POST", body: JSON.stringify({ ids: [first, otherId] }) }));
    expect((await r1.json()).data.updated).toBe(1);
    expect(logs().find((n) => n.userId === other.id)!.readAt).toBeUndefined();
    const r2 = await READ(new Request("http://x", { method: "POST", body: JSON.stringify({ all: true }) }));
    expect((await r2.json()).data.updated).toBe(2); // 둘째 줄과 queued 줄
    expect((await (await GET()).json()).data.unread).toBe(0);
    expect((await READ(new Request("http://x", { method: "POST", body: JSON.stringify({}) }))).status).toBe(400);
  });

  it("알림 설정: 브랜드 알림은 기본 켜짐, 새 글 알림은 기본 꺼짐. 옛 앱처럼 brand_appear만 보내도 된다", async () => {
    expect((await (await GET_PREFS()).json()).data).toEqual({ brand_appear: true, new_article: false });
    const put = await PUT_PREFS(new Request("http://x", { method: "PUT", body: JSON.stringify({ brand_appear: false }) }));
    expect((await put.json()).data).toEqual({ brand_appear: false, new_article: false });
    expect(await repo.listNotificationOptOuts("brand_appear", [state.user!.id, other.id])).toEqual([state.user!.id]);
    expect((await PUT_PREFS(new Request("http://x", { method: "PUT", body: JSON.stringify({ brand_appear: "no" }) }))).status).toBe(400);
  });

  it("새 글 알림 설정: 보낸 키만 바꾸고, 빈 몸은 400", async () => {
    const on = await PUT_PREFS(new Request("http://x", { method: "PUT", body: JSON.stringify({ new_article: true }) }));
    expect((await on.json()).data).toEqual({ brand_appear: true, new_article: true });
    expect(await repo.listNotificationOptIns("new_article", [state.user!.id, other.id])).toEqual([state.user!.id]);
    const put = await PUT_PREFS(new Request("http://x", { method: "PUT", body: JSON.stringify({ new_article: false }) }));
    expect((await put.json()).data).toEqual({ brand_appear: true, new_article: false });
    expect(await repo.listNotificationOptOuts("new_article", [state.user!.id, other.id])).toEqual([state.user!.id]);
    expect(await repo.listNotificationOptIns("new_article", [state.user!.id, other.id])).toEqual([]);
    expect(await repo.listNotificationOptOuts("brand_appear", [state.user!.id])).toEqual([]);
    expect((await PUT_PREFS(new Request("http://x", { method: "PUT", body: "{}" }))).status).toBe(400);
  });

  it("알림함은 새 글 알림 줄을 싣지 않는다", async () => {
    await repo.insertNotifications([
      { userId: state.user!.id, kind: "new_article", title: "매거진에 새 글이 올라왔어요", body: "글", payload: { articleId: "a1", articleKind: "brand_story" }, dedupeKey: "na1" },
    ]);
    for (const l of logs()) if (l.kind === "new_article") l.status = "sent";
    const body = await (await GET()).json();
    expect(body.data.items.every((i: { kind: string }) => i.kind === "brand_appear")).toBe(true);
  });
});
