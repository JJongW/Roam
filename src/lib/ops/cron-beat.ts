import { getRepository } from "@/lib/repositories";
import { firstLine, recordRun } from "./heartbeat";

/**
 * Vercel Cron 한 번을 bot_heartbeat(0085)에 남긴다(관리자 자동화 화면의 Vercel Cron 카드). 던지지 않는다.
 * 성공이면 summary(한 줄)를 같이 남길 수 있다. error를 그대로 남기지 않을 곳(토큰을 다루는 잡)은 safeError로 뭉뚱그린 문장을 준다.
 */
export async function cronBeat(
  name: string,
  startedAt: string,
  result: { ok: true; summary?: string } | { ok: false; error: unknown; safeError?: string },
) {
  try {
    await recordRun(await getRepository(), {
      bot: `cron:${name}`,
      kind: "run",
      ok: result.ok,
      summary: result.ok ? (result.summary ?? null) : null,
      error: result.ok ? null : (result.safeError ?? firstLine(result.error)),
      host: "vercel",
      startedAt,
    });
  } catch (e) {
    console.error(`[heartbeat] cron:${name} 기록 실패: ${firstLine(e)}`);
  }
}
