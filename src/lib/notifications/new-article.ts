// 새 글(매거진 아티클) 알림 — 0103, 2026-12-10 Ted. 순수 부분(문구, 키, 푸시 모양)과 잡(넣기, 보내기).
//
// 언제: 아티클이 승인되어 공개되는 순간(관리자 화면의 승인, 슬랙 [승인] 버튼). 라우트가 응답 뒤(after)에 pushNewArticle을 부른다.
//   조용한 시간(한국 10~20시 밖)에 승인하면 줄은 queued로 남고, 다음 날 브랜드 알림 cron(/api/cron/brand-appear, 한국 10시대)이 보낸다.
// 누구에게: 계정에 묶인 기기가 있고 새 글 알림을 직접 켠 사람(PREF_DEFAULT: 줄이 없으면 꺼짐, 2026-12-10 Ted, 정보통신망법 제50조 사전 동의).
//   기기가 없는 사람에게는 줄을 만들지 않는다. 알림함에는 아직 싣지 않는다(iOS 알림함은 브랜드 알림 모양만 그린다).
// 한 줄 = (사용자, 아티클). dedupe_key가 같은 글을 두 번 알리지 않게 막는다(되돌렸다가 다시 승인해도 한 번).
// 하루에 새 글 푸시는 사람마다 한 번. 넘치면 다음 날로 남긴다. 3일이 지나도 못 나간 줄은 expired(새 소식이 아니다).
// 보내기 직전에 다시 본다: 글이 더는 공개가 아니면(되돌림, 반려) expired, 다룬 행사를 안 올렸으면(0101) 남긴다.
import { randomUUID } from "node:crypto";
import type { Repository } from "@/lib/repositories/types";
import type { Article, NotificationInsert, NotificationLog } from "@/lib/types";
import { isPublishable } from "@/lib/articles/decision";
import { withPublishedFairsOnly } from "@/lib/articles/published-fairs";
import type { PushResult, PushSender } from "./apns";
import { inSendWindow, kstDayStartIso } from "./brand-appear";
import { usersWanting } from "./prefs";

export const NEW_ARTICLE = "new_article" as const;
/** 이보다 오래 못 나간 줄은 버린다. */
export const NEW_ARTICLE_STALE_MS = 3 * 86_400_000;

export interface NewArticlePayload {
  articleId: string;
  articleKind: Article["kind"];
}

// --- 순수 ----------------------------------------------------------------------------

export function newArticleKey(userId: string, articleId: string): string {
  return `${NEW_ARTICLE}:${userId}:${articleId}`;
}

/** 푸시 문구. 제목은 고정, 본문은 글 제목(Roam이 쓴 글이라 그대로). 해요체, 재촉하지 않는다. */
export function newArticleCopy(article: Pick<Article, "title">): { title: string; body: string } {
  const t = article.title.trim();
  return { title: "매거진에 새 글이 올라왔어요", body: t.length > 120 ? `${t.slice(0, 119)}…` : t };
}

export function newArticleRows(article: Pick<Article, "id" | "kind" | "title">, userIds: string[]): NotificationInsert[] {
  const copy = newArticleCopy(article);
  const payload: NewArticlePayload = { articleId: article.id, articleKind: article.kind };
  return userIds.map((userId) => ({
    userId,
    kind: NEW_ARTICLE,
    title: copy.title,
    body: copy.body,
    payload: { ...payload },
    dedupeKey: newArticleKey(userId, article.id),
  }));
}

export function payloadOf(n: Pick<NotificationLog, "payload">): NewArticlePayload {
  return n.payload as unknown as NewArticlePayload;
}

/**
 * APNs 본문. iOS userInfo: kind "article", articleId. slug는 없다 — 지금 iOS PushLanding(userInfo:)은 slug가 없으면
 * nil이라 눌렀을 때 앱만 열린다. 글로 바로 가려면 iOS가 `case "article"`을 더한다(Roam-ios 따로 작업).
 */
export function newArticleApnsBody(n: Pick<NotificationLog, "title" | "body" | "payload">): Record<string, unknown> {
  const p = payloadOf(n);
  return {
    aps: { alert: { title: n.title, body: n.body }, sound: "default" },
    kind: "article",
    articleId: p.articleId,
  };
}

// --- 넣기 ----------------------------------------------------------------------------

export interface EnqueueReport {
  articleId: string;
  /** 공개 글이 아니라 넣지 않음(승인 전, 사진 없음). */
  skipped: string | null;
  candidates: number;
  /** 받지 않는 사람(켜지 않았거나 끈 사람). */
  optedOut: number;
  inserted: number;
  preview: NotificationInsert[];
}

