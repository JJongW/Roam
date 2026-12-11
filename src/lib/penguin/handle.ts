import "server-only";
// 우편펭귄 대화 본체. /api/slack/events가 응답한 뒤(after) 부른다. 의존성은 모두 인자로 받는다(테스트는 mock).
//
// 흐름(docs/decisions/2026-12-02_우편펭귄-대화.md):
//  1. event_id 선점(두 번 처리 안 함)
//  2. Aside 글이면 형식대로 읽는다: [새 연락] → 현황판에 받은 연락 기록, `보냄` → 현황판에 보낸 기록
//     Aside는 봇으로 쓴다(events.ts가 Aside 봇 글만 들인다). 형식 밖의 Aside 글은 명령이나 대화로 넘기지 않고 무시한다
//  2-1. Aside 글이 [헤더]로 시작하면 헤더(Roam-design Claude Code 세션)에게 넘긴다(2026-12-11 Ted). job 표에 penguin_header로 넣고
//       "헤더에게 넘겼어요." 한 줄만 단다. 맥 워커가 헤더 받은편지함 파일에 덧붙인다(header-inbox.ts)
//  3. 승인자(SLACK_APPROVER_USER_IDS)의 글이면 명령으로 읽는다. 그 밖의 사람은 무시한다
//  4. 초안 스레드에서 명령이 아닌 승인자 글은 고칠 지시로만 넘긴다
//  4-1. 그 밖에 명령으로 안 읽힌 승인자 글은 대화로 읽는다(2026-12-02 Ted, 결정 1-A 대체). "잠깐만요, 읽어 볼게요."를 바로 달고
//       대기열(penguin_chat)에 넣는다. 맥 워커가 claude -p로 의도를 골라(chat.ts, intent.ts) 이 글을 답으로 바꾼다.
//       보드 상태 바꾸기는 바로 하고(2026-12-07 Ted, 되돌리기는 관리자 보드), 처리함, 보내기, 버리기 의도는
//       [네] [아니요] 확인을 받은 뒤에만 실행한다(button.ts handlePenguinConfirm).
//  5. 초안 쓰기와 고치기는 여기서 Claude를 부르지 않는다. 대기열(job.ts)에 넣고 "초안 쓰는 중이에요" 한 줄만 답한다.
//     맥 워커(worker/penguin.ts)가 집어 Ted 맥의 claude -p(구독)로 쓰고 스레드에 올린다(2026-12-02 Ted).
//     나머지 명령은 Claude가 필요 없어 맥이 꺼져 있어도 여기서 바로 끝난다.
// 펭귄은 브랜드에 직접 보내지 않는다. 보내기는 Aside가 한다.
import { REPLY_CHECK_ON } from "@/lib/brands/aside-feed";
import type { Repository } from "@/lib/repositories/types";
import { openRequest, planContactAction, type ActionPlan } from "@/lib/brands/contact-actions";
import type { ContactSubject, OutreachStore } from "@/lib/brands/outreach-store";
import type { ContactAction } from "@/lib/schemas";
import { ASIDE_KIND_LABEL, handoffText, parseAsideInbound, parseAsideSent } from "./aside";
import { HEADER_HANDED_LINE, enqueuePenguinHeaderJob, parseHeaderMessage } from "./header";
import { PENGUIN_HELP, STATUS_WORD, parseCommand, type PenguinCommand, type PenguinStatusWord } from "./commands";
import { buildDraftContext, subjectState } from "./context";
import { listItems, listText } from "./format";
import { loadBoardEntries, loadUnanswered } from "./inbox";
import { CHAT_ACK_LINE } from "./intent";
import { DRAFTING_LINE, enqueuePenguinChatJob, enqueuePenguinJob, type PenguinJob } from "./job";
import { matchInbound } from "./pick";
import type { PenguinDraft, PenguinStore } from "./store";

export interface PenguinMessage {
  user: string;
  text: string;
  ts: string;
  threadTs: string | null;
  channel: string;
  /** 봇(앱)으로 쓴 글. events.ts가 Aside 봇 글에만 true로 단다. */
  viaBot?: boolean;
}

export interface PostInput {
  channel: string;
  threadTs: string;
  text: string;
  blocks?: unknown[];
}

