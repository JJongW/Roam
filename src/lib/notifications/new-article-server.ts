// 승인 라우트가 응답 뒤(after)에 부르는 새 글 알림. 저장소와 APNs를 여기서 만든다(라우트를 얇게).
import "server-only";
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
