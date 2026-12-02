import { NextResponse } from "next/server";
import { getRepository } from "@/lib/repositories";
import { decideArticle } from "@/lib/articles/decision";
import { parseApprovers, SLACK_ACTION, slackEscape } from "@/lib/articles/slack";
import type { ArticleAction } from "@/lib/articles/signed-link";
import { appIdMatches, matchSlackApp, type SlackApp } from "@/lib/slack/bots";
import { ACK_ACTION, ackedMessage } from "@/lib/slack/ack";
import { TOKKI_DONE, TOKKI_TOMORROW } from "@/lib/tokki/format";
import { handleTokkiButton } from "@/lib/tokki/button";

/**
 * 슬랙 앱 인터랙티브 버튼. 슬랙 앱의 Interactivity Request URL이 여기다.
 * 버튼이 있는 새 봇 셋(달력토끼, 우편펭귄, 점검비버)과 옛 워크스페이스 앱이 이 주소 하나를 같이 쓴다
 * (docs/decisions/2026-12-02_슬랙-봇-다섯과-점검비버.md).
 *
 * 켜지는 조건: SLACK_SIGNING_SECRET(옛 앱)이나 SLACK_{TOKKI,PENGUIN,BEAVER}_SIGNING_SECRET 중 하나라도 있어야 한다.
 * 하나도 없으면 404 — 설정 전엔 아무 요청도 받지 않는다.
 * 지키는 것:
 * - 서명(v0)과 5분 안의 시각을 검사한다. 맞은 비밀값이 곧 어느 앱인지다(matchSlackApp).
 *   SLACK_<BOT>_APP_ID를 넣었으면 payload의 api_app_id도 맞아야 한다.
 * - 처리기는 앱마다 허락된 것만 돈다(HANDLERS의 apps). 다른 앱의 버튼 이름을 흉내 내도 안 돈다.
 * - 아티클 결정은 누른 사람이 SLACK_APPROVER_USER_IDS에 있어야 한다. 비어 있으면 아무도 못 누른다.
 *   결정은 관리자 화면과 같은 decideArticle(draft일 때만 바뀜)을 지난다.
 * - 달력토끼 [다 했어요] [내일로]도 승인자만 할 일을 바꾼다(lib/tokki/button.ts).
 * 슬랙은 3초 안에 200을 기다린다. 결과 알림과 메시지 바꾸기는 response_url로 보낸다.
 */

interface Payload {
  type?: string;
  api_app_id?: string;
  user?: { id?: string };
  actions?: { action_id?: string; value?: string }[];
  response_url?: string;
  message?: { text?: string; blocks?: unknown[] };
}

type Handler = {
  apps: SlackApp[];
  run: (p: Payload, act: { action_id?: string; value?: string }) => Promise<Record<string, unknown> | null>;
};

async function tokkiButton(p: Payload, act: { action_id?: string; value?: string }) {
  return handleTokkiButton({
    repo: await getRepository(),
    actionId: act.action_id ?? "",
    value: act.value,
    userId: p.user?.id ?? "",
    approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
    message: p.message,
    nowMs: Date.now(),
  });
}

async function articleDecision(p: Payload, act: { action_id?: string; value?: string }) {
  if (!act.value) return null;
  const action: ArticleAction = act.action_id === SLACK_ACTION.approve ? "approve" : "reject";
  const userId = p.user?.id ?? "";
  let reply: string;
  if (!parseApprovers(process.env.SLACK_APPROVER_USER_IDS).includes(userId)) {
    reply = "이 버튼으로 결정할 수 있는 사람이 아니에요. 관리자 화면에서 결정해 주세요.";
  } else {
    const repo = await getRepository();
    const r = await decideArticle(repo, act.value, action, `slack:${userId}`);
    if (r.ok) reply = `${action === "approve" ? "승인했어요" : "반려했어요"}: *${slackEscape(r.article.title)}* (<@${userId}>)`;
    else if (r.reason === "not-found") reply = "아티클을 찾을 수 없어요.";
    else reply = `이미 결정된 아티클이에요(${r.article.status === "approved" ? "승인됨" : "반려됨"}).`;
  }
  return { response_type: "in_channel", replace_original: false, text: reply };
}

/** 버튼 이름(action_id) → 처리기. apps에 없는 앱에서 온 같은 이름은 무시한다. */
const HANDLERS: Record<string, Handler> = {
  [SLACK_ACTION.approve]: { apps: ["legacy", "beaver"], run: articleDecision },
  [SLACK_ACTION.reject]: { apps: ["legacy", "beaver"], run: articleDecision },
  // 확인했어요: 누구나 누를 수 있다(결정이 아니라 읽었다는 표시). 누른 사람과 시각이 메시지에 남는다.
  [ACK_ACTION]: { apps: ["tokki", "penguin", "beaver"], run: async (p) => ackedMessage(p.message, p.user?.id ?? "", Date.now()) },
  // 달력토끼 할 일 버튼(0079). 승인자만 상태를 바꾼다.
  [TOKKI_DONE]: { apps: ["tokki"], run: tokkiButton },
  [TOKKI_TOMORROW]: { apps: ["tokki"], run: tokkiButton },
};

export async function POST(req: Request) {
  const rawBody = await req.text();
  const v = matchSlackApp({
    env: process.env,
    timestamp: req.headers.get("x-slack-request-timestamp"),
    signature: req.headers.get("x-slack-signature"),
    rawBody,
  });
  if (!v.ok && v.reason === "no-secret") return new NextResponse(null, { status: 404 });
  if (!v.ok) return NextResponse.json({ error: v.reason }, { status: 401 });

  let payload: Payload;
  try {
    payload = JSON.parse(new URLSearchParams(rawBody).get("payload") ?? "");
  } catch {
    return NextResponse.json({ error: "payload" }, { status: 400 });
  }
  if (!appIdMatches(v.app, payload.api_app_id, process.env)) return NextResponse.json({ error: "app" }, { status: 401 });
  if (payload.type !== "block_actions") return new NextResponse(null, { status: 200 });

  const act = payload.actions?.find((a) => a.action_id && HANDLERS[a.action_id]?.apps.includes(v.app));
  if (!act?.action_id) return new NextResponse(null, { status: 200 });
  const body = await HANDLERS[act.action_id].run(payload, act);

  // response_url은 슬랙 도메인일 때만 부른다(다른 곳으로 요청을 흘리지 않게).
  if (body && payload.response_url && /^https:\/\/hooks\.slack\.com\//.test(payload.response_url)) {
    try {
      await fetch(payload.response_url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      console.error("[slack] response_url 실패", e);
    }
  }
  return new NextResponse(null, { status: 200 });
}