export interface PenguinDeps {
  repo: Repository;
  store: PenguinStore;
  post: (input: PostInput) => Promise<{ ts: string }>;
  approvers: string[];
  asideUserId: string | null;
  today: string;
  nowMs: number;
  /** 테스트가 현황판 저장소를 바꿔 끼운다. 기본은 getOutreachStore(repo). */
  outreach?: OutreachStore;
}

export type Outcome =
  | "duplicate"
  | "ignored-speaker"
  | "aside-inbound"
  | "aside-inbound-rejected"
  | "aside-inbound-voc"
  | "aside-sent"
  | "aside-failed"
  | "aside-header"
  | "aside-header-empty"
  | "list"
  | "draft"
  | "revise"
  | "status"
  | "done"
  | "send"
  | "discard"
  | "help"
  | "chat"
  | "error";

/** voc_mail.body 상한(0098 check). */
export const VOC_MAIL_BODY_MAX = 20_000;
/** 현황판에 없는 메일을 VOC 메일 후보로 둘 때 스레드에 다는 한 줄. */
export const VOC_MAIL_REPLY =
  "현황판 브랜드 연락처에 없는 메일이라 방문객 메일인지 맥에서 읽어 볼게요. 방문객 메일이면 VOC로 옮겨요. 브랜드 메일이면 현황판에서 연락처를 잇거나 `브랜드:` 칸을 적어 다시 올려 주세요.";

const STATUS_TO: Record<PenguinStatusWord, string> = { 허락: "허락으로", "일부 허락": "일부 허락으로", 거절: "거절로", "늦은 답": "늦은 답으로" };
/** 사람이 슬랙에서 친 명령과 확인 [네]. */
const actorOf = (userId: string) => `slack:${userId}`;
/** 우편펭귄이 대화를 읽고 묻지 않고 바꾼 것(보드 상태 바꾸기, 2026-12-07 Ted). 되돌리기가 이 모양만 본다(brands/aside-feed.ts). */
const autoActorOf = (userId: string) => `penguin:${userId}`;

export async function runPenguinEvent(eventId: string, msg: PenguinMessage, deps: PenguinDeps): Promise<Outcome> {
  if (!(await deps.store.claimEvent(eventId))) return "duplicate";
  const thread = msg.threadTs ?? msg.ts;
  const reply = (text: string, blocks?: unknown[]) => deps.post({ channel: msg.channel, threadTs: thread, text, blocks });
  try {
    return await route(msg, thread, reply, deps);
  } catch (e) {
    console.error("[penguin] 처리 중 예외", { error: e instanceof Error ? e.message : String(e) });
    await reply("처리하다 문제가 생겼어요. 잠시 뒤 다시 써 주세요.").catch(() => {});
    return "error";
  }
}

export type Reply = (text: string, blocks?: unknown[]) => Promise<{ ts: string }>;

async function route(msg: PenguinMessage, thread: string, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  const isAside = !!deps.asideUserId && msg.user === deps.asideUserId;
  const isApprover = deps.approvers.includes(msg.user);

  // Aside 글은 형식으로만 읽는다. 형식 밖의 말은 승인자 목록에 있어도 조용히 무시한다(2026-12-07).
  // Aside는 봇이라 명령이나 대화(penguin_chat)로 넘기면 펭귄과 Aside가 서로 답하며 돌 수 있다. 형식 안내 답도 달지 않는다.
  if (isAside) {
    const header = parseHeaderMessage(msg.text);
    if (header !== null) return asideHeader(msg, header, reply, deps);
    const inbound = parseAsideInbound(msg.text);
    if (inbound) return asideInbound(msg, inbound, reply, deps);
    if (msg.threadTs) {
      const sent = parseAsideSent(msg.text);
      if (sent) return asideSent(msg, sent, reply, deps);
    }
    // 봇으로 쓴 Aside 글만 무시한다. Aside id가 승인자 사람 계정과 같을 때(2026-12-08 Ted) 사람이 직접 쓴 글은 명령과 대화로 이어 간다.
    if (msg.viaBot || !isApprover) return "ignored-speaker";
  }
  if (!isApprover) return "ignored-speaker";

  const cmd = parseCommand(msg.text);
  const active = msg.threadTs ? await deps.store.latestDraftInThread(msg.channel, msg.threadTs, ["draft"]) : null;
  if (!cmd) {
    if (active) return revise(active, msg.text, msg, reply, deps);
    return chat(msg, reply, deps);
  }
  return command(cmd, msg, thread, active, reply, deps);
}

