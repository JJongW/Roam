// 결정으로 넘어온 것(0096) 저장소. Repository 밖에 따로 둔 이유: 기획과 결정 화면과 그 API만 쓰는 작은 표라
// 지표 기준(metric-alert-store.ts)처럼 메모리(키 없음, 시험)와 Supabase 두 가지만 둔다. 읽기와 쓰기 실패는 던진다(빈 값으로 위장하지 않는다).
// 0096 적용 전이면 isMissingTableError로 가려 화면은 "0096 적용 전"을 보인다.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DecisionItem, DecisionSourceKind, DecisionStatus } from "./decision-inbox";

export interface NewDecision {
  title: string;
  body: string | null;
  sourceKind: DecisionSourceKind;
  sourceRef: string | null;
  sourceHref: string | null;
  movedBy: string | null;
}

export type MoveResult = { state: "created"; item: DecisionItem } | { state: "already"; item: DecisionItem };
export type CloseResult = { state: "closed"; item: DecisionItem } | { state: "not-open"; item: DecisionItem } | { state: "not-found" };
export type MarkResult = { state: "ok"; item: DecisionItem } | { state: "not-decided"; item: DecisionItem } | { state: "not-found" };

export interface DecisionInboxStore {
  /** 최근 것부터 limit개. */
  list(limit?: number): Promise<DecisionItem[]>;
  /** 넘기기. 같은 출처가 이미 열려 있으면 새로 쓰지 않고 그 줄을 돌려준다(0096 열린 줄 unique). */
  move(d: NewDecision): Promise<MoveResult>;
  /** 닫기. 열린 줄만 닫는다(먼저 닫은 쪽이 이긴다). */
  close(id: string, r: { status: Exclude<DecisionStatus, "open">; answer: string | null; by: string | null }): Promise<CloseResult>;
  /** 문서로 옮김 표시(정함만). documented=false면 표시를 지운다. */
  markDocumented(id: string, m: { documented: boolean; docPath: string | null; by: string | null }): Promise<MarkResult>;
}

export function createMemoryDecisionInboxStore(): DecisionInboxStore & { rows: DecisionItem[] } {
  const rows: DecisionItem[] = [];
  let n = 0;
  const copy = (d: DecisionItem) => ({ ...d });
  return {
    rows,
    async list(limit = 200) {
      return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(copy);
    },
    async move(d) {
      const open = d.sourceRef ? rows.find((r) => r.status === "open" && r.sourceKind === d.sourceKind && r.sourceRef === d.sourceRef) : undefined;
      if (open) return { state: "already", item: copy(open) };
      n += 1;
      const row: DecisionItem = {
        ...d,
        id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        createdAt: new Date(Date.now() + n).toISOString(),
        status: "open",
        answer: null,
        answeredBy: null,
        answeredAt: null,
        documentedAt: null,
        documentedBy: null,
        docPath: null,
      };
      rows.push(row);
      return { state: "created", item: copy(row) };
    },
    async close(id, r) {
      const row = rows.find((x) => x.id === id);
      if (!row) return { state: "not-found" };
      if (row.status !== "open") return { state: "not-open", item: copy(row) };
      Object.assign(row, { status: r.status, answer: r.answer, answeredBy: r.by, answeredAt: new Date().toISOString() });
      return { state: "closed", item: copy(row) };
    },
    async markDocumented(id, m) {
      const row = rows.find((x) => x.id === id);
      if (!row) return { state: "not-found" };
      if (row.status !== "decided") return { state: "not-decided", item: copy(row) };
      Object.assign(
        row,
        m.documented
          ? { documentedAt: new Date().toISOString(), documentedBy: m.by, docPath: m.docPath }
          : { documentedAt: null, documentedBy: null, docPath: null },
      );
      return { state: "ok", item: copy(row) };
    },
  };
}

const UNIQUE_VIOLATION = "23505";
const COLS =
  "id, title, body, source_kind, source_ref, source_href, moved_by, created_at, status, answer, answered_by, answered_at, documented_at, documented_by, doc_path";

