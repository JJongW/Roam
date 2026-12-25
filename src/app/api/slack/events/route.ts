import { NextResponse, after } from "next/server";
import { appIdMatches, matchSlackApp } from "@/lib/slack/bots";
import { screenEnvelope, type SlackEnvelope } from "@/lib/penguin/events";
import { runPenguinEvent } from "@/lib/penguin/handle";
import { penguinDeps } from "@/lib/penguin/server";

/**
 * 슬랙 Events API. 우편펭귄 앱의 Event Subscriptions Request URL이 여기다(https://roam.ai.kr/api/slack/events).
 * 2026-12-02 Ted: 펭귄은 #연락에서 바로 답하는 대화 봇이다. 5분 폴링이 아니라 이벤트로 받는다.
 * 설계: docs/decisions/2026-12-02_우편펭귄-대화.md
 *
 * - 서명은 /api/slack/interactions와 같은 matchSlackApp으로 본다. 맞은 비밀값이 penguin일 때만 받는다.
 * - url_verification(처음 주소를 넣을 때)은 서명을 본 뒤 challenge를 그대로 돌려준다.
 * - 슬랙은 3초 안에 200을 기다린다. 처리는 응답 뒤 after()에서 한다(maxDuration 안에서 돈다).
 * - 재전송(X-Slack-Retry-Num)은 바로 200으로 끝낸다. 첫 전송을 after에서 이미 처리하고 있다.
 *   그래도 같은 event_id가 두 번 오면 slack_event_seen(0080) 선점으로 한 번만 처리한다.
 * - 봇 글(bot_id), 펭귄 자신의 글, 고친 글과 지운 글(subtype)은 무시한다. Aside는 Ted 계정으로 쓰고 글 앞에 [Aside]를 붙인다
 *   (SLACK_ASIDE_USER_ID = Ted 계정 id, 2026-12-22 Ted 결정). 판단은 lib/penguin/events.ts 한 곳에 있다.
 * 조용히 끝나는 길마다 "[penguin]" 머리로 이유를 남긴다(값과 비밀값은 빼고 이름과 이유만).
 */
export const maxDuration = 60;

export async function POST(req: Request) {
  const rawBody = await req.text();
  const v = matchSlackApp({
    env: process.env,
    timestamp: req.headers.get("x-slack-request-timestamp"),
    signature: req.headers.get("x-slack-signature"),
    rawBody,
  });
  if (!v.ok && v.reason === "no-secret") {
    console.warn("[penguin] 서명 비밀값이 하나도 없음");
    return new NextResponse(null, { status: 404 });
  }
  if (!v.ok) {
    console.warn("[penguin] 서명 실패", { reason: v.reason });
    return NextResponse.json({ error: v.reason }, { status: 401 });
  }
  if (v.app !== "penguin") {
    console.warn("[penguin] 펭귄 앱이 아님", { app: v.app });
    return NextResponse.json({ error: "app" }, { status: 403 });
  }

  let body: SlackEnvelope;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "body" }, { status: 400 });
  }
  if (!appIdMatches(v.app, body.api_app_id, process.env)) {
    console.warn("[penguin] 앱 id가 다름", { apiAppId: body.api_app_id ?? null });
    return NextResponse.json({ error: "app" }, { status: 401 });
  }
  if (body.type === "url_verification") return NextResponse.json({ challenge: body.challenge ?? "" });

  if (req.headers.get("x-slack-retry-num")) {
    console.info("[penguin] 재전송 무시", { retry: req.headers.get("x-slack-retry-num"), reason: req.headers.get("x-slack-retry-reason") });
    return new NextResponse(null, { status: 200 });
  }

  const s = screenEnvelope(body, process.env);
  if (!s.ok) {
    if (s.reason !== "bot" && s.reason !== "self" && s.reason !== "subtype") console.info("[penguin] 건너뜀", { reason: s.reason });
    return new NextResponse(null, { status: 200 });
  }

  after(async () => {
    try {
      const outcome = await runPenguinEvent(s.eventId, s.message, await penguinDeps());
      console.info("[penguin] 처리함", { outcome });
    } catch (e) {
      console.error("[penguin] 처리 실패", { error: e instanceof Error ? e.message : String(e) });
    }
  });
  return new NextResponse(null, { status: 200 });
}
