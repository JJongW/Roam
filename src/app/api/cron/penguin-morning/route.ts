import { ok } from "@/lib/api/http";
import { cronBeat } from "@/lib/ops/cron-beat";
import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { runPenguinMorning } from "@/lib/penguin/morning";
import { getPenguinStore } from "@/lib/penguin/store";
import { penguinSlack } from "@/lib/penguin/server";

/**
 * 우편펭귄 아침 요약. Vercel Cron이 매일 00:00 UTC(한국 9시대)에 부른다(Hobby 플랜은 그 시간 안 아무 때나).
 * 왜 맥 launchd가 아닌가: 대화(/api/slack/events)가 Vercel에서 돌아 펭귄 봇 토큰이 Vercel에도 있어야 한다.
 * 같은 자리에서 돌리면 토큰과 목록 번호 저장소(penguin_list)가 한 곳이다. 맥이 꺼져 있어도 온다.
 * 결정 기록: docs/decisions/2026-12-02_우편펭귄-대화.md
 *
 * 인증은 다른 cron과 같다(`Authorization: Bearer $CRON_SECRET`, 설정돼 있으면 검사).
 * 봇 토큰이 없으면 보내지 않고 skipped로 끝낸다.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!process.env.SLACK_PENGUIN_BOT_TOKEN) return ok({ status: "skipped", note: "SLACK_PENGUIN_BOT_TOKEN 없음" });
  const startedAt = new Date().toISOString();
  try {
    const slack = penguinSlack();
    // 채널 id를 먼저 알아 둔다. 지난 목록과 같으면 한 줄만 올린다(runPenguinMorning).
    const channel = await slack.findChannelId();
    const report = await runPenguinMorning({
      repo: await getRepository(),
      store: getPenguinStore(),
      today: todayISO(),
      channel,
      post: ({ text }) => slack.postMessage({ channel, text }),
    });
    console.log(`[penguin-morning] ${JSON.stringify(report)}`);
    await cronBeat("penguin-morning", startedAt, { ok: true });
    return ok(report);
  } catch (e) {
    console.error("[penguin-morning] 실패", { error: e instanceof Error ? e.message : String(e) });
    await cronBeat("penguin-morning", startedAt, { ok: false, error: e });
    return new Response("error", { status: 500 });
  }
}
