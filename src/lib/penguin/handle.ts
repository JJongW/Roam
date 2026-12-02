import "server-only";
// 우편펭귄 대화 본체. /api/slack/events가 응답한 뒤(after) 부른다. 의존성은 모두 인자로 받는다(테스트는 mock).
//
// 흐름(docs/decisions/2026-12-02_우편펭귄-대화.md):
//  1. event_id 선점(두 번 처리 안 함)
//  2. Aside 글이면 형식대로 읽는다: [새 연락] → 현황판에 받은 연락 기록, `보냄` → 현황판에 보낸 기록
//  3. 승인자(SLACK_APPROVER_USER_IDS)의 글이면 명령으로 읽는다. 그 밖의 사람은 무시한다
//  4. 초안 스레드에서 명령이 아닌 승인자 글은 고칠 지시로만 Claude에 넘긴다
// 펭귄은 브랜드에 직접 보내지 않는다. 보내기는 Aside가 한다.
import type { Repository } from "@/lib/repositories/types";
import { loadContactBoard } from "@/lib/brands/board-load";
import type { BoardRow } from "@/lib/brands/board";
import { openRequest, planContactAction, type ActionPlan } from "@/lib/brands/contact-actions";
import { ALLOWED_USE_LABEL, CONTACT_STATUS_LABEL } from "@/lib/brands/contact";
import { getOutreachStore, subjectsFromGraph, type ContactSubject, type OutreachStore, type SubjectState } from "@/lib/brands/outreach-store";
import type { ContactAction } from "@/lib/schemas";
import { ASIDE_KIND_LABEL, handoffText, parseAsideInbound, parseAsideSent, type AsideKind } from "./aside";
import { checkDraft } from "./check";
import type { DraftWriter } from "./claude";
import { PENGUIN_HELP, parseCommand, type PenguinCommand, type PenguinStatusWord } from "./commands";
import { draftMessage, listItems, listText } from "./format";
import { loadBoardEntries, loadUnanswered } from "./inbox";
import { matchInbound } from "./pick";
import { draftUserPrompt, reviseUserPrompt, type DraftContext } from "./prompt";
import type { PenguinDraft, PenguinStore } from "./store";

export interface PenguinMessage {
  user: string;
  text: string;
  ts: string;
  threadTs: string | null;
  channel: string;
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
  writeDraft: DraftWriter | null;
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
  | "aside-sent"
  | "aside-failed"
  | "list"
  | "draft"
  | "revise"
  | "status"
  | "done"
  | "send"
  | "discard"
  | "help"
  | "error";

const STATUS_TO: Record<PenguinStatusWord, string> = { 허락: "허락으로", "일부 허락": "일부 허락으로", 거절: "거절로" };
const actorOf = (userId: string) => `slack:${userId}`;
const NO_DRAFT_KEY = "ANTHROPIC_API_KEY가 없어 초안을 쓸 수 없어요. Vercel env에 넣어 주세요.";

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

type Reply = (text: string, blocks?: unknown[]) => Promise<{ ts: string }>;

async function route(msg: PenguinMessage, thread: string, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  const isAside = !!deps.asideUserId && msg.user === deps.asideUserId;
  const isApprover = deps.approvers.includes(msg.user);

  // Aside 형식이 먼저다. Aside 계정이 승인자 목록에도 있으면 형식이 아닌 글만 명령으로 읽는다.
  if (isAside) {
    const inbound = parseAsideInbound(msg.text);
    if (inbound) return asideInbound(msg, inbound, reply, deps);
    if (msg.threadTs) {
      const sent = parseAsideSent(msg.text);
      if (sent) return asideSent(msg, sent, reply, deps);
    }
    if (!isApprover) return "ignored-speaker";
  }
  if (!isApprover) return "ignored-speaker";

  const cmd = parseCommand(msg.text);
  const active = msg.threadTs ? await deps.store.latestDraftInThread(msg.channel, msg.threadTs, ["draft"]) : null;
  if (!cmd) {
    if (active) return revise(active, msg.text, msg.user, reply, deps);
    await reply(PENGUIN_HELP);
    return "help";
  }
  return command(cmd, msg, thread, active, reply, deps);
}

async function command(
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
      const ok = await applyAction(item.participantId, { type: "set-status", status: cmd.status }, msg.user, reply, deps);
      if (ok) await reply(`${cmd.no}번 ${item.name} 상태를 ${STATUS_TO[cmd.word]} 바꿨어요.`);
      return "status";
    }
    case "done": {
      const item = await findNo(msg, cmd.no, reply, deps);
      if (!item) return "help";
      const target = await subjectState(item.participantId, deps);
      if (!target) {
        await reply(`${cmd.no}번 출전을 현황판에서 찾지 못했어요.`);
        return "done";
      }
      let action: ContactAction;
      if (openRequest(target.state.logs)) action = { type: "resolve-request" };
      else if (target.state.view.status === "replied") {
        await reply(`${cmd.no}번은 답장 상태라 끝내려면 허락 여부를 골라 주세요: \`${cmd.no} 허락\`, \`${cmd.no} 일부 허락\`, \`${cmd.no} 거절\``);
        return "done";
      } else action = { type: "note", text: "슬랙에서 처리함으로 표시" };
      const ok = await applyAction(item.participantId, action, msg.user, reply, deps);
      if (ok) await reply(`${cmd.no}번 ${item.name} 줄에 처리함을 기록했어요.`);
      return "done";
    }
    case "send": {
      if (!active) {
        await reply("이 스레드에 보낼 초안이 없어요.");
        return "send";
      }
      await handOff(active, (text) => reply(text), deps);
      return "send";
    }
    case "discard": {
      if (!active) {
        await reply("이 스레드에 버릴 초안이 없어요.");
        return "discard";
      }
      await deps.store.updateDraft(active.id, { status: "discarded" });
      await reply("초안을 버렸어요.");
      return "discard";
    }
  }
}

