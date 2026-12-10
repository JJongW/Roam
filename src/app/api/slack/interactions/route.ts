import { NextResponse, after } from "next/server";
import { getRepository } from "@/lib/repositories";
import { parseApprovers, SLACK_ACTION } from "@/lib/articles/slack";
import { handleArticleButton } from "@/lib/articles/button";
import { pushNewArticleAfterApproval } from "@/lib/notifications/new-article-server";
import { appIdMatches, botAppIdEnv, matchSlackApp, type SlackApp } from "@/lib/slack/bots";
import { ACK_ACTION, ackedMessage } from "@/lib/slack/ack";
import { TOKKI_DONE, TOKKI_TOMORROW, TOKKI_UNDO } from "@/lib/tokki/format";
import { handleTokkiButton } from "@/lib/tokki/button";
import { PENGUIN_ACTIONS, PENGUIN_CONFIRM_ACTIONS } from "@/lib/penguin/format";
import { handlePenguinButton, handlePenguinConfirm } from "@/lib/penguin/button";
import { getPenguinStore } from "@/lib/penguin/store";
import { penguinDeps, penguinSlack } from "@/lib/penguin/server";
import { TOKKI_CONFIRM, TOKKI_DUE, TOKKI_PICK, TOKKI_TEMPLATE, runTokkiPlanAction } from "@/lib/tokki/plan-action";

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
 *   결정은 관리자 화면과 같은 decideArticle(draft일 때만 바뀜)을 지난다. 결정하면 원래 메시지의 버튼 줄이
 *   [되돌리기]로 바뀌고, [되돌리기]는 다시 draft로 돌려 [승인] [반려]를 되살린다(lib/articles/button.ts, 12-02 Ted).
 *   이미 결정된 글의 옛 [승인] [반려]도 버튼 줄을 [되돌리기]로 바꾸고 누른 사람에게만 한 줄 알린다(상태는 그대로).
 * - 달력토끼 [다 했어요] [하루 미루기] [되돌리기]도 승인자만 할 일을 바꾼다(lib/tokki/button.ts).
 * - 우편펭귄 초안 [보내 주세요] [고치기] [버리기]도 승인자만(lib/penguin/button.ts). [보내 주세요]는 Aside에게 넘기는 글을
 *   초안 스레드에 올린다(봇 토큰 SLACK_PENGUIN_BOT_TOKEN). 브랜드에 보내지는 않는다(docs/decisions/2026-12-02_우편펭귄-대화.md).
 *   대화로 읽은 상태 바꾸기(허락, 일부 허락, 거절, 끝, 보내, 버리기)는 [네]를 눌러야 실행된다(handlePenguinConfirm, 승인자만).
 * 슬랙은 3초 안에 200을 기다린다. 결과 알림과 메시지 바꾸기는 response_url로 보낸다.
 * 조용히 끝나는 길마다 "[slack]" 머리로 이유를 남긴다(값과 비밀값은 빼고 이름과 이유만). 버튼이 무반응이면 Vercel 로그에서 이 머리를 찾는다.
 * 처리 중 예외는 500으로 내지 않고 로그와 누른 사람에게만 보이는 한 줄로 알린다(500이면 슬랙엔 작은 경고 표시만 남는다).
 */

interface Payload {
  type?: string;
  api_app_id?: string;
  user?: { id?: string };
  actions?: { action_id?: string; value?: string }[];
  response_url?: string;
  message?: { text?: string; blocks?: unknown[] };
  channel?: { id?: string };
  container?: { channel_id?: string };
}