/** 명령으로 안 읽힌 말. 바로 한 줄을 달고 맥 워커에 넘긴다. 워커의 첫 답이 그 한 줄을 바꾼다. */
async function chat(msg: PenguinMessage, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  const ack = await reply(CHAT_ACK_LINE);
  const queued = await enqueuePenguinChatJob(deps.repo, {
    channel: msg.channel,
    threadTs: msg.threadTs,
    messageTs: msg.ts,
    requestedBy: msg.user,
    text: msg.text.slice(0, 1000),
    ackTs: ack.ts || null,
  });
  console.info("[penguin] 대화 대기열에 넣음", { jobId: queued.id });
  return "chat";
}

/** 정해 둔 명령 하나를 실행한다. 대화 잡(chat.ts)도 읽어 낸 list, draft, help를 이 함수로 돌린다. */
export async function command(
  cmd: PenguinCommand,
  msg: PenguinMessage,
  thread: string,
  active: PenguinDraft | null,
  reply: Reply,
  deps: PenguinDeps,
): Promise<Outcome> {
  switch (cmd.kind) {
    case "help":
      await reply(PENGUIN_HELP);
      return "help";
    case "list": {
      const items = await loadUnanswered(deps.repo, deps.today);
      await reply(listText(items));
      // 이 스레드(또는 이 글 아래)의 번호는 이 목록을 따른다.
      await deps.store.saveList(msg.channel, thread, listItems(items));
      return "list";
    }
    case "draft": {
      let target: { participantId: string; exhibitionId: string; no: number | null } | null = null;
      if (cmd.no === null) {
        const inbound = msg.threadTs ? await deps.store.inboundAt(msg.channel, msg.threadTs) : null;
        if (!inbound) {
          await reply("어느 연락인지 몰라요. `2 초안`처럼 번호와 같이 써 주세요.");
          return "help";
        }
        target = { participantId: inbound.participantId, exhibitionId: inbound.exhibitionId, no: null };
      } else {
        const item = await findNo(msg, cmd.no, reply, deps);
        if (!item) return "help";
        target = { participantId: item.participantId, exhibitionId: item.exhibitionId, no: cmd.no };
      }
      return makeDraft(target, msg, thread, reply, deps);
    }
    case "status": {
      const item = await findNo(msg, cmd.no, reply, deps);
      if (!item) return "help";
      await setStatus(item, cmd.no, cmd.word, msg.user, reply, deps);
      return "status";
    }
    case "done": {
      const item = await findNo(msg, cmd.no, reply, deps);
      if (!item) return "help";
      await markDone(item, cmd.no, msg.user, reply, deps);
      return "done";
    }
    case "send": {
      if (!active) {
        await reply("이 스레드에 보낼 초안이 없어요.");
        return "send";
      }
      if ((await handOff(active, (text) => reply(text), deps)) === "lost") await reply(ALREADY_SETTLED_LINE);
      return "send";
    }
    case "discard": {
      if (!active) {
        await reply("이 스레드에 버릴 초안이 없어요.");
        return "discard";
      }
      await reply((await deps.store.claimDraft(active.id, "discarded")) ? "초안을 버렸어요." : ALREADY_SETTLED_LINE);
      return "discard";
    }
  }
}

type StateDeps = Pick<PenguinDeps, "repo" | "today" | "outreach">;

/**
 * 상태 바꾸기. 정규식 명령(`2 허락`), 대화 확인 [네](button.ts), 대화 자동 변경(chat.ts, auto)이 같이 쓴다.
 * auto면 기록 주인을 penguin:으로 남겨 관리자 보드에 되돌리기가 붙는다.
 */
export async function setStatus(
  item: { participantId: string; name: string },
  no: number,
  word: PenguinStatusWord,
  userId: string,
  reply: Reply,
  deps: StateDeps,
  opts: { auto?: boolean } = {},
): Promise<boolean> {
  const ok = await applyAction(item.participantId, { type: "set-status", status: STATUS_WORD[word] }, userId, reply, deps, opts.auto);
  if (ok) await reply(`${no}번 ${item.name} 상태를 ${STATUS_TO[word]} 바꿨어요.`);
  return ok;
}

