// 답 안 한 연락 고르기와 Aside 새 연락의 브랜드 찾기. 순수.
//
// "답 안 한 연락" = 우리가 답할 차례인 줄. 현황판 할 일 표시 가운데 둘이다(lib/brands/board.ts actionFlags):
//  - reply-unprocessed: 가장 최근에 오간 말이 브랜드 것(우리가 답할 차례)
//  - request-open: 받은 수정이나 내려 달라는 요청을 아직 처리하지 않음
// overdue(보낸 지 7일 넘게 답 없음)와 decision-pending(우리가 답했고 허락 여부만 남음)은
// 브랜드가 답할 차례라 넣지 않는다(2026-12-28 Ted).
import { ACTION_FLAG_LABEL, type ActionFlag, type BoardRow } from "@/lib/brands/board";
import { normalizeHandle } from "@/lib/brands/outreach";
import type { AsideInbound } from "./aside";

export interface BoardEntry {
  exhibition: { id: string; name: string; startDate: string };
  row: BoardRow;
}

export const UNANSWERED_FLAGS: ActionFlag[] = ["reply-unprocessed", "request-open"];

export interface UnansweredItem {
  participantId: string;
  exhibitionId: string;
  exhibitionName: string;
  name: string;
  reasons: string[];
  lastLog: BoardRow["lastLog"];
}

export function pickUnanswered(entries: BoardEntry[]): UnansweredItem[] {
  return entries
    .filter((e) => e.row.flags.some((f) => UNANSWERED_FLAGS.includes(f)))
    .sort(
      // 오래 기다린 것 먼저, 같으면 이름순.
      (a, b) =>
        (a.row.lastLog?.occurredAt ?? "").localeCompare(b.row.lastLog?.occurredAt ?? "") ||
        a.row.name.localeCompare(b.row.name, "ko"),
    )
    .map((e) => ({
      participantId: e.row.ref.participantId,
      exhibitionId: e.exhibition.id,
      exhibitionName: e.exhibition.name,
      name: e.row.name,
      reasons: e.row.flags.filter((f) => UNANSWERED_FLAGS.includes(f)).map((f) => ACTION_FLAG_LABEL[f]),
      lastLog: e.row.lastLog,
    }));
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export type InboundMatch =
  | { ok: true; entry: BoardEntry; by: "email" | "instagram" | "name" }
  | { ok: false; reason: "none" }
  | { ok: false; reason: "ambiguous"; names: string[] };

/**
 * Aside 새 연락이 어느 브랜드인가. 보낸 곳(메일, 인스타 계정)이 현황판 줄의 연락처와 같으면 그 줄,
 * 아니면 `브랜드:` 칸이 줄 이름과 같으면 그 줄. 브랜드가 둘 이상 걸리면 고르지 않는다(사람이 현황판에서 잇는다).
 * 같은 브랜드가 박람회 여럿에 나왔으면 가장 최근 박람회 줄에 기록한다.
 */
export function matchInbound(entries: BoardEntry[], inbound: AsideInbound): InboundMatch {
  const byContact = entries.filter((e) =>
    inbound.kind === "email"
      ? e.row.email?.toLowerCase() === inbound.from
      : normalizeHandle(e.row.handle) === normalizeHandle(inbound.from),
  );
  const byName = inbound.brand ? entries.filter((e) => squash(e.row.name) === squash(inbound.brand!)) : [];
  const [hits, by] = byContact.length
    ? ([byContact, inbound.kind] as const)
    : ([byName, "name"] as const);
  if (!hits.length) return { ok: false, reason: "none" };
  const brands = new Map<string, BoardEntry[]>();
  for (const h of hits) {
    const key = h.row.exhibitorId ?? h.row.ref.exhibitorId;
    brands.set(key, [...(brands.get(key) ?? []), h]);
  }
  if (brands.size > 1) return { ok: false, reason: "ambiguous", names: [...new Set(hits.map((h) => h.row.name))] };
  const latest = [...hits].sort((a, b) => b.exhibition.startDate.localeCompare(a.exhibition.startDate))[0];
  return { ok: true, entry: latest, by };
}