export async function enqueueNewArticle(
  repo: Repository,
  article: Article,
  opts: { dryRun?: boolean } = {},
): Promise<EnqueueReport> {
  const out: EnqueueReport = { articleId: article.id, skipped: null, candidates: 0, optedOut: 0, inserted: 0, preview: [] };
  if (!isPublishable(article)) {
    out.skipped = "공개 글이 아니에요(승인 전이거나 허락 받은 사진이 없음)";
    return out;
  }
  const users = await repo.listPushUserIds();
  const want = await usersWanting(repo, NEW_ARTICLE, users);
  const wanted = users.filter((u) => want.has(u));
  out.candidates = users.length;
  out.optedOut = users.length - wanted.length;
  const rows = newArticleRows(article, wanted);
  if (opts.dryRun) {
    const existing = new Set(rows.length ? await repo.listExistingNotificationKeys(rows.map((r) => r.dedupeKey)) : []);
    out.preview = rows.filter((r) => !existing.has(r.dedupeKey));
    out.inserted = out.preview.length;
    return out;
  }
  out.inserted = (await repo.insertNotifications(rows)).length;
  return out;
}

// --- 보내기 ---------------------------------------------------------------------------

export interface DeliverReport {
  queuedBefore: number;
  sentRows: number;
  mutedRows: number;
  expiredRows: number;
  noDeviceRows: number;
  failedRows: number;
  heldRows: number;
  heldReason: string | null;
  revokedTokens: number;
  planned: { userId: string; devices: number; articleId: string; title: string; body: string }[];
}

