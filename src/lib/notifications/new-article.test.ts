import { describe, expect, it } from "vitest";
import type { Repository } from "@/lib/repositories/types";
import type { Article, NotificationInsert, NotificationLog, NotificationStatus, PushDevice } from "@/lib/types";
import type { PushMessage, PushResult, PushSender, PushTarget } from "./apns";
import {
  deliverNewArticles,
  enqueueNewArticle,
  NEW_ARTICLE,
  newArticleApnsBody,
  newArticleCopy,
  pushNewArticle,
} from "./new-article";
import { prefsView } from "./prefs";

const DAY = new Date("2026-12-10T02:00:00Z"); // 한국 11시
const NIGHT = new Date("2026-12-10T14:00:00Z"); // 한국 23시

function article(over: Partial<Article> = {}): Article {
  return {
    id: "art-1",
    kind: "brand_story",
    status: "approved",
    title: "하치가 만드는 식탁",
    excerpt: "",
    hero: { path: "a.jpg", alt: "", credit: "사진 하치 제공", scope: "", sourceId: "s-photo", permissionId: "s-perm" },
    body: [],
    sources: [
      { id: "s-photo", kind: "photo", label: "사진", origin: [] },
      { id: "s-perm", kind: "permission", label: "허락", origin: [] },
    ],
    gate: {} as Article["gate"],
    subjectKey: "brand:x",
    exhibitorIds: [],
    exhibitionIds: ["exh_a"],
    generatedFor: "2026-12-10",
    decidedBy: "admin",
    decidedAt: "2026-12-10T01:00:00Z",
    rejectReason: null,
    createdAt: "2026-12-09T00:00:00Z",
    updatedAt: "2026-12-10T01:00:00Z",
    ...over,
  } as Article;
}

/** optIn: 새 글 알림을 직접 켠 사람(기본 꺼짐). 안 주면 기기 있는 사람 모두가 켰다고 본다. */
function fakeRepo(init: { devices: PushDevice[]; optOut?: string[]; optIn?: string[]; article?: Article; published?: string[] }) {
  const logs: NotificationLog[] = [];
  let seq = 0;
  const arts = new Map<string, Article>();
  if (init.article) arts.set(init.article.id, init.article);
  const repo = {
    logs,
    arts,
    async listPushUserIds() {
      return [...new Set(init.devices.filter((d) => d.userId && !d.revokedAt).map((d) => d.userId as string))];
    },
    async listNotificationOptOuts(_k: string, users: string[]) {
      return (init.optOut ?? []).filter((u) => users.includes(u));
    },
    async listNotificationOptIns(_k: string, users: string[]) {
      const on = init.optIn ?? init.devices.map((d) => d.userId as string);
      return on.filter((u) => users.includes(u) && !(init.optOut ?? []).includes(u));
    },
    async listExistingNotificationKeys(keys: string[]) {
      return logs.filter((l) => keys.includes(l.dedupeKey)).map((l) => l.dedupeKey);
    },
    async insertNotifications(rows: NotificationInsert[]) {
      const out: NotificationLog[] = [];
      for (const r of rows) {
        if (logs.some((l) => l.dedupeKey === r.dedupeKey)) continue;
        const n: NotificationLog = { ...r, id: `n${++seq}`, status: "queued", createdAt: "2026-12-10T01:30:00Z" };
        logs.push(n);
        out.push(n);
      }
      return out;
    },
    async listQueuedNotifications(kind: string) {
      return logs.filter((l) => l.kind === kind && l.status === "queued").map((l) => ({ ...l }));
    },
    async updateNotifications(ids: string[], patch: { status: NotificationStatus; sentAt?: string }) {
      for (const l of logs) if (ids.includes(l.id)) Object.assign(l, patch);
      return ids.length;
    },
    async getArticle(id: string) {
      return arts.get(id) ?? null;
    },
    async publishedExhibitionIds(ids: string[]) {
      return new Set(ids.filter((i) => (init.published ?? ids).includes(i)));
    },
    async listActivePushDevices(users: string[]) {
      return init.devices.filter((d) => d.userId && users.includes(d.userId) && !d.revokedAt);
    },
    async listUsersSentSince(kind: string, users: string[], since: string) {
      return logs.filter((l) => l.kind === kind && l.status === "sent" && users.includes(l.userId) && (l.sentAt ?? "") >= since).map((l) => l.userId);
    },
    async revokePushDevice() {
      return true;
    },
  };
  return repo as typeof repo & Repository;
}

const device = (userId: string, token = `tok-${userId}`): PushDevice =>
  ({ token, userId, environment: "production", platform: "ios" }) as unknown as PushDevice;

function sender(): PushSender & { sent: { target: PushTarget; msg: PushMessage }[] } {
  const sent: { target: PushTarget; msg: PushMessage }[] = [];
  return {
    sent,
    async send(target, msg): Promise<PushResult> {
      sent.push({ target, msg });
      return { ok: true, status: 200 };
    },
    close() {},
  };
}