type Handler = {
  apps: SlackApp[];
  // 여러 개를 돌려주면 response_url로 차례대로 보낸다(예: 메시지 바꾸기 다음 누른 사람에게만 보이는 한 줄).
  run: (p: Payload, act: { action_id?: string; value?: string }) => Promise<Record<string, unknown> | Record<string, unknown>[] | null>;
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

async function articleButton(p: Payload, act: { action_id?: string; value?: string }) {
  return handleArticleButton({
    repo: await getRepository(),
    actionId: act.action_id ?? "",
    value: act.value,
    userId: p.user?.id ?? "",
    approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
    message: p.message,
    // 승인 = 게시. 새 글 알림은 슬랙에 답한 뒤에 보낸다(3초 제한).
    onApproved: (id) => after(() => pushNewArticleAfterApproval(id)),
  });
}

async function penguinButton(p: Payload, act: { action_id?: string; value?: string }) {
  return handlePenguinButton({
    actionId: act.action_id ?? "",
    draftId: act.value,
    userId: p.user?.id ?? "",
    approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
    message: p.message,
    channel: p.channel?.id ?? p.container?.channel_id,
    nowMs: Date.now(),
    store: getPenguinStore(),
    asideUserId: process.env.SLACK_ASIDE_USER_ID?.trim() || null,
    post: async ({ channel, threadTs, text }) => {
      const r = await penguinSlack().postMessage({ channel, threadTs, text });
      return { ts: r.ts };
    },
  });
}

async function penguinConfirmButton(p: Payload, act: { action_id?: string; value?: string }) {
  return handlePenguinConfirm({
    actionId: act.action_id ?? "",
    value: act.value,
    userId: p.user?.id ?? "",
    message: p.message,
    nowMs: Date.now(),
    deps: await penguinDeps(),
  });
}

/** 버튼 이름(action_id) → 처리기. apps에 없는 앱에서 온 같은 이름은 무시한다. */
const HANDLERS: Record<string, Handler> = {
  [SLACK_ACTION.approve]: { apps: ["legacy", "beaver"], run: articleButton },
  [SLACK_ACTION.reject]: { apps: ["legacy", "beaver"], run: articleButton },
  [SLACK_ACTION.undo]: { apps: ["legacy", "beaver"], run: articleButton },
  // 확인했어요: 누구나 누를 수 있다(결정이 아니라 읽었다는 표시). 누른 사람과 시각이 메시지에 남는다.
  [ACK_ACTION]: { apps: ["tokki", "penguin", "beaver"], run: async (p) => ackedMessage(p.message, p.user?.id ?? "", Date.now()) },
  // 달력토끼 할 일 버튼(0079). 승인자만 상태를 바꾼다.
  [TOKKI_DONE]: { apps: ["tokki"], run: tokkiButton },
  [TOKKI_TOMORROW]: { apps: ["tokki"], run: tokkiButton },
  [TOKKI_UNDO]: { apps: ["tokki"], run: tokkiButton },
  // 우편펭귄 초안 버튼. 승인자만.
  ...Object.fromEntries(PENGUIN_ACTIONS.map((id) => [id, { apps: ["penguin"], run: penguinButton } satisfies Handler])),
  // 우편펭귄 대화 확인 [네] [아니요]. 승인자만. 자연어로 읽은 상태 바꾸기는 여기서만 실행된다.
  ...Object.fromEntries(PENGUIN_CONFIRM_ACTIONS.map((id) => [id, { apps: ["penguin"], run: penguinConfirmButton } satisfies Handler])),
  // 달력토끼 추천안 제안(0081): 틀 고르기, 넣기/빼기, 마감, 고른 것 확정. 승인자만 바꾼다(lib/tokki/plan-action.ts).
  [TOKKI_TEMPLATE]: { apps: ["tokki"], run: runTokkiPlanAction },
  [TOKKI_PICK]: { apps: ["tokki"], run: runTokkiPlanAction },
  [TOKKI_DUE]: { apps: ["tokki"], run: runTokkiPlanAction },
  [TOKKI_CONFIRM]: { apps: ["tokki"], run: runTokkiPlanAction },
};

const FAILED_TEXT = "버튼을 처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.";

export async function POST(req: Request) {
  const rawBody = await req.text();
  const v = matchSlackApp({
    env: process.env,
    timestamp: req.headers.get("x-slack-request-timestamp"),
    signature: req.headers.get("x-slack-signature"),
    rawBody,
  });
  if (!v.ok && v.reason === "no-secret") {
    console.warn("[slack] 서명 비밀값이 하나도 없음", { reason: v.reason });
    return new NextResponse(null, { status: 404 });
  }
  if (!v.ok) {
    console.warn("[slack] 서명 실패", { reason: v.reason });
    return NextResponse.json({ error: v.reason }, { status: 401 });
  }

  let payload: Payload;
  try {
    payload = JSON.parse(new URLSearchParams(rawBody).get("payload") ?? "");
  } catch {
    console.warn("[slack] payload를 읽지 못함", { reason: "payload", app: v.app });
    return NextResponse.json({ error: "payload" }, { status: 400 });
  }
  if (!appIdMatches(v.app, payload.api_app_id, process.env)) {
    console.warn("[slack] 앱 id가 다름", {
      reason: "app-id",
      app: v.app,
      apiAppId: payload.api_app_id ?? null,
      expectedSet: v.app !== "legacy" && !!process.env[botAppIdEnv(v.app)],
    });
    return NextResponse.json({ error: "app" }, { status: 401 });
  }
  if (payload.type !== "block_actions") {
    console.warn("[slack] block_actions가 아님", { reason: "type", app: v.app, type: payload.type ?? null });
    return new NextResponse(null, { status: 200 });
  }

  const act = payload.actions?.find((a) => a.action_id && HANDLERS[a.action_id]?.apps.includes(v.app));
  if (!act?.action_id) {
    console.warn("[slack] 처리기를 못 찾음", {
      reason: "no-handler",
      app: v.app,
      actionIds: (payload.actions ?? []).map((a) => a.action_id ?? null),
    });
    return new NextResponse(null, { status: 200 });
  }
  const actionId = act.action_id;
  let body: Record<string, unknown> | Record<string, unknown>[] | null;
  try {
    body = await HANDLERS[actionId].run(payload, act);
  } catch (e) {
    console.error("[slack] 처리 중 예외", {
      reason: "exception",
      app: v.app,
      actionId,
      error: e instanceof Error ? e.message : String(e),
    });
    body = { response_type: "ephemeral", replace_original: false, text: FAILED_TEXT };
  }
  if (!body || (Array.isArray(body) && body.length === 0)) {
    console.warn("[slack] 처리기가 보낼 것이 없음", { reason: "no-body", app: v.app, actionId });
    return new NextResponse(null, { status: 200 });
  }

  // response_url은 슬랙 도메인일 때만 부른다(다른 곳으로 요청을 흘리지 않게).
  if (!payload.response_url || !/^https:\/\/hooks\.slack\.com\//.test(payload.response_url)) {
    console.warn("[slack] response_url 없음이나 슬랙 주소 아님", { reason: "response-url", app: v.app, actionId, present: !!payload.response_url });
    return new NextResponse(null, { status: 200 });
  }
  for (const one of Array.isArray(body) ? body : [body]) {
    try {
      const res = await fetch(payload.response_url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(one),
      });
      // 슬랙은 실패를 4xx와 짧은 글(invalid_blocks, expired_url 등)로, 가끔 200의 {"ok":false}로 알린다.
      const text = await res.text().catch(() => "");
      if (!res.ok || /"ok"\s*:\s*false/.test(text)) {
        console.warn("[slack] response_url 응답이 ok가 아님", { reason: "response-url-status", app: v.app, actionId, status: res.status, body: text.slice(0, 200) });
      } else {
        console.info("[slack] 처리함", { app: v.app, actionId });
      }
    } catch (e) {
      console.error("[slack] response_url 실패", { reason: "response-url-fetch", app: v.app, actionId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return new NextResponse(null, { status: 200 });
}
