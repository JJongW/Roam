import "server-only";
import { getRepository } from "@/lib/repositories";
import { parseApprovers } from "@/lib/articles/slack";
import { createSlackClient } from "@/lib/slack/client";
import { todayISO } from "@/lib/exhibition/current";
import { getPenguinStore } from "./store";
import type { PenguinDeps } from "./handle";
import { asideUserIdOf } from "@/lib/slack/mentions";

/**
 * 서버(Vercel)에서 펭귄을 돌리는 실제 의존성. env 이름은 값 없이 여기와 결정 문서에만 적는다.
 * - SLACK_PENGUIN_BOT_TOKEN: 스레드 답장(chat.postMessage). 2026-12-02까지 맥 worker .env에만 있었다 → Vercel에 더한다
 * - SLACK_APPROVER_USER_IDS: 명령을 쓸 수 있는 사람(Ted와 동업자)
 * - SLACK_ASIDE_USER_ID: Aside가 쓰는 슬랙 계정 id(U…) = Ted 계정(2026-12-22 Ted 결정). 이 계정 글 가운데 [Aside]로 시작하는 것만
 *   Aside 글이다(lib/penguin/events.ts). 없으면 Aside 글을 받지 않고 [보내 주세요]도 넘기지 못한다. SLACK_ASIDE_BOT_ID는 더 읽지 않는다
 * 초안은 여기서 쓰지 않는다. 대기열(job 표, lib/penguin/job.ts)에 넣으면 맥 워커(worker/penguin.ts)가
 * Ted 맥의 claude -p(구독)로 쓴다. 그래서 Vercel에는 Claude 관련 env가 없다(2026-12-02 Ted).
 *
 * 아이콘: Vercel 함수 번들에는 public/ 파일이 없을 수 있어 파일 검사(iconFileExists) 대신 늘 붙인다.
 * public/slack-bots/penguin.png는 main에 들어 있고 roam.ai.kr/slack-bots/penguin.png로 나간다.
 */
export async function penguinDeps(env: Record<string, string | undefined> = process.env): Promise<PenguinDeps> {
  const slack = createSlackClient({ bot: "penguin", env, hasIcon: () => true });
  return {
    repo: await getRepository(),
    store: getPenguinStore(),
    post: async ({ channel, threadTs, text, blocks }) => {
      const r = await slack.postMessage({ channel, threadTs, text, blocks });
      return { ts: r.ts };
    },
    approvers: parseApprovers(env.SLACK_APPROVER_USER_IDS),
    asideUserId: asideUserIdOf(env),
    today: todayISO(),
    nowMs: Date.now(),
  };
}

export function penguinSlack(env: Record<string, string | undefined> = process.env) {
  return createSlackClient({ bot: "penguin", env, hasIcon: () => true });
}