describe("새 글 알림", () => {
  it("문구와 푸시 모양: 제목 고정, 본문은 글 제목, userInfo kind article", () => {
    expect(newArticleCopy({ title: " 하치가 만드는 식탁 " })).toEqual({ title: "매거진에 새 글이 올라왔어요", body: "하치가 만드는 식탁" });
    const body = newArticleApnsBody({ title: "t", body: "b", payload: { articleId: "art-1", articleKind: "brand_story" } });
    expect(body).toEqual({ aps: { alert: { title: "t", body: "b" }, sound: "default" }, kind: "article", articleId: "art-1" });
  });

  it("새 글 알림은 기본 꺼짐(2026-12-10 Ted, 정보통신망법 제50조 사전 동의), 브랜드 알림은 기본 켜짐", () => {
    expect(prefsView({})).toEqual({ brand_appear: true, new_article: false });
    expect(prefsView({ new_article: true })).toEqual({ brand_appear: true, new_article: true });
  });

  it("켜지 않은 사람(설정 줄 없음)에게는 넣지도 보내지도 않는다", async () => {
    const repo = fakeRepo({ devices: [device("u1"), device("u2")], optIn: [], article: article() });
    const s = sender();
    const r = await pushNewArticle(repo, "art-1", { sender: s, now: DAY });
    expect(r.enqueue).toMatchObject({ candidates: 2, optedOut: 2, inserted: 0 });
    expect(s.sent).toHaveLength(0);
    expect(repo.logs).toHaveLength(0);
  });

  it("넣은 뒤 끈 사람은 보내지 않고 muted", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article() });
    await enqueueNewArticle(repo, article());
    const off = fakeRepo({ devices: [device("u1")], optIn: [], article: article() });
    repo.listNotificationOptIns = off.listNotificationOptIns;
    const r = await deliverNewArticles(repo, { sender: sender(), now: DAY });
    expect(r).toMatchObject({ sentRows: 0, mutedRows: 1 });
  });

  it("승인 직후: 기기 있고 켠 사람에게 한 번, 다시 불러도 두 번 가지 않는다", async () => {
    const repo = fakeRepo({ devices: [device("u1"), device("u2"), device("u3")], optIn: ["u1", "u2"], article: article() });
    const s = sender();
    const r = await pushNewArticle(repo, "art-1", { sender: s, now: DAY });
    expect(r.enqueue).toMatchObject({ candidates: 3, optedOut: 1, inserted: 2 });
    expect(r.deliver).toMatchObject({ sentRows: 2 });
    expect(s.sent.map((x) => x.target.token).sort()).toEqual(["tok-u1", "tok-u2"]);
    expect(repo.logs.every((l) => l.kind === NEW_ARTICLE && l.status === "sent")).toBe(true);

    const again = await pushNewArticle(repo, "art-1", { sender: s, now: DAY });
    expect(again.enqueue?.inserted).toBe(0);
    expect(s.sent).toHaveLength(2);
  });

  it("조용한 시간에 승인하면 남기고, 다음 날 cron이 보낸다", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article() });
    const s = sender();
    const r = await pushNewArticle(repo, "art-1", { sender: s, now: NIGHT });
    expect(r.deliver).toMatchObject({ sentRows: 0, heldRows: 1 });
    const next = await deliverNewArticles(repo, { sender: s, now: new Date("2026-12-11T02:00:00Z") });
    expect(next.sentRows).toBe(1);
  });

  it("보내기 전에 되돌려졌으면 버린다", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article() });
    await enqueueNewArticle(repo, article());
    repo.arts.set("art-1", article({ status: "draft" }));
    const r = await deliverNewArticles(repo, { sender: sender(), now: DAY });
    expect(r.expiredRows).toBe(1);
  });

  it("공개 글이 아니면(사진 허락 없음) 넣지 않는다", async () => {
    const repo = fakeRepo({ devices: [device("u1")] });
    const r = await enqueueNewArticle(repo, article({ sources: [] }));
    expect(r.skipped).not.toBeNull();
    expect(repo.logs).toHaveLength(0);
  });

  it("다룬 행사를 안 올렸으면(0101) 보내지 않고 남긴다", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article(), published: [] });
    const r = await pushNewArticle(repo, "art-1", { sender: sender(), now: DAY });
    expect(r.deliver).toMatchObject({ sentRows: 0, heldRows: 1, heldReason: "다룬 행사를 서비스에 안 올림" });
  });

  it("APNs가 없으면 보내지 않고 queued로 둔다", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article() });
    const r = await pushNewArticle(repo, "art-1", { sender: null, now: DAY });
    expect(r.deliver).toMatchObject({ sentRows: 0, heldReason: "APNs 미설정" });
    expect(repo.logs[0].status).toBe("queued");
  });

  it("넣기가 실패해도(0103 전 제약) 던지지 않는다", async () => {
    const repo = fakeRepo({ devices: [device("u1")], article: article() });
    repo.insertNotifications = async () => {
      throw new Error("violates check constraint notification_log_kind_check");
    };
    const r = await pushNewArticle(repo, "art-1", { sender: sender(), now: DAY });
    expect(r.error).toMatch(/kind_check/);
  });
});
