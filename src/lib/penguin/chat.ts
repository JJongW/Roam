import "server-only";
// 우편펭귄 대화 잡 처리. 맥 워커(worker/penguin.ts)가 penguin_chat 잡을 집어 부른다(2026-12-02 Ted, 결정 1-A 대체).
//
//  1. 맥락을 읽는다: 이 채널(스레드)의 마지막 번호 목록, 이 스레드의 초안 요약이나 Aside 새 연락 표시, 최근 대화 몇 줄.
//     연락 원문(받은 글, 메일 주소)과 비밀값은 넣지 않는다. Aside의 [새 연락] 글은 "내용 생략"으로만 넣는다.
//  2. claude -p(구독, 도구 0, claude.ts의 안전 플래그 그대로)에 CHAT_SYSTEM으로 넘겨 의도 JSON 하나를 받는다.
//  3. intent.ts가 번호를 목록에 맞춰 할 일을 정한다. 번호가 없거나 목록에 없으면 되묻는다.
//  4. list, draft, help는 handle.ts의 command로 바로 한다(Vercel 명령과 같은 길). 상태를 바꾸는 일은 [네] [아니요]만 단다.
//  5. 첫 답은 Vercel이 단 "잠깐만요, 읽어 볼게요." 글을 바꾼다(못 바꾸면 새 글). 실패하면 그 자리에 CHAT_FALLBACK_LINE.
// 펭귄이 브랜드에 보내는 길은 여기에도 없다.
import type { Job } from "@/lib/types";
import type { DraftWriter } from "./claude";
import { NEW_CONTACT_HEAD, stripAsideHead } from "./aside";
import { confirmMessage } from "./format";
import { command, setStatus, type PenguinDeps, type PenguinMessage, type Reply } from "./handle";
import {
  CHAT_FALLBACK_LINE,
  RECENT_MAX,
  chatUserPrompt,
  parseIntent,
  penguinSays,
  planIntent,
  type ChatLine,
  type ChatStep,
} from "./intent";
import { penguinChatJobSchema, type PenguinChatJob } from "./job";
import type { DraftStatus, PenguinListItem } from "./store";

/** 최근 대화 한 줄의 원래 모양(슬랙 메시지). 워커가 conversations.history나 replies로 읽는다. */
export interface RecentMessage {
  ts: string;
  user?: string;
  botId?: string;
  text?: string;
}

