import { NextResponse } from "next/server";
import { getUserId } from "@/lib/api/http";
import { clientIp } from "@/lib/api/rate-limit";
import { getRepository } from "@/lib/repositories";
import { feedbackLimiter } from "@/lib/voc/limiter";
import { feedbackInputSchema } from "@/lib/voc/schema";

/**
 * 앱 안 의견 보내기(0091, 2026-12-08). 로그인 없이 받는다. **iOS와 같이 쓰는 계약**이다(`docs/api/feedback.md`).
 * - 201 `{ ok: true }` / 400 `{ error }` / 429 `{ error: "rate-limited" }` / 503 `{ error: "not-ready" }`(0091 적용 전)
 * - 로그인한 분이면(쿠키나 Bearer) 계정 id를 붙인다.
 * - 원문은 어디에도 로그로 남기지 않는다. 실패 로그에도 글을 싣지 않는다.
 * 앱 공통 envelope(`{ data }`) 대신 이 모양인 건 iOS와 정한 계약이라서다.
 */

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "bad-json" }, 400);
  }
  const parsed = feedbackInputSchema.safeParse(raw);
  if (!parsed.success) {
    // 어느 칸이 틀렸는지만 알린다(값은 돌려주지 않는다).
    const field = String(parsed.error.issues[0]?.path[0] ?? "body");
    return json({ error: `invalid-${field}` }, 400);
  }
  const input = parsed.data;

  const ip = clientIp(req.headers);
  const keys = [ip && `ip:${ip}`, input.deviceId && `device:${input.deviceId}`].filter(Boolean) as string[];
  if (!feedbackLimiter.take(keys)) return json({ error: "rate-limited" }, 429);

  let userId: string | null = null;
  try {
    userId = await getUserId();
  } catch {
    // 신원을 못 읽어도 의견은 받는다(익명으로).
  }

  try {
    const repo = await getRepository();
    const row = {
      entry: input.entry,
      platform: input.platform,
      text: input.text,
      appVersion: input.appVersion,
      exhibitionSlug: input.exhibitionSlug,
      screen: input.screen,
      deviceId: input.deviceId,
      userId,
    };
    let saved: "saved" | "not-ready";
    try {
      saved = await repo.insertVocFeedback(row);
    } catch (e) {
      // Bearer로 온 계정이 app_user에 아직 없으면 외래 키 오류(23503)가 난다. 의견은 계정 없이 한 번만 다시 넣는다.
      if (!userId || !isForeignKeyError(e)) throw e;
      saved = await repo.insertVocFeedback({ ...row, userId: null });
    }
    if (saved === "not-ready") return json({ error: "not-ready" }, 503);
  } catch (e) {
    // 원문이 섞여 들어갈 수 있는 값은 지우고 남긴다.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[feedback] 저장 실패", msg.split(input.text).join("[원문]"));
    return json({ error: "failed" }, 500);
  }
  return json({ ok: true }, 201);
}

/** 저장소 쓰기 실패 문구는 "… (코드)"로 끝난다(supabase/repository.ts maybeWrote). 외래 키 위반은 23503. */
function isForeignKeyError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "23503" || (e instanceof Error && /\(23503\)/.test(e.message));
}