/** 처리함 기록. 정규식 명령(`2 끝`)과 대화 확인 [네]가 같이 쓴다. */
export async function markDone(
  item: { participantId: string; name: string },
  no: number,
  userId: string,
  reply: Reply,
  deps: StateDeps,
): Promise<boolean> {
  const target = await subjectState(item.participantId, deps);
  if (!target) {
    await reply(`${no}번 출전을 현황판에서 찾지 못했어요.`);
    return false;
  }
  let action: ContactAction;
  if (openRequest(target.state.logs)) action = { type: "resolve-request" };
  else if (target.state.view.status === "replied") {
    await reply(`${no}번은 답장 상태라 끝내려면 허락 여부를 골라 주세요: \`${no} 허락\`, \`${no} 일부 허락\`, \`${no} 거절\`, 마감이나 행사 뒤에 온 답이면 \`${no} 늦은 답\``);
    return false;
  } else action = { type: "note", text: "슬랙에서 처리함으로 표시" };
  const ok = await applyAction(item.participantId, action, userId, reply, deps);
  if (ok) await reply(`${no}번 ${item.name} 줄에 처리함을 기록했어요.`);
  return ok;
}

async function findNo(msg: PenguinMessage, no: number, reply: Reply, deps: PenguinDeps) {
  const list = await deps.store.latestList(msg.channel, msg.threadTs);
  const item = list?.find((i) => i.no === no);
  if (!item) await reply(list ? `${no}번이 마지막 목록에 없어요. \`목록\`으로 다시 봐 주세요.` : "아직 올린 목록이 없어요. 먼저 `목록`이라고 써 주세요.");
  return item ?? null;
}

/** 현황판 저장소에 기존 함수(planContactAction → store.apply)로 쓴다. 관리자 화면의 한 번 누르기와 같은 길이다. */
async function applyAction(participantId: string, action: ContactAction, userId: string, reply: Reply, deps: StateDeps, auto = false) {
  const t = await subjectState(participantId, deps);
  if (!t) {
    await reply("현황판에서 그 출전을 찾지 못했어요.");
    return false;
  }
  let plan = planContactAction(t.state.view, action, { today: deps.today, logs: t.state.logs });
  // 상태를 바꾸며 "연락 받음" 체크를 새로 켰으면 기록에 남긴다. 되돌리기가 그것도 같이 끈다(켜기 전부터 켜져 있었으면 안 붙는다).
  if (plan.ok && action.type === "set-status" && plan.patch.checklist?.["reply-received"] && !t.state.view.checklist["reply-received"]) {
    plan = { ...plan, log: { ...plan.log, summary: `${plan.log.summary}${REPLY_CHECK_ON}` } };
  }
  return applyPlan(t, plan, userId, reply, auto);
}

async function applyPlan(
  t: { subject: ContactSubject; store: OutreachStore },
  plan: ActionPlan,
  actorId: string,
  reply: Reply,
  auto = false,
) {
  if (!plan.ok) {
    await reply(`바꾸지 않았어요: ${plan.reason}`);
    return false;
  }
  const r = await t.store.apply(t.subject, plan, auto ? autoActorOf(actorId) : actorOf(actorId));
  if (!r.ok) {
    await reply(`저장하지 못했어요: ${r.reason}`);
    return false;
  }
  return true;
}

/**
 * 초안 쓰기. 맥락을 한 번 읽어 못 쓰는 이유(보낼 곳 없음 등)는 바로 답하고, 쓸 수 있으면 대기열에 넣는다.
 * 맥락은 큐에 넣지 않는다(받은 글 원문이 job 표에 남지 않게). 워커가 집은 뒤 다시 읽는다.
 */
async function makeDraft(
  target: { participantId: string; exhibitionId: string; no: number | null },
  msg: PenguinMessage,
  thread: string,
  reply: Reply,
  deps: PenguinDeps,
): Promise<Outcome> {
  const c = await buildDraftContext(target.participantId, target.exhibitionId, deps);
  if (typeof c === "string") {
    await reply(c);
    return "draft";
  }
  await queue(
    { mode: "draft", channel: msg.channel, threadTs: thread, requestedBy: msg.user, participantId: target.participantId, exhibitionId: target.exhibitionId, listNo: target.no },
    reply,
    deps,
  );
  return "draft";
}

