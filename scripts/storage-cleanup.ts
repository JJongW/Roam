/**
 * 게시를 마친 카드뉴스 편의 Storage 사진 정리 — `npm run storage:cleanup -- [--apply] [--limit <개수>] [--all] [--now <ISO>]`.
 *
 * 기본은 드라이런이다. 지울 목록과 개수, 용량 합만 찍고 아무것도 지우지 않는다. `--apply`일 때만 지운다.
 * 규칙: 게시(posted)하고 7일 지난 편의 ig-publish, card-preview 사진. 어느 편 것인지 모르는 사진은 만든 지 30일 지난 것만.
 * 편 줄(card_news_episode), 미리보기 줄(card_news_preview), 승인 기록(card_news_approval)은 지우지 않는다.
 * 매일 도는 쪽은 Vercel Cron `/api/cron/storage-cleanup`이다. 결정 기록: docs/decisions/2026-12-08_카드뉴스-사진-정리.md
 *
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다(brand-appear:dry-run과 같은 길). 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config as loadEnv } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { runCleanupCli } from "@/lib/card-news/storage-cleanup-cli";
import { supabaseCleanupData, supabaseCleanupStorage } from "@/lib/card-news/storage-cleanup-server";

function findEnvPath(): string | null {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  return existsSync(main) ? main : null;
}
const envPath = findEnvPath();
if (envPath) loadEnv({ path: envPath, quiet: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("✗ NEXT_PUBLIC_SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY가 필요해요(.env 또는 셸 환경변수)");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const code = await runCleanupCli(process.argv.slice(2), {
  storage: supabaseCleanupStorage(db),
  data: supabaseCleanupData(db),
  out: (l) => console.log(l),
  now: () => new Date(),
}).catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  return 1;
});
process.exit(code);
