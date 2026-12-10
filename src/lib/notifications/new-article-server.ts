// 승인 라우트가 응답 뒤(after)에 부르는 새 글 알림. 저장소와 APNs를 여기서 만든다(라우트를 얇게).
import "server-only";
import { after } from "next/server";
import { getRepository } from "@/lib/repositories";
import { hasSupabase } from "@/lib/env";
import { apnsConfigFromEnv, createApnsSender } from "./apns";
import { pushNewArticle } from "./new-article";

export async function pushNewArticleAfterApproval(articleId: string): Promise<void> {
  if (!hasSupabase) return;
  const cfg = apnsConfigFromEnv();
  const sender = cfg.ok ? createApnsSender(cfg.config) : null;
  try {
    const r = await pushNewArticle(await getRepository(), articleId, { sender });
    console.log(
      `[new-article] ${JSON.stringify({
        articleId,
        apns: cfg.ok ? "ready" : "missing",
        enqueue: r.enqueue && { ...r.enqueue, preview: undefined },
        deliver: r.deliver && { ...r.deliver, planned: r.deliver.planned.length },
        error: r.error,
      })}`,
    );
  } finally {
    sender?.close();
  }
}

/**
 * 승인 라우트가 부른다: 응답 뒤(after)에 새 글 알림을 건다. 승인은 이미 저장됐으니 여기서 던지면 안 된다 —
 * 요청 범위 밖(테스트, 스크립트)에서 after가 던지면 경고만 남기고 넘어간다.
 */
export function scheduleNewArticlePush(articleId: string): void {
  try {
    after(() => pushNewArticleAfterApproval(articleId));
  } catch (e) {
    console.warn(`[new-article] 새 글 알림을 걸지 못했어요(승인은 그대로): ${e instanceof Error ? e.message : String(e)}`);
  }
}