export interface ChatJobDeps extends PenguinDeps {
  /** claude -p(CHAT_SYSTEM). 답 원문을 돌려준다. */
  readIntent: DraftWriter;
  /** 이 글 앞의 최근 메시지(오래된 것 먼저). threadTs가 있으면 그 스레드, 없으면 채널. 못 읽으면 빈 배열. */
  recent?: (channel: string, threadTs: string | null, beforeTs: string) => Promise<RecentMessage[]>;
  /** 봇이 단 글 바꾸기(chat.update). 없으면 새 글로 단다. */
  update?: (input: { channel: string; ts: string; text: string; blocks?: unknown[] }) => Promise<void>;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type ChatOutcome = "answered" | "fallback" | "failed";

const DRAFT_STATUS_LABEL: Record<DraftStatus, string> = { draft: "검토 중", handed: "Aside에 넘김", sent: "보냄", discarded: "버림" };

/** 최근 메시지를 프롬프트 줄로. Aside 새 연락 글(브랜드 원문)은 내용을 넣지 않는다. */
export function recentLines(msgs: RecentMessage[], opts: { ackTs: string | null }): ChatLine[] {
  return msgs
    .filter((m) => m.ts !== opts.ackTs && (m.text ?? "").trim())
    .slice(-RECENT_MAX)
    .map((m): ChatLine => {
      const text = m.text ?? "";
      // Aside 글은 Ted 계정에 [Aside] 머리말로 온다(2026-12-22). 머리말 없는 Ted 글은 사람 말로 남긴다.
      if (stripAsideHead(text) !== null || text.trimStart().startsWith(NEW_CONTACT_HEAD))
        return { who: "봇", text: "(Aside가 올린 연락 글, 내용 생략)" };
      if (m.botId) return { who: "펭귄", text };
      return { who: "사람", text };
    });
}

export async function runPenguinChatJob(job: Job, deps: ChatJobDeps): Promise<ChatOutcome> {
  const log = deps.log ?? (() => {});
  const parsed = penguinChatJobSchema.safeParse(job.payload);
  if (!parsed.success) {
    log("대화 잡 모양이 틀림", { jobId: job.id });
    await deps.repo.finishJob(job.id, { ok: false, error: "payload 모양이 틀림", retryAfterMs: 0 });
    return "failed";
  }
  const p = parsed.data;
  const thread = p.threadTs ?? p.messageTs;
  const reply = firstReplyReplacesAck(p, thread, deps, log);
  const msg: PenguinMessage = { user: p.requestedBy, text: p.text, ts: p.messageTs, threadTs: p.threadTs, channel: p.channel };

  // 1. 맥락
  let steps: ChatStep[];
  let list: PenguinListItem[] | null = null;
  try {
    list = await deps.store.latestList(p.channel, p.threadTs);
    const active = p.threadTs ? await deps.store.latestDraftInThread(p.channel, p.threadTs, ["draft"]) : null;
    const last = active ?? (p.threadTs ? await deps.store.latestDraftInThread(p.channel, p.threadTs, ["handed", "sent", "discarded"]) : null);
    const inbound = p.threadTs ? await deps.store.inboundAt(p.channel, p.threadTs) : null;
    const threadLine = last
      ? `${last.listNo ? `${last.listNo}번 ` : ""}${last.brand} 답장 초안 스레드(초안 상태: ${DRAFT_STATUS_LABEL[last.status]})`
      : inbound
        ? "Aside가 올린 새 연락 스레드(번호 없이 이 연락의 답장 초안을 쓸 수 있다)"
        : null;
    const recent = deps.recent
      ? await deps.recent(p.channel, p.threadTs, p.messageTs).catch((e) => {
          log("최근 대화를 못 읽음(빼고 진행)", { error: e instanceof Error ? e.message : String(e) });
          return [] as RecentMessage[];
        })
      : [];

    // 2. 의도
    const raw = await deps.readIntent(
      chatUserPrompt({ text: p.text, list, thread: threadLine, recent: recentLines(recent, { ackTs: p.ackTs }) }),
    );
    const intent = parseIntent(raw);
    if (!intent) throw new Error("의도 JSON을 읽지 못함");
    log("의도", { jobId: job.id, intent: intent.intent });

    // 3. 할 일
    steps = planIntent({
      intent,
      list,
      activeDraft: active ? { id: active.id, brand: active.brand } : null,
      inboundThread: !!inbound,
    });
  } catch (e) {
    log("대화 읽기 실패", { jobId: job.id, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    await reply(CHAT_FALLBACK_LINE).catch(() => {});
    await deps.repo.finishJob(job.id, { ok: false, error: "대화를 읽지 못함", retryAfterMs: 0 });
    return "fallback";
  }

  // 4. 실행. 보드 상태 바꾸기는 묻지 않고 바로 하고(목록에서 찾아 둔 출전 id로, penguin: 기록이라 관리자 보드에 되돌리기가 붙는다),
  //    처리함 기록, 보내기, 버리기는 확인 [네]를 단다.
  const keep = (list ?? []).flatMap((i) => [i.name, i.exhibitionName]);
  try {
    for (const step of steps) {
      if (step.do === "reply") await reply(penguinSays(step.text, keep));
      else if (step.do === "set-status")
        await setStatus({ participantId: step.pid, name: step.name }, step.no, step.word, msg.user, reply, deps, { auto: true });
      else if (step.do === "confirm") {
        const m = confirmMessage(step.action);
        await reply(m.text, m.blocks);
      } else await command(step.cmd, msg, thread, null, reply, deps);
    }
    await deps.repo.finishJob(job.id, { ok: true, result: { steps: steps.map((s) => (s.do === "command" ? s.cmd.kind : s.do)) } });
    return "answered";
  } catch (e) {
    log("대화 실행 실패", { jobId: job.id, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    await reply("처리하다 문제가 생겼어요. 잠시 뒤 다시 써 주세요.").catch(() => {});
    await deps.repo.finishJob(job.id, { ok: false, error: "처리 중 오류", retryAfterMs: 0 });
    return "failed";
  }
}

/** 첫 답은 "잠깐만요, 읽어 볼게요." 글을 바꾼다. 바꾸지 못하면(권한, 지워진 글) 새 글로 단다. 그다음부터는 새 글. */
function firstReplyReplacesAck(
  p: PenguinChatJob,
  thread: string,
  deps: Pick<ChatJobDeps, "post" | "update">,
  log: NonNullable<ChatJobDeps["log"]>,
): Reply {
  let ackLeft = !!(p.ackTs && deps.update);
  return async (text, blocks) => {
    if (ackLeft) {
      ackLeft = false;
      try {
        await deps.update!({ channel: p.channel, ts: p.ackTs!, text, blocks });
        return { ts: p.ackTs! };
      } catch (e) {
        log("잠깐만요 글을 못 바꿈(새 글로)", { error: e instanceof Error ? e.message : String(e) });
      }
    }
    return deps.post({ channel: p.channel, threadTs: thread, text, blocks });
  };
}
