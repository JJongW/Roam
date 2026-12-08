import { ok } from "@/lib/api/http";
import { cronBeat } from "@/lib/ops/cron-beat";
import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { isMissingTableError } from "@/lib/repositories/errors";
import { CRON_DELETE_LIMIT, reportSummary, runStorageCleanup } from "@/lib/card-news/storage-cleanup";
import { supabaseCleanupData, supabaseCleanupStorage } from "@/lib/card-news/storage-cleanup-server";

/**
 * 게시를 마친 카드뉴스 편의 Storage 사진 정리. Vercel Cron이 매일 18:30 UTC(한국 새벽 3시 30분)에 부른다.
 * 다른 cron(한국 9시, 10시, 12시, 13시, 13시 30분)과 겹치지 않는 새벽이다.
 *
 * 규칙은 lib/card-news/storage-cleanup.ts 한 곳이다: 게시하고 7일 지난 편의 ig-publish, card-preview 사진,
 * 어느 편 것인지 모르는 사진은 만든 지 30일 지난 것만. 편, 미리보기, 승인 기록 줄은 지우지 않는다.
 * 한 번에 CRON_DELETE_LIMIT개까지만 지우고 남은 것은 다음 날 이어서 지운다.
 * 결정 기록: docs/decisions/2026-12-08_카드뉴스-사진-정리.md
 *
 * 지우는 잡이라 다른 cron과 달리 CRON_SECRET이 없으면 돌지 않는다(401). 카드뉴스 편 표(0084)가 없으면 503.
 */
// 다른 cron(brand-appear, penguin-morning)과 같은 60초. 이 프로젝트에서 쓰는 가장 긴 값이고, 더 길게 주면 플랜에 따라 배포가 막힐 수 있다.
// 목록(편, 미리보기, 두 버킷)을 다 읽은 뒤에야 지우기 시작하므로, 읽다가 시간이 다 되면 하나도 지우지 않고 끝난다.
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!hasSupabase) return ok({ status: "skipped", note: "supabase 미설정" });

  const startedAt = new Date().toISOString();
  try {
    const db = createServiceClient();
    const report = await runStorageCleanup({
      storage: supabaseCleanupStorage(db),
      data: supabaseCleanupData(db),
      now: new Date(),
      apply: true,
      limit: CRON_DELETE_LIMIT,
    });
    const summary = reportSummary(report);
    console.log(`[storage-cleanup] ${summary}`);
    await cronBeat("storage-cleanup", startedAt, { ok: true, summary });
    return ok({
      removed: report.removed,
      removedBytes: report.removedBytes,
      candidates: report.candidates.length,
      deferred: report.deferred,
      kept: report.keptLinked + report.keptUnlinked,
      missingBuckets: report.missingBuckets,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[storage-cleanup] ${message}`);
    if (isMissingTableError(e)) {
      await cronBeat("storage-cleanup", startedAt, { ok: false, error: e, safeError: "카드뉴스 편 표가 없어요(0084 적용 전)" });
      return new Response(JSON.stringify({ error: "카드뉴스 편 표가 없어요. 마이그레이션 0084를 먼저 적용해 주세요" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    await cronBeat("storage-cleanup", startedAt, { ok: false, error: e });
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
}
