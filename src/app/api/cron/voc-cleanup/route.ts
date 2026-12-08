import { ok } from "@/lib/api/http";
import { cronBeat } from "@/lib/ops/cron-beat";
import { hasSupabase } from "@/lib/env";
import { getRepository } from "@/lib/repositories";
import { runVocCleanup, vocCleanupSummary } from "@/lib/voc/cleanup";

/**
 * VOC로 안 간 인스타 댓글과 메일 후보를 받은 지 90일 뒤 지운다(PRD 인터뷰 16). Vercel Cron이 매일 18:45 UTC(한국 새벽 3시 45분)에 부른다.
 * 카드뉴스 사진 정리(3시 30분)와 겹치지 않게 15분 뒤다. 규칙은 lib/voc/cleanup.ts 한 곳이다.
 * 결정 기록: docs/decisions/2026-12-09_VOC-인스타-댓글-저장과-고르기.md
 *
 * 지우는 잡이라 storage-cleanup처럼 CRON_SECRET이 없으면 돌지 않는다(401). 표가 없으면(0097, 0098 적용 전) 그 종류는 건너뛰고 200.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!hasSupabase) return ok({ status: "skipped", note: "supabase 미설정" });

  const startedAt = new Date().toISOString();
  try {
    const report = await runVocCleanup(await getRepository(), { now: new Date(), apply: true });
    const summary = vocCleanupSummary(report);
    console.log(`[voc-cleanup] ${summary}`);
    await cronBeat("voc-cleanup", startedAt, { ok: true, summary });
    return ok({ cutoff: report.cutoff, comments: report.comments, mail: report.mail, removed: report.removed });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[voc-cleanup] ${message}`);
    await cronBeat("voc-cleanup", startedAt, { ok: false, error: e });
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
}