async function findNo(msg: PenguinMessage, no: number, reply: Reply, deps: PenguinDeps) {
  const list = await deps.store.latestList(msg.channel, msg.threadTs);
  const item = list?.find((i) => i.no === no);
  if (!item) await reply(list ? `${no}번이 마지막 목록에 없어요. \`목록\`으로 다시 봐 주세요.` : "아직 올린 목록이 없어요. 먼저 `목록`이라고 써 주세요.");
  return item ?? null;
}

async function subjectState(
  participantId: string,
  deps: PenguinDeps,
): Promise<{ subject: ContactSubject; state: SubjectState; store: OutreachStore } | null> {
  const graph = await deps.repo.loadExhibitorGraph();
  const subject = subjectsFromGraph(graph, [participantId])[0];
  if (!subject) return null;
  const store = deps.outreach ?? (await getOutreachStore(deps.repo));
  const state = (await store.read([subject])).get(participantId);
  return state ? { subject, state, store } : null;
}

/** 현황판 저장소에 기존 함수(planContactAction → store.apply)로 쓴다. 관리자 화면의 한 번 누르기와 같은 길이다. */
async function applyAction(participantId: string, action: ContactAction, userId: string, reply: Reply, deps: PenguinDeps) {
  const t = await subjectState(participantId, deps);
  if (!t) {
    await reply("현황판에서 그 출전을 찾지 못했어요.");
    return false;
  }
  const plan = planContactAction(t.state.view, action, { today: deps.today, logs: t.state.logs });
  return applyPlan(t, plan, userId, reply);
}

async function applyPlan(
  t: { subject: ContactSubject; store: OutreachStore },
  plan: ActionPlan,
  actorId: string,
  reply: Reply,
) {
  if (!plan.ok) {
    await reply(`바꾸지 않았어요: ${plan.reason}`);
    return false;
  }
  const r = await t.store.apply(t.subject, plan, actorOf(actorId));
  if (!r.ok) {
    await reply(`저장하지 못했어요: ${r.reason}`);
    return false;
  }
  return true;
}

interface Context {
  ctx: DraftContext;
  kind: AsideKind;
  recipient: string;
  subject: string | null;
  protectedTerms: string[];
}

async function buildContext(participantId: string, exhibitionId: string, deps: PenguinDeps): Promise<Context | string> {
  const fair = (await deps.repo.listExhibitions({ limit: 500 })).data.find((e) => e.id === exhibitionId);
  if (!fair) return "그 박람회를 찾지 못했어요.";
  const { rows } = await loadContactBoard(deps.repo, fair, deps.today);
  const row: BoardRow | undefined = rows.find((r) => r.ref.participantId === participantId);
  const t = await subjectState(participantId, deps);
  if (!row || !t) return "현황판에서 그 출전을 찾지 못했어요.";
  const inbound = await deps.store.latestInbound(participantId);
  let kind: AsideKind;
  let recipient: string;
  if (inbound) {
    kind = inbound.kind;
    recipient = inbound.sender;
  } else if (row.email && (t.state.view.channel === "email" || !row.handle)) {
    kind = "email";
    recipient = row.email;
  } else if (row.handle) {
    kind = "instagram";
    recipient = row.handle;
  } else return "보낼 곳(메일이나 인스타)이 현황판에 없어요.";
  const logs = [...t.state.logs]
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
    .slice(-12)
    .map((l) => ({ occurredAt: l.occurredAt, direction: l.direction, summary: l.summary }));
  return {
    kind,
    recipient,
    subject: inbound?.subject ?? null,
    protectedTerms: [fair.name, row.name],
    ctx: {
      brand: row.name,
      exhibition: fair.name,
      kind,
      recipient,
      statusLabel: CONTACT_STATUS_LABEL[t.state.view.status],
      allowedUse: t.state.view.allowedUse.map((u) => ALLOWED_USE_LABEL[u] ?? u),
      received: inbound ? { subject: inbound.subject, body: inbound.body } : null,
      logs,
    },
  };
}