/** 고치기. 지시는 명령으로 읽지 않고 고칠 점으로만 넘긴다. 지난 초안 본문은 워커가 집을 때 읽는다. */
async function revise(draft: PenguinDraft, instruction: string, msg: PenguinMessage, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  await queue(
    { mode: "revise", channel: msg.channel, threadTs: draft.threadTs, requestedBy: msg.user, draftId: draft.id, instruction: instruction.slice(0, 500) },
    reply,
    deps,
  );
  return "revise";
}

async function queue(job: PenguinJob, reply: Reply, deps: PenguinDeps) {
  const queued = await enqueuePenguinJob(deps.repo, job);
  console.info("[penguin] 초안 대기열에 넣음", { jobId: queued.id, mode: job.mode });
  await reply(DRAFTING_LINE);
}

/** handed: 이쪽이 차지해 넘김. lost: 이미 다른 쪽(슬랙이나 관리자)이 처리함, 아무 글도 올리지 않음. blocked: 넘길 수 없는 이유를 스레드에 올림. */
export type HandOffResult = "handed" | "lost" | "blocked";

/** 다른 쪽이 먼저 처리했을 때 돌려주는 한 줄. */
export const ALREADY_SETTLED_LINE = "처리됨: 이미 다른 곳에서 넘기거나 버린 초안이에요.";

/**
 * Aside에게 보내 달라고 넘긴다. 펭귄이 브랜드에 보내는 길은 없다. 버튼(button.ts), `보내` 명령, 관리자 승인이 같이 쓴다.
 * 먼저 draft → handed 조건부 고치기(claimDraft)로 차지하고, 차지한 쪽만 스레드에 넘기는 글을 올린다.
 * 글 올리기가 실패하면 다시 draft로 돌려 다음에 누를 수 있게 한다.
 */
export async function handOff(
  draft: PenguinDraft,
  post: (text: string) => Promise<{ ts: string }>,
  deps: Pick<PenguinDeps, "store" | "asideUserId">,
): Promise<HandOffResult> {
  if (draft.status !== "draft") return "lost";
  if (!deps.asideUserId) {
    await post("SLACK_ASIDE_USER_ID가 없어 Aside에게 넘기지 못했어요. Vercel env에 넣어 주세요.");
    return "blocked";
  }
  if (!(await deps.store.claimDraft(draft.id, "handed"))) return "lost";
  try {
    await post(
      handoffText({
        asideUserId: deps.asideUserId,
        kind: draft.kind,
        to: draft.recipient,
        brand: draft.brand,
        subject: draft.subject,
        draftId: draft.id,
        body: draft.body,
      }),
    );
  } catch (e) {
    await deps.store.updateDraft(draft.id, { status: "draft" }).catch(() => null);
    throw e;
  }
  return "handed";
}

/** Aside가 헤더에게 한 말. 대기열에 넣고 한 줄만 단다. 본문이 비면 넣지 않는다. */
async function asideHeader(msg: PenguinMessage, body: string, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  if (!body) {
    await reply("`[헤더]` 아래 글이 비어 있어 넘기지 않았어요.");
    return "aside-header-empty";
  }
  const queued = await enqueuePenguinHeaderJob(deps.repo, {
    body,
    channel: msg.channel,
    ts: msg.ts,
    threadTs: msg.threadTs,
    receivedAt: new Date(deps.nowMs).toISOString(),
  });
  console.info("[penguin] 헤더 대기열에 넣음", { jobId: queued.id });
  await reply(HEADER_HANDED_LINE);
  return "aside-header";
}