type Row = {
  id: string;
  title: string;
  body: string | null;
  source_kind: DecisionSourceKind;
  source_ref: string | null;
  source_href: string | null;
  moved_by: string | null;
  created_at: string;
  status: DecisionStatus;
  answer: string | null;
  answered_by: string | null;
  answered_at: string | null;
  documented_at: string | null;
  documented_by: string | null;
  doc_path: string | null;
};

export const fromRow = (r: Row): DecisionItem => ({
  id: r.id,
  title: r.title,
  body: r.body,
  sourceKind: r.source_kind,
  sourceRef: r.source_ref,
  sourceHref: r.source_href,
  movedBy: r.moved_by,
  createdAt: r.created_at,
  status: r.status,
  answer: r.answer,
  answeredBy: r.answered_by,
  answeredAt: r.answered_at,
  documentedAt: r.documented_at,
  documentedBy: r.documented_by,
  docPath: r.doc_path,
});

function fail(what: string, error: { message: string; code?: string }): never {
  const e = new Error(`${what}: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  throw e;
}

export function createSupabaseDecisionInboxStore(db: SupabaseClient): DecisionInboxStore {
  const getOne = async (id: string): Promise<DecisionItem | null> => {
    const { data, error } = await db.from("decision_inbox").select(COLS).eq("id", id).maybeSingle();
    if (error) fail("결정 한 줄 읽기", error);
    return data ? fromRow(data as Row) : null;
  };
  return {
    async list(limit = 200) {
      const { data, error } = await db.from("decision_inbox").select(COLS).order("created_at", { ascending: false }).limit(limit);
      if (error) fail("결정으로 넘어온 것 읽기", error);
      return (data as Row[]).map(fromRow);
    },
    async move(d) {
      const { data, error } = await db
        .from("decision_inbox")
        .insert({
          title: d.title,
          body: d.body,
          source_kind: d.sourceKind,
          source_ref: d.sourceRef,
          source_href: d.sourceHref,
          moved_by: d.movedBy,
        })
        .select(COLS)
        .single();
      if (!error) return { state: "created", item: fromRow(data as Row) };
      if (error.code !== UNIQUE_VIOLATION || !d.sourceRef) fail("결정으로 넘기기", error);
      const { data: open, error: e2 } = await db
        .from("decision_inbox")
        .select(COLS)
        .eq("source_kind", d.sourceKind)
        .eq("source_ref", d.sourceRef)
        .eq("status", "open")
        .maybeSingle();
      if (e2) fail("이미 넘긴 줄 읽기", e2);
      if (!open) fail("결정으로 넘기기", error);
      return { state: "already", item: fromRow(open as Row) };
    },
    async close(id, r) {
      // 열린 줄만 바꾼다. 동시에 두 번 눌러도 먼저 닫은 쪽만 남는다.
      const { data, error } = await db
        .from("decision_inbox")
        .update({ status: r.status, answer: r.answer, answered_by: r.by, answered_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "open")
        .select(COLS)
        .maybeSingle();
      if (error) fail("결정 닫기", error);
      if (data) return { state: "closed", item: fromRow(data as Row) };
      const cur = await getOne(id);
      return cur ? { state: "not-open", item: cur } : { state: "not-found" };
    },
    async markDocumented(id, m) {
      const patch = m.documented
        ? { documented_at: new Date().toISOString(), documented_by: m.by, doc_path: m.docPath }
        : { documented_at: null, documented_by: null, doc_path: null };
      const { data, error } = await db.from("decision_inbox").update(patch).eq("id", id).eq("status", "decided").select(COLS).maybeSingle();
      if (error) fail("문서로 옮김 표시", error);
      if (data) return { state: "ok", item: fromRow(data as Row) };
      const cur = await getOne(id);
      return cur ? { state: "not-decided", item: cur } : { state: "not-found" };
    },
  };
}