async function writeOrExplain(prompt: string, reply: Reply, deps: PenguinDeps): Promise<string | null> {
  if (!deps.writeDraft) {
    await reply(NO_DRAFT_KEY);
    return null;
  }
  try {
    return await deps.writeDraft(prompt);
  } catch (e) {
    console.error("[penguin] 초안 실패", { error: e instanceof Error ? e.message : String(e) });
    await reply(`초안을 쓰지 못했어요(${e instanceof Error ? e.message.slice(0, 80) : "알 수 없는 오류"}). 잠시 뒤 다시 써 주세요.`);
    return null;
  }
}

async function makeDraft(
  target: { participantId: string; exhibitionId: string; no: number | null },
  msg: PenguinMessage,
  thread: string,
  reply: Reply,
  deps: PenguinDeps,
): Promise<Outcome> {
  const c = await buildContext(target.participantId, target.exhibitionId, deps);
  if (typeof c === "string") {
    await reply(c);
    return "draft";
  }
  const body = await writeOrExplain(draftUserPrompt(c.ctx), reply, deps);
  if (!body) return "draft";
  const warnings = checkDraft(body, c.protectedTerms);
  const draft = await deps.store.createDraft({
    channel: msg.channel,
    threadTs: thread,
    listNo: target.no,
    participantId: target.participantId,
    exhibitionId: target.exhibitionId,
    brand: c.ctx.brand,
    kind: c.kind,
    recipient: c.recipient,
    subject: c.subject,
    body,
    warnings,
    createdBy: actorOf(msg.user),
  });
  const m = draftMessage({ id: draft.id, no: target.no, brand: draft.brand, kind: draft.kind, recipient: draft.recipient, body, warnings });
  const posted = await reply(m.text, m.blocks);
  await deps.store.updateDraft(draft.id, { messageTs: posted.ts });
  return "draft";
}

/** 고치기. 지시는 명령으로 읽지 않고 그대로 Claude에 고칠 점으로만 넘긴다. */
async function revise(draft: PenguinDraft, instruction: string, userId: string, reply: Reply, deps: PenguinDeps): Promise<Outcome> {
  const c = await buildContext(draft.participantId, draft.exhibitionId, deps);
  if (typeof c === "string") {
    await reply(c);
    return "revise";
  }
  // 받는 곳은 첫 초안 그대로(고치는 사이 바뀌지 않게).
  const ctx = { ...c.ctx, kind: draft.kind, recipient: draft.recipient };
  const body = await writeOrExplain(reviseUserPrompt(ctx, draft.body, instruction), reply, deps);
  if (!body) return "revise";
  const warnings = checkDraft(body, c.protectedTerms);
  await deps.store.updateDraft(draft.id, { body, warnings });
  const m = draftMessage({ id: draft.id, no: draft.listNo, brand: draft.brand, kind: draft.kind, recipient: draft.recipient, body, warnings, revised: true });
  const posted = await reply(m.text, m.blocks);
  await deps.store.updateDraft(draft.id, { messageTs: posted.ts });
  console.info("[penguin] 고침", { draftId: draft.id, by: userId });
  return "revise";
}

/** Aside에게 보내 달라고 넘긴다. 펭귄이 브랜드에 보내는 길은 없다. 버튼(button.ts)과 `보내` 명령이 같이 쓴다. */
export async function handOff(
  draft: PenguinDraft,
  post: (text: string) => Promise<{ ts: string }>,
  deps: Pick<PenguinDeps, "store" | "asideUserId">,
): Promise<boolean> {
  if (draft.status !== "draft") {
    await post(draft.status === "handed" ? "이미 Aside에 넘긴 초안이에요." : "이 초안은 더 넘길 수 없어요.");
    return false;
  }
  if (!deps.asideUserId) {
    await post("SLACK_ASIDE_USER_ID가 없어 Aside에게 넘기지 못했어요. Vercel env에 넣어 주세요.");
    return false;
  }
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
  await deps.store.updateDraft(draft.id, { status: "handed" });
  return true;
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
