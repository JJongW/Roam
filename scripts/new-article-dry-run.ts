/**
 * 새 글 알림 드라이런 — 이 글을 지금 승인하면 누구에게 갈지 찍는다. **쓰지도 보내지도 않는다.**
 *
 *   npm run new-article:dry-run -- --article <아티클 id> [--now <ISO>]
 *
 * - `.env`를 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다. 사용자 id는 앞 8자만.
 * - 승인 전(draft) 글이면 승인됐다고 치고 본다. 0103 전이면 알림 표의 새 글 줄은 비어 있다고 본다.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config as loadEnv } from "dotenv";

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const articleId = one("--article");
const now = one("--now") ? new Date(one("--now")!) : new Date();
if (!articleId) {
  console.error("✗ --article <아티클 id>가 필요해요");
  process.exit(1);
}

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
const { enqueueNewArticle, deliverNewArticles } = await import("@/lib/notifications/new-article");
const { inSendWindow } = await import("@/lib/notifications/brand-appear");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 드라이런이 아니라 멈춰요");
  process.exit(1);
}

const WRITES = new Set(["insertNotifications", "updateNotifications", "revokePushDevice", "setNotificationPref", "decideArticle"]);
const real = await getRepository();
const repo = new Proxy(real, {
  get(target, prop, receiver) {
    const v = Reflect.get(target, prop, receiver);
    if (typeof prop !== "string" || typeof v !== "function") return v;
    if (WRITES.has(prop)) return () => Promise.reject(new Error(`드라이런에서 쓰기(${prop})가 불렸어요. 멈춰요`));
    if (prop === "listQueuedNotifications" || prop === "listExistingNotificationKeys" || prop === "listUsersSentSince")
      return async (...args: unknown[]) => (await v.apply(target, args).catch(() => [])) as unknown;
    return v.bind(target);
  },
});

const found = await repo.getArticle(articleId);
if (!found) {
  console.error(`✗ 아티클 ${articleId}을 찾지 못했어요`);
  process.exit(1);
}
const article = found.status === "draft" ? { ...found, status: "approved" as const, decidedAt: now.toISOString() } : found;
const e = await enqueueNewArticle(repo, article, { dryRun: true });
const short = (id: string) => id.slice(0, 8);
console.log(`새 글 알림 드라이런 (쓰지도 보내지도 않음) — ${article.title} [${found.status}]`);
if (e.skipped) {
  console.log(`  넣지 않음: ${e.skipped}`);
  process.exit(0);
}
console.log(`  기기 있는 사람 ${e.candidates}명, 새 글 알림 안 켠(또는 끈) 사람 ${e.optedOut}명 → 새로 넣을 줄 ${e.inserted}`);
const extra = e.preview.map((r, i) => ({ ...r, id: `dry-${i}`, status: "queued" as const, createdAt: now.toISOString() }));
const d = await deliverNewArticles(repo, { now, sender: null, dryRun: true, onlyArticleId: articleId, extra });
console.log(`  지금(${now.toISOString()}, 보내는 시간 안: ${inSendWindow(now) ? "예" : "아니요"}) 보내면: 푸시 ${d.planned.length}명, 남김 ${d.heldRows}${d.heldReason ? `(${d.heldReason})` : ""}, 버림 ${d.expiredRows}`);
for (const p of d.planned) console.log(`  → ${short(p.userId)} 기기 ${p.devices}대: ${p.title} / ${p.body}`);
