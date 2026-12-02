// [확인했어요] 버튼. 순수 — 누른 사람과 시각은 인자로 받는다.
//
// 누르면 버튼 줄을 걷고 메시지 끝에 "확인함(누가, 언제)"을 붙여 같은 메시지를 바꾼다.
// 바꾸기는 response_url(replace_original)로 한다 — 서버(Vercel)에 봇 토큰을 두지 않아도 된다.

export const ACK_ACTION = "slack_ack";

/** 메시지 끝에 붙이는 버튼 줄. */
export function ackBlock(): Record<string, unknown> {
  return {
    type: "actions",
    block_id: "ack",
    elements: [{ type: "button", action_id: ACK_ACTION, text: { type: "plain_text", text: "확인했어요" }, value: "ack" }],
  };
}

/** KST "12월 2일 14:31". */
export function kstStamp(nowMs: number): string {
  const d = new Date(nowMs + 9 * 60 * 60 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${hh}:${mm}`;
}

type Block = Record<string, unknown> & { type?: string; elements?: { action_id?: string }[] };

/** response_url로 보낼 본문. 원래 메시지(payload.message)에서 버튼 줄만 빼고 확인 줄을 붙인다. */
export function ackedMessage(
  message: { text?: string; blocks?: unknown[] } | undefined,
  userId: string,
  nowMs: number,
): { replace_original: true; text: string; blocks: unknown[] } {
  const text = message?.text ?? "";
  const original = (message?.blocks ?? []) as Block[];
  const kept = original.length
    ? original.filter((b) => !(b.type === "actions" && b.elements?.some((e) => e.action_id === ACK_ACTION)))
    : [{ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) || " " } }];
  return {
    replace_original: true,
    text,
    blocks: [...kept, { type: "context", elements: [{ type: "mrkdwn", text: `확인함(<@${userId}>, ${kstStamp(nowMs)})` }] }],
  };
}