export async function deliverNewArticles(
  repo: Repository,
  opts: { now?: Date; sender: PushSender | null; dryRun?: boolean; onlyArticleId?: string; extra?: NotificationLog[] },
): Promise<DeliverReport> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const dryRun = opts.dryRun ?? false;
  const out: DeliverReport = {
    queuedBefore: 0,
    sentRows: 0,
    mutedRows: 0,
    expiredRows: 0,
    noDeviceRows: 0,
    failedRows: 0,
    heldRows: 0,
    heldReason: null,
    revokedTokens: 0,
    planned: [],
  };
  const hold = (n: number, reason: string) => {
    out.heldRows += n;
    out.heldReason ??= reason;
  };
  let queued = [...(await repo.listQueuedNotifications(NEW_ARTICLE)), ...(opts.extra ?? [])];
  if (opts.onlyArticleId) queued = queued.filter((n) => payloadOf(n).articleId === opts.onlyArticleId);
  out.queuedBefore = queued.length;
  if (queued.length === 0) return out;

  const expire = async (rows: NotificationLog[]) => {
    if (!rows.length) return;
    if (!dryRun) await repo.updateNotifications(rows.map((r) => r.id), { status: "expired" });
    out.expiredRows += rows.length;
  };

  // 오래된 줄은 새 소식이 아니다.
  const stale = queued.filter((n) => now.getTime() - Date.parse(n.createdAt) > NEW_ARTICLE_STALE_MS);
  await expire(stale);
  queued = queued.filter((n) => !stale.includes(n));

  // 글이 지금도 공개인가. 아니면(되돌림, 반려) 버리고, 다룬 행사를 안 올렸으면(0101) 남긴다.
  const ids = [...new Set(queued.map((n) => payloadOf(n).articleId))];
  const articles = new Map<string, Article>();
  for (const id of ids) {
    const a = await repo.getArticle(id);
    if (a) articles.set(id, a);
  }
  const visible = new Set(
    (await withPublishedFairsOnly(repo, [...articles.values()].filter(isPublishable))).map((a) => a.id),
  );
  const gone = queued.filter((n) => {
    const a = articles.get(payloadOf(n).articleId);
    return !a || !isPublishable(a);
  });
  await expire(gone);
  queued = queued.filter((n) => !gone.includes(n));
  const hidden = queued.filter((n) => !visible.has(payloadOf(n).articleId));
  if (hidden.length) hold(hidden.length, "다룬 행사를 서비스에 안 올림");
  queued = queued.filter((n) => visible.has(payloadOf(n).articleId));
  if (queued.length === 0) return out;

  // 받지 않는 사람(넣은 뒤 끈 사람): 보내는 시점의 설정으로. 알림함에 싣지 않으니 muted로만 표시한다.
  const users = [...new Set(queued.map((n) => n.userId))];
  const want = await usersWanting(repo, NEW_ARTICLE, users);
  const muted = queued.filter((n) => !want.has(n.userId));
  if (muted.length) {
    if (!dryRun) await repo.updateNotifications(muted.map((n) => n.id), { status: "muted" });
    out.mutedRows += muted.length;
    queued = queued.filter((n) => want.has(n.userId));
  }
  if (queued.length === 0) return out;

  if (!inSendWindow(now)) {
    hold(queued.length, "조용한 시간(한국 10시~20시 밖)");
    return out;
  }

  const live = [...new Set(queued.map((n) => n.userId))];
  const [devices, sentToday] = await Promise.all([
    repo.listActivePushDevices(live),
    repo.listUsersSentSince(NEW_ARTICLE, live, kstDayStartIso(now)),
  ]);
  const devicesBy = new Map<string, typeof devices>();
  for (const d of devices) if (d.userId) devicesBy.set(d.userId, [...(devicesBy.get(d.userId) ?? []), d]);
  const already = new Set(sentToday);

  // 사람마다 가장 최근 글 하나만 오늘 보낸다. 나머지는 내일(3일 지나면 버림).
  const byUser = new Map<string, NotificationLog[]>();
  for (const n of queued) byUser.set(n.userId, [...(byUser.get(n.userId) ?? []), n]);
  for (const [userId, rows] of byUser) {
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (already.has(userId)) {
      hold(rows.length, "오늘 이미 새 글 알림을 받은 사람은 내일로");
      continue;
    }
    const [row, ...later] = rows;
    if (later.length) hold(later.length, "새 글 알림은 하루 한 번");
    const mine = devicesBy.get(userId) ?? [];
    if (mine.length === 0) {
      if (!dryRun) await repo.updateNotifications([row.id], { status: "no_device" });
      out.noDeviceRows++;
      continue;
    }
    if (dryRun || !opts.sender) {
      out.planned.push({ userId, devices: mine.length, articleId: payloadOf(row).articleId, title: row.title, body: row.body });
      if (!dryRun) hold(1, "APNs 미설정");
      continue;
    }
    const batchId = randomUUID();
    const results: PushResult[] = [];
    for (const d of mine) {
      const r = await opts.sender.send(
        { token: d.token, environment: d.environment },
        { body: newArticleApnsBody(row), collapseId: `article-${payloadOf(row).articleId}`.slice(0, 64), expiresAt: Math.floor(now.getTime() / 1000) + 86_400 },
      );
      results.push(r);
      if (!r.ok && r.tokenDead) {
        await repo.revokePushDevice(d.token);
        out.revokedTokens++;
      }
    }
    if (results.some((r) => r.ok)) {
      await repo.updateNotifications([row.id], { status: "sent", batchId, sentAt: nowIso, error: null });
      out.sentRows++;
      continue;
    }
    const fails = results.filter((r): r is Extract<PushResult, { ok: false }> => !r.ok);
    const reason = fails.map((f) => f.reason).join(", ").slice(0, 400);
    if (fails.every((f) => f.tokenDead)) {
      await repo.updateNotifications([row.id], { status: "no_device", batchId, error: reason });
      out.noDeviceRows++;
    } else if (fails.some((f) => f.retryable)) {
      await repo.updateNotifications([row.id], { status: "queued", error: reason });
      hold(1, "일시 실패, 다음 번에 다시");
    } else {
      await repo.updateNotifications([row.id], { status: "failed", batchId, error: reason });
      out.failedRows++;
    }
  }
  return out;
}

/**
 * 승인 직후 한 번: 넣고 그 글만 바로 보낸다. 실패해도 승인은 그대로다(응답 뒤에 돌기 때문에 던지지 않고 로그만).
 * 0103 적용 전이면 넣기가 kind 제약에 걸린다 — 경고만 남긴다.
 */
export async function pushNewArticle(
  repo: Repository,
  articleId: string,
  opts: { sender: PushSender | null; now?: Date },
): Promise<{ enqueue: EnqueueReport | null; deliver: DeliverReport | null; error?: string }> {
  try {
    const article = await repo.getArticle(articleId);
    if (!article) return { enqueue: null, deliver: null, error: "아티클 없음" };
    const enqueue = await enqueueNewArticle(repo, article);
    if (enqueue.skipped) return { enqueue, deliver: null };
    const deliver = await deliverNewArticles(repo, { now: opts.now, sender: opts.sender, onlyArticleId: articleId });
    return { enqueue, deliver };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`[new-article] 새 글 알림 실패(승인은 그대로): ${message}`);
    return { enqueue: null, deliver: null, error: message };
  }
}
