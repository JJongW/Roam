/**
 * 올라간 편 자동 잇기 — 맥 launchd(kr.roam.card-news-autolink)가 10분마다 부른다(2026-12-22).
 * Vercel Hobby 플랜은 cron을 하루 한 번만 받아서, 10분 주기는 여기서 맡고 Vercel Cron(/api/cron/card-news-autolink)은 밤에 한 번 메운다.
 * 같은 함수(lib/card-news/autolink-server.ts)를 부른다. 설계: docs/decisions/2026-12-22_카드뉴스-어드민-자동잇기-게시알림-확답.md
 *
 *   npm run card-news:autolink              드라이런(기본): 고칠 것만 찍는다. 운영 DB에 쓰지 않는다
 *   npm run card-news:autolink -- --apply   쓴다(launchd)
 *
 * 인스타 토큰은 기존 로더(ig_token > env)로만 구하고 출력하지 않는다. 설치는 Ted 확인 뒤(worker/launchd/kr.roam.card-news-autolink.plist).
 */
import { config as loadEnv } from "dotenv";
import { runWithHeartbeat } from "./heartbeat";

// 맨 Node라 .env를 직접 읽는다(값은 출력하지 않는다). repositories가 env를 읽기 전이어야 한다(voc.ts와 같은 이유).
loadEnv({ quiet: true });
process.env.ROAM_WORKER = "1";

const APPLY = process.argv.includes("--apply");

async function main() {
  const { getRepository } = await import("@/lib/repositories");
  const { getIgGraph } = await import("@/lib/instagram/insights-server");
  const { autoLinkSummary, runCardNewsAutoLink } = await import("@/lib/card-news/autolink-server");
  const repo = await getRepository();
  const report = await runCardNewsAutoLink({ repo, graph: await getIgGraph(), apply: APPLY });
  const summary = autoLinkSummary(report);
  const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
  console.log(`[${stamp}] 카드뉴스 자동 잇기 ${summary}`);
  for (const l of report.lines) console.log(`  ${l}`);
  for (const n of report.notes) console.log(`  ! ${n}`);
  if (report.mediaError || report.boardError) throw new Error(summary);
  return summary;
}

// 드라이런은 자동화 화면 기록을 남기지 않는다.
void runWithHeartbeat("card-news-autolink", main, { skip: !APPLY }).catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
