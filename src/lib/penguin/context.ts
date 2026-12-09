import "server-only";
// 초안 맥락 읽기. Vercel(/api/slack/events)은 초안 요청을 큐에 넣기 전에 한 번 읽어 "보낼 곳이 없어요" 같은 답을 바로 하고,
// 맥 워커(worker/penguin.ts)는 claude를 부르기 직전에 다시 읽는다(큐에서 기다리는 사이 현황판이 바뀌었을 수 있다).
// 큐(job 표)에는 이 맥락을 넣지 않는다. 받은 글 원문과 메일 주소는 펭귄 표(RLS, 서비스 롤 전용)에만 둔다.
import type { Repository } from "@/lib/repositories/types";
import { loadContactBoard } from "@/lib/brands/board-load";
import type { BoardRow } from "@/lib/brands/board";
import { ALLOWED_USE_LABEL, CONTACT_STATUS_LABEL } from "@/lib/brands/contact";
import { getOutreachStore, subjectsFromGraph, type ContactSubject, type OutreachStore, type SubjectState } from "@/lib/brands/outreach-store";
import type { AsideKind } from "./aside";
import type { DraftContext } from "./prompt";
import type { PenguinStore } from "./store";

export interface ContextDeps {
  repo: Repository;
  store: PenguinStore;
  today: string;
  /** 테스트가 현황판 저장소를 바꿔 끼운다. 기본은 getOutreachStore(repo). */
  outreach?: OutreachStore;
}

export async function subjectState(
  participantId: string,
  deps: Pick<ContextDeps, "repo" | "outreach">,
): Promise<{ subject: ContactSubject; state: SubjectState; store: OutreachStore } | null> {
  const graph = await deps.repo.loadExhibitorGraph();
  const subject = subjectsFromGraph(graph, [participantId])[0];
  if (!subject) return null;
  const store = deps.outreach ?? (await getOutreachStore(deps.repo));
  const state = (await store.read([subject])).get(participantId);
  return state ? { subject, state, store } : null;
}

export interface DraftTarget {
  ctx: DraftContext;
  kind: AsideKind;
  recipient: string;
  subject: string | null;
  protectedTerms: string[];
}

/** 초안 맥락. 못 쓰는 경우는 사람에게 보일 이유 한 줄(문자열)을 돌려준다. */
export async function buildDraftContext(participantId: string, exhibitionId: string, deps: ContextDeps): Promise<DraftTarget | string> {
  const fair = (await deps.repo.listExhibitions({ limit: 500, includeUnpublished: true })).data.find((e) => e.id === exhibitionId);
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
