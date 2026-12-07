import { ok } from "@/lib/api/http";
import { cronBeat } from "@/lib/ops/cron-beat";
import { createServiceClient } from "@/lib/supabase/server";
import { env, hasSupabase } from "@/lib/env";
import { createTokenStore, loadIgToken } from "@/lib/instagram/token";
import { collectInsights, graphGetter } from "@/lib/instagram/insights";
import { getInsightsStore, igGraphVersion } from "@/lib/instagram/insights-server";

/**
 * 인스타 성과 수집(0088, docs/decisions/2026-12-08_인스타-성과-수집.md). Vercel Cron이 매일 13시 30분(KST)에 부른다 —
 * 13시 토큰 갱신 다음. 계정 숫자 하루치와 최근 30일 게시물 숫자를 쌓는다(192시간 안은 매일, 그 뒤는 일주일에 한 번).
 *
 * 인증은 다른 cron과 같다(`Authorization: Bearer $CRON_SECRET`). 토큰은 기존 로더(ig_token > env)로만 구하고,
 * 응답과 실행 기록에 싣지 않는다. 실패하면 500 — Vercel cron 로그에 [ig-insights]로 남는다.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!hasSupabase) return ok({ status: "skipped", note: "supabase 미설정" });

  const startedAt = new Date().toISOString();
  try {
    const token = await loadIgToken(createTokenStore(createServiceClient()), env.IG_ACCESS_TOKEN);
    if (!token) throw new Error("인스타 토큰이 없어요");
    const result = await collectInsights({ get: graphGetter({ token, version: igGraphVersion() }), store: getInsightsStore() });
    console.log(`[ig-insights] ${JSON.stringify(result)}`);
    await cronBeat("ig-insights", startedAt, { ok: true });
    return ok(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[ig-insights] ${message}`);
    // 토큰을 다루는 잡이라 오류 문장을 DB에 옮기지 않는다(ig-token-refresh와 같다).
    await cronBeat("ig-insights", startedAt, { ok: false, error: e, safeError: "인스타 성과 수집 실패(Vercel 로그 [ig-insights] 확인)" });
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
}
