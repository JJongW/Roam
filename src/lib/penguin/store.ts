import { hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import type { AsideKind } from "./aside";

/**
 * 우편펭귄의 대화 상태(0080). 연락 상태와 기록은 여기 두지 않는다 — 현황판 저장소(outreach-store.ts)가 주인이다.
 * Supabase가 없으면 메모리(로컬 개발과 테스트 전용). 서버리스 인스턴스마다 따로라 운영에선 쓰지 않는다.
 * PostgREST는 실패해도 throw하지 않는다 — error를 직접 보고 던진다(CLAUDE.md 쓰기 규약).
 */

export interface PenguinListItem {
  no: number;
  participantId: string;
  exhibitionId: string;
  name: string;
  exhibitionName: string;
}

export type DraftStatus = "draft" | "handed" | "sent" | "discarded";

export interface PenguinDraft {
  id: string;
  channel: string;
  threadTs: string;
  listNo: number | null;
  participantId: string;
  exhibitionId: string;
  brand: string;
  kind: AsideKind;
  recipient: string;
  subject: string | null;
  body: string;
  warnings: string[];
  status: DraftStatus;
  messageTs: string | null;
  createdBy: string | null;
  createdAt: string;
}

export type NewDraft = Omit<PenguinDraft, "id" | "status" | "messageTs" | "createdAt">;
export type DraftPatch = Partial<Pick<PenguinDraft, "body" | "warnings" | "status" | "messageTs">>;

export interface PenguinInbound {
  id: string;
  participantId: string;
  exhibitionId: string;
  kind: AsideKind;
  sender: string;
  subject: string | null;
  body: string;
  channel: string;
  ts: string;
  createdAt: string;
}

export interface PenguinStore {
  /** 처음 보는 event_id면 true(선점함), 이미 본 것이면 false. */
  claimEvent(eventId: string): Promise<boolean>;
  saveList(channel: string, ts: string, items: PenguinListItem[]): Promise<void>;
  /** 그 스레드에 올린 목록이 있으면 그것, 없으면 채널의 마지막 목록. */
  latestList(channel: string, threadTs: string | null): Promise<PenguinListItem[] | null>;
  createDraft(d: NewDraft): Promise<PenguinDraft>;
  updateDraft(id: string, patch: DraftPatch): Promise<PenguinDraft | null>;
  /**
   * 검토 중(draft)인 초안을 넘김이나 버림으로 차지한다. 상태가 아직 draft일 때만 바꾸는 조건부 고치기라,
   * 슬랙 버튼과 관리자 버튼이 거의 같이 눌려도 한쪽만 true를 받는다(먼저 누른 쪽이 이김, 2026-12-07).
   */
  claimDraft(id: string, to: "handed" | "discarded"): Promise<boolean>;
  getDraft(id: string): Promise<PenguinDraft | null>;
  /** 상태가 맞는 초안, 최근 것 먼저. 관리자 자동화 화면의 승인 대기(검토 중 초안)가 읽는다. */
  listDraftsByStatus(statuses: DraftStatus[], limit: number): Promise<PenguinDraft[]>;
  /** 그 스레드에서 가장 최근 초안 가운데 status가 맞는 것. */
  latestDraftInThread(channel: string, threadTs: string, statuses: DraftStatus[]): Promise<PenguinDraft | null>;
  saveInbound(i: Omit<PenguinInbound, "id" | "createdAt">): Promise<PenguinInbound>;
  inboundAt(channel: string, ts: string): Promise<PenguinInbound | null>;
  latestInbound(participantId: string): Promise<PenguinInbound | null>;
  /**
   * 행사 하나의 답장 초안과 받은 원문, 최근 것 먼저(관리자 연락 보드의 Aside 요청함, 2026-12-07).
   * to-aside.md, revisions.md를 대신한다. 같은 표를 읽기만 하고 따로 옮겨 적지 않는다.
   */
  listByExhibition(exhibitionId: string, limit?: number): Promise<{ drafts: PenguinDraft[]; inbound: PenguinInbound[] }>;
  /**
   * VOC(0098): 서비스 얘기가 있는지 AI가 아직 안 읽은 받은 글, 오래된 것 먼저. 칸이 없으면(0098 적용 전) "not-ready".
   * 맥 VOC 워커(worker/voc.ts)만 부른다.
   */
  /** since 이후에 받은 것만(0098 적용 뒤 지난 답장 전부를 VOC로 옮기지 않으려고 최근 30일로 자른다). */
  listInboundForVoc(limit: number, sinceIso: string): Promise<PenguinInbound[] | "not-ready">;
  /** 받은 글을 VOC로 읽었다고 남긴다(service: 서비스 얘기가 있어 VOC로 옮김, other: 없음). */
  markInboundVoc(id: string, verdict: "service" | "other"): Promise<void>;
}

/** 관리자 화면이 한 번에 읽는 줄 수(초안, 받은 원문 각각). */
export const EXHIBITION_FEED_LIMIT = 300;

const newId = () => globalThis.crypto.randomUUID();

export function createMemoryPenguinStore(): PenguinStore {
  const seen = new Set<string>();
  const lists: { channel: string; ts: string; items: PenguinListItem[]; at: number }[] = [];
  const drafts: PenguinDraft[] = [];
  const inbound: PenguinInbound[] = [];
  const vocChecked = new Map<string, "service" | "other">();
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();
  return {
    async claimEvent(id) {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
    async saveList(channel, ts, items) {
      lists.push({ channel, ts, items, at: ++clock });
    },
    async latestList(channel, threadTs) {
      const inChannel = lists.filter((l) => l.channel === channel).sort((a, b) => b.at - a.at);
      return (threadTs ? inChannel.find((l) => l.ts === threadTs) : undefined)?.items ?? inChannel[0]?.items ?? null;
    },
    async createDraft(d) {
      const row: PenguinDraft = { ...d, id: newId(), status: "draft", messageTs: null, createdAt: stamp() };
      drafts.push(row);
      return { ...row };
    },
    async updateDraft(id, patch) {
      const row = drafts.find((d) => d.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },
    async claimDraft(id, to) {
      const row = drafts.find((d) => d.id === id);
      if (!row || row.status !== "draft") return false;
      row.status = to;
      return true;
    },
    async getDraft(id) {
      const row = drafts.find((d) => d.id === id);
      return row ? { ...row } : null;
    },
    async listDraftsByStatus(statuses, limit) {
      return drafts
        .filter((d) => statuses.includes(d.status))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((d) => ({ ...d }));
    },
    async latestDraftInThread(channel, threadTs, statuses) {
      const hit = [...drafts]
        .reverse()
        .find((d) => d.channel === channel && d.threadTs === threadTs && statuses.includes(d.status));
      return hit ? { ...hit } : null;
    },
    async saveInbound(i) {
      const row: PenguinInbound = { ...i, id: newId(), createdAt: stamp() };
      inbound.push(row);
      return row;
    },
    async inboundAt(channel, ts) {
      return inbound.find((i) => i.channel === channel && i.ts === ts) ?? null;
    },
    async listInboundForVoc(limit, sinceIso) {
      return inbound
        .filter((i) => !vocChecked.has(i.id) && i.createdAt >= sinceIso)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit)
        .map((i) => ({ ...i }));
    },
    async markInboundVoc(id, verdict) {
      vocChecked.set(id, verdict);
    },
    async latestInbound(participantId) {
      return [...inbound].reverse().find((i) => i.participantId === participantId) ?? null;
    },
    async listByExhibition(exhibitionId, limit = EXHIBITION_FEED_LIMIT) {
      const newest = <T extends { exhibitionId: string; createdAt: string }>(xs: T[]) =>
        xs
          .filter((x) => x.exhibitionId === exhibitionId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
          .map((x) => ({ ...x }));
      return { drafts: newest(drafts), inbound: newest(inbound) };
    },
  };
}

type DraftRow = {
  id: string;
  channel: string;
  thread_ts: string;
  list_no: number | null;
  participant_id: string;
  exhibition_id: string;
  brand: string;
  kind: AsideKind;
  recipient: string;
  subject: string | null;
  body: string;
  warnings: string[] | null;
  status: DraftStatus;
  message_ts: string | null;
  created_by: string | null;
  created_at: string;
};

const fromDraftRow = (r: DraftRow): PenguinDraft => ({
  id: r.id,
  channel: r.channel,
  threadTs: r.thread_ts,
  listNo: r.list_no,
  participantId: r.participant_id,
  exhibitionId: r.exhibition_id,
  brand: r.brand,
  kind: r.kind,
  recipient: r.recipient,
  subject: r.subject,
  body: r.body,
  warnings: Array.isArray(r.warnings) ? r.warnings : [],
  status: r.status,
  messageTs: r.message_ts,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

type InboundRow = {
  id: string;
  participant_id: string;
  exhibition_id: string;
  kind: AsideKind;
  sender: string;
  subject: string | null;
  body: string;
  channel: string;
  ts: string;
  created_at: string;
};

const fromInboundRow = (r: InboundRow): PenguinInbound => ({
  id: r.id,
  participantId: r.participant_id,
  exhibitionId: r.exhibition_id,
  kind: r.kind,
  sender: r.sender,
  subject: r.subject,
  body: r.body,
  channel: r.channel,
  ts: r.ts,
  createdAt: r.created_at,
});

function fail(what: string, error: { message: string }): never {
  throw new Error(`[penguin] ${what} 실패: ${error.message}`);
}

function supabaseStore(): PenguinStore {
  const db = () => createServiceClient();
  return {
    async claimEvent(eventId) {
      const { error } = await db().from("slack_event_seen").insert({ event_id: eventId, app: "penguin" });
      if (!error) return true;
      if (error.code === "23505") return false;
      fail("event 선점", error);
    },
    async saveList(channel, ts, items) {
      const { error } = await db().from("penguin_list").insert({ channel, ts, items });
      if (error) fail("목록 저장", error);
    },
    async latestList(channel, threadTs) {
      if (threadTs) {
        const { data, error } = await db().from("penguin_list").select("items").eq("channel", channel).eq("ts", threadTs).limit(1);
        if (error) fail("목록 읽기", error);
        if (data?.[0]) return data[0].items as PenguinListItem[];
      }
      const { data, error } = await db()
        .from("penguin_list")
        .select("items")
        .eq("channel", channel)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) fail("목록 읽기", error);
      return (data?.[0]?.items as PenguinListItem[] | undefined) ?? null;
    },
    async createDraft(d) {
      const { data, error } = await db()
        .from("penguin_draft")
        .insert({
          channel: d.channel,
          thread_ts: d.threadTs,
          list_no: d.listNo,
          participant_id: d.participantId,
          exhibition_id: d.exhibitionId,
          brand: d.brand,
          kind: d.kind,
          recipient: d.recipient,
          subject: d.subject,
          body: d.body,
          warnings: d.warnings,
          created_by: d.createdBy,
        })
        .select("*")
        .single();
      if (error || !data) fail("초안 저장", error ?? { message: "행 없음" });
      return fromDraftRow(data as DraftRow);
    },
    async updateDraft(id, patch) {
      const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.body !== undefined) row.body = patch.body;
      if (patch.warnings !== undefined) row.warnings = patch.warnings;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.messageTs !== undefined) row.message_ts = patch.messageTs;
      const { data, error } = await db().from("penguin_draft").update(row).eq("id", id).select("*");
      if (error) fail("초안 고치기", error);
      return data?.[0] ? fromDraftRow(data[0] as DraftRow) : null;
    },
    async claimDraft(id, to) {
      const { data, error } = await db()
        .from("penguin_draft")
        .update({ status: to, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "draft")
        .select("id");
      if (error) fail("초안 차지하기", error);
      return (data?.length ?? 0) > 0;
    },
    async getDraft(id) {
      const { data, error } = await db().from("penguin_draft").select("*").eq("id", id).limit(1);
      if (error) fail("초안 읽기", error);
      return data?.[0] ? fromDraftRow(data[0] as DraftRow) : null;
    },
    async listDraftsByStatus(statuses, limit) {
      const { data, error } = await db()
        .from("penguin_draft")
        .select("*")
        .in("status", statuses)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) fail("초안 목록 읽기", error);
      return (data as DraftRow[]).map(fromDraftRow);
    },
    async latestDraftInThread(channel, threadTs, statuses) {
      const { data, error } = await db()
        .from("penguin_draft")
        .select("*")
        .eq("channel", channel)
        .eq("thread_ts", threadTs)
        .in("status", statuses)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) fail("초안 찾기", error);
      return data?.[0] ? fromDraftRow(data[0] as DraftRow) : null;
    },
    async saveInbound(i) {
      const { data, error } = await db()
        .from("penguin_inbound")
        .insert({
          participant_id: i.participantId,
          exhibition_id: i.exhibitionId,
          kind: i.kind,
          sender: i.sender,
          subject: i.subject,
          body: i.body,
          channel: i.channel,
          ts: i.ts,
        })
        .select("*")
        .single();
      if (error || !data) fail("받은 글 저장", error ?? { message: "행 없음" });
      return fromInboundRow(data as InboundRow);
    },
    async inboundAt(channel, ts) {
      const { data, error } = await db().from("penguin_inbound").select("*").eq("channel", channel).eq("ts", ts).limit(1);
      if (error) fail("받은 글 읽기", error);
      return data?.[0] ? fromInboundRow(data[0] as InboundRow) : null;
    },
    async latestInbound(participantId) {
      const { data, error } = await db()
        .from("penguin_inbound")
        .select("*")
        .eq("participant_id", participantId)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) fail("받은 글 읽기", error);
      return data?.[0] ? fromInboundRow(data[0] as InboundRow) : null;
    },
    async listInboundForVoc(limit, sinceIso) {
      const { data, error } = await db()
        .from("penguin_inbound")
        .select("*")
        .is("voc_checked_at", null)
        .gte("created_at", sinceIso)
        .order("created_at", { ascending: true })
        .limit(limit);
      // 0098 적용 전이면 칸이 없다(Postgres 42703, PostgREST PGRST204). 건너뛴다.
      if (error && (error.code === "42703" || error.code === "PGRST204")) return "not-ready";
      if (error) fail("VOC 볼 받은 글 읽기", error);
      return (data as InboundRow[]).map(fromInboundRow);
    },
    async markInboundVoc(id, verdict) {
      const { error } = await db()
        .from("penguin_inbound")
        .update({ voc_checked_at: new Date().toISOString(), voc_verdict: verdict })
        .eq("id", id);
      if (error) fail("받은 글 VOC 표시", error);
    },
    async listByExhibition(exhibitionId, limit = EXHIBITION_FEED_LIMIT) {
      const [d, i] = await Promise.all([
        db().from("penguin_draft").select("*").eq("exhibition_id", exhibitionId).order("created_at", { ascending: false }).limit(limit),
        db().from("penguin_inbound").select("*").eq("exhibition_id", exhibitionId).order("created_at", { ascending: false }).limit(limit),
      ]);
      if (d.error) fail("행사 초안 읽기", d.error);
      if (i.error) fail("행사 받은 글 읽기", i.error);
      return { drafts: (d.data as DraftRow[]).map(fromDraftRow), inbound: (i.data as InboundRow[]).map(fromInboundRow) };
    },
  };
}

let memory: PenguinStore | null = null;

export function getPenguinStore(): PenguinStore {
  if (hasSupabase) return supabaseStore();
  memory ??= createMemoryPenguinStore();
  return memory;
}