async function asideInbound(
  msg: PenguinMessage,
  parsed: NonNullable<ReturnType<typeof parseAsideInbound>>,
  reply: Reply,
  deps: PenguinDeps,
): Promise<Outcome> {
  if (!parsed.ok) {
    await reply(`새 연락 형식을 읽지 못했어요: ${parsed.reason}. docs/slack/aside-penguin.md 형식대로 다시 올려 주세요.`);
    return "aside-inbound-rejected";
  }
  const inbound = parsed.inbound;
  const match = matchInbound(await loadBoardEntries(deps.repo, deps.today), inbound);
  // 현황판 연락처에도 브랜드 칸에도 없는 메일은 방문객 메일일 수 있다(PRD 인터뷰 16). VOC 메일 후보로 두고
  // 맥 VOC 워커(worker/voc.ts)가 방문객 메일인지 가른다. 브랜드 칸을 적은 메일은 브랜드라 예전처럼 되묻는다.
  if (!match.ok && match.reason === "none" && inbound.kind === "email" && !inbound.brand) {
    const saved = await deps.repo.saveVocMail({
      sender: inbound.from,
      subject: inbound.subject ? [...inbound.subject].slice(0, 500).join("") : null,
      body: [...inbound.body].slice(0, VOC_MAIL_BODY_MAX).join(""),
      channel: msg.channel,
      ts: msg.ts,
    });
    if (saved !== "not-ready") {
      await reply(VOC_MAIL_REPLY);
      return "aside-inbound-voc";
    }
  }
  if (!match.ok) {
    await reply(
      match.reason === "ambiguous"
        ? `브랜드가 여럿 걸려서 기록하지 않았어요(${match.names.slice(0, 5).join(", ")}). \`브랜드:\` 칸을 정확히 적어 다시 올려 주세요.`
        : "현황판에서 이 연락의 브랜드를 찾지 못했어요. 현황판에서 연락처를 잇거나 `브랜드:` 칸을 적어 다시 올려 주세요.",
    );
    return "aside-inbound-rejected";
  }
  const { entry } = match;
  const pid = entry.row.ref.participantId;
  const head = inbound.body.replace(/\s+/g, " ").trim();
  const note = `${ASIDE_KIND_LABEL[inbound.kind]}${inbound.subject ? ` "${inbound.subject.slice(0, 60)}"` : ""}: ${head.slice(0, 200)}${head.length > 200 ? "…" : ""}`;
  const ok = await applyAction(pid, { type: "received", kind: "message", note }, msg.user, reply, deps);
  if (!ok) return "aside-inbound-rejected";
  await deps.store.saveInbound({
    participantId: pid,
    exhibitionId: entry.exhibition.id,
    kind: inbound.kind,
    sender: inbound.from,
    subject: inbound.subject,
    body: inbound.body,
    channel: msg.channel,
    ts: msg.ts,
  });
  await reply(`${entry.row.name}(${entry.exhibition.name}) 줄에 받은 ${ASIDE_KIND_LABEL[inbound.kind]}로 기록했어요. 이 스레드에 \`초안\`이라고 쓰시면 답장 초안을 써요.`);
  return "aside-inbound";
}

async function asideSent(
  msg: PenguinMessage,
  sent: NonNullable<ReturnType<typeof parseAsideSent>>,
  reply: Reply,
  deps: PenguinDeps,
): Promise<Outcome> {
  const draft = await deps.store.latestDraftInThread(msg.channel, msg.threadTs!, ["handed"]);
  if (!draft) {
    await reply("이 스레드에 Aside에 넘긴 초안이 없어요.");
    return sent.kind === "sent" ? "aside-sent" : "aside-failed";
  }
  if (sent.kind === "failed") {
    await deps.store.updateDraft(draft.id, { status: "draft" });
    await reply(`Aside가 보내지 못했어요: ${sent.reason}. 다시 넘기려면 \`보내\`라고 써 주세요.`);
    return "aside-failed";
  }
  const t = await subjectState(draft.participantId, deps);
  if (!t) {
    await reply("현황판에서 그 출전을 찾지 못해 보낸 기록을 남기지 못했어요.");
    return "aside-sent";
  }
  const firstLine = draft.body.replace(/\s+/g, " ").trim().slice(0, 80);
  const plan: ActionPlan = {
    ok: true,
    patch: {},
    log: {
      direction: "outbound",
      kind: "message",
      channel: draft.kind === "email" ? "email" : "instagram",
      summary: `답장 보냄(우편펭귄 초안, Aside가 보냄): ${firstLine}`,
    },
  };
  if (!(await applyPlan(t, plan, msg.user, reply))) return "aside-sent";
  await deps.store.updateDraft(draft.id, { status: "sent" });
  const ref = draft.listNo ? `${draft.listNo}` : null;
  await reply(
    ref
      ? `보냄으로 현황판에 기록했어요. 허락 여부가 정해지면 \`${ref} 허락\`, \`${ref} 일부 허락\`, \`${ref} 거절\`로 바꿔 주세요.`
      : "보냄으로 현황판에 기록했어요. 허락 여부는 현황판에서 바꿔 주세요.",
  );
  return "aside-sent";
}
