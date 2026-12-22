import { ok } from "@/lib/api/http";
import { cronBeat } from "@/lib/ops/cron-beat";
import { hasSupabase } from "@/lib/env";
import { getRepository } from "@/lib/repositories";
import { getIgGraph } from "@/lib/instagram/insights-server";
import { autoLinkSummary, runCardNewsAutoLink } from "@/lib/card-news/autolink-server";

/**
 * 올라간 편 자동 잇기(2026-12-22, lib/card-news/autolink.ts). Aside가 10분 루틴에서 돌리던 임시 훅(admin-sync.ts)을 서버로 옮겼다.
 * 인스타 최근 게시물을 편에 잇고, 빈 media id와 빈 올릴 시각을 채우고, 연락 보드 체크와 허락 범위를 켠다. 끄거나 지우지 않는다.
 *
 * Vercel Hobby 플랜은 cron을 하루 한 번만 받는다(docs/decisions/2026-09-07_worker-runtime.md, 15분 주기로 배포가 통째로 실패한 적이
 * 있다). 그래서 여기는 매일 밤 한 번 빠진 것을 메우는 자리이고, 10분 주기는 맥 launchd(worker/card-news-autolink.ts)가 같은 함수로
 * 맡는다(설치는 Ted 확인 뒤). 인증은 다른 cron과 같다(`Authorization: Bearer $CRON_SECRET`). 토큰은 기존 로더로만 구하고 싣지 않는다.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!hasSupabase) return ok({ status: "skipped", note: "supabase 미설정" });

  const startedAt = new Date().toISOString();
  try {
    const repo = await getRepository();
    const report = await runCardNewsAutoLink({ repo, graph: await getIgGraph(), apply: true });
    const summary = autoLinkSummary(report);
    console.log(`[card-news-autolink] ${summary}`);
    // 게시물을 못 읽었거나 보드를 못 맞췄으면 실패로 남긴다(자동화 화면). 이미 쓴 것은 그대로 둔다.
    if (report.mediaError || report.boardError) {
      await cronBeat("card-news-autolink", startedAt, { ok: false, error: summary, safeError: summary });
    } else {
      await cronBeat("card-news-autolink", startedAt, { ok: true, summary });
    }
    return ok(report);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[card-news-autolink] ${message}`);
    // 토큰을 다루는 잡이라 오류 문장을 DB에 옮기지 않는다(ig-insights와 같다).
    await cronBeat("card-news-autolink", startedAt, { ok: false, error: e, safeError: "카드뉴스 자동 잇기 실패(Vercel 로그 [card-news-autolink] 확인)" });
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
}
