// card-news.v1 파일 ↔ DB(0084) 맞추기. 계획(planCardNewsSync)은 순수하고, 쓰기(applyCardNewsSync)는 계획대로만 한다.
// 규칙
//  - 파일에 적힌 칸만 맞춘다. 적지 않은 칸(undefined)은 DB 값을 그대로 둔다.
//  - 편과 브랜드 줄을 지우지 않는다. DB에만 있는 편은 "파일에 없음"으로 알리기만 한다.
//  - 올릴 시각은 관리자(/admin/content)에서 정한다(2026-12-14). DB에 정한 시각(시각 미정 아님)이 있고 파일 시각이 다르면
//    DB를 두고 알리기만 한다. 파일 시각은 DB가 비었거나 시각 미정일 때만 들어간다. 파일로 덮으려면 plannedFromFile.
//  - 관리자에서 고친 칸(change_log source=admin, lib/card-news/admin-edits.ts)은 파일이 덮지 않는다. 편 상태, 올린 시각과 주소,
//    메모, 브랜드 확답처럼 운영 중에 바뀌는 사실은 관리자가 원천이다(2026-12-16). 파일 값이 다르면 DB를 두고 알리기만 한다.
//    파일로 덮으려면 adminFromFile(--admin-from-file). 관리자가 안 건드린 칸과 새 편, 새 브랜드 줄은 예전처럼 파일이 채운다.
//  - 지운 편(change_log deleted, 2026-12-22)은 DB에 없어도 파일이 다시 만들지 않는다. 관리자에서 뺀 브랜드 줄(removed)도
//    다시 넣지 않는다. 다시 만들려면 adminFromFile. 브랜드에 "remove": true를 적으면 그 줄을 뺀다(파일이 지우는 유일한 길).
//  - participantId 없이 이름만 적힌 브랜드는 그 박람회 출전 표기 이름(flatName)으로 찾는다. 하나로 안 정해지면 쓰지 않고 알린다.
import { flatName } from "@/lib/exhibitor/identity";
import type { Repository } from "@/lib/repositories/types";
import type { CardNewsBrandPatch, CardNewsEpisode, CardNewsEpisodePatch } from "@/lib/types";
import { REMOVED_FIELD, brandEntityId, type CardNewsAdminEdits } from "./admin-edits";
import type { CardNewsFile, CardNewsFileBrand, CardNewsFileEpisode } from "./schema";

export interface FieldDiff {
  field: string;
  from: unknown;
  to: unknown;
}

export interface BrandPlan {
  participantId: string;
  name: string;
  /** remove: 파일에 "remove": true라 이 줄을 뺀다. */
  kind: "create" | "update" | "same" | "remove";
  diffs: FieldDiff[];
  patch: CardNewsBrandPatch;
  /** 관리자에서 고친 칸이라 파일 값을 쓰지 않은 것. */
  kept: KeptField[];
}

/** 관리자에서 고친 칸이라 DB를 두고 파일 값을 쓰지 않은 칸. */
export interface KeptField {
  field: string;
  db: unknown;
  file: unknown;
}

export interface EpisodePlan {
  no: number;
  title: string;
  kind: "create" | "update" | "same";
  episodeId: string | null;
  diffs: FieldDiff[];
  patch: CardNewsEpisodePatch;
  brands: BrandPlan[];
  /** 이름으로 출전을 못 정한 브랜드. 쓰지 않는다. */
  unresolved: { name: string; reason: string }[];
  /** DB에만 있는 브랜드 줄(지우지 않는다). */
  brandsNotInFile: string[];
  /** 관리자에서 정한 올릴 시각이 파일과 달라 DB를 둔 경우. 쓰지 않는다. */
  plannedKept: { db: string; file: string | null } | null;
  /** 관리자에서 고친 칸이라 DB를 둔 칸(올릴 시각 말고). */
  kept: KeptField[];
  /** 지운 편이라 다시 만들지 않음(DB에 없고 change_log에 지운 기록이 있음). */
  deletedKept: boolean;
  /** 관리자에서 뺀 브랜드 줄이라 다시 넣지 않은 것. */
  removedKept: string[];
}

export interface CardNewsSyncOptions {
  /** 관리자에서 정한 올릴 시각도 파일 값으로 덮는다(npm run card-news --planned-from-file). */
  plannedFromFile?: boolean;
  /** 관리자에서 고친 칸(change_log). 없으면 막지 않는다. */
  adminEdits?: CardNewsAdminEdits;
  /** 관리자에서 고친 칸도 파일 값으로 덮는다(npm run card-news --admin-from-file). */
  adminFromFile?: boolean;
}

export interface CardNewsSyncPlan {
  exhibitionId: string;
  episodes: EpisodePlan[];
  /** DB에만 있는 편(지우지 않는다). */
  notInFile: { no: number; title: string }[];
}

/** 이 박람회의 출전(참가 사실). */
export interface FairParticipant {
  id: string;
  displayName: string;
  aliases?: string[];
}

const EPISODE_FIELDS = ["title", "status", "slideCount", "plannedAt", "plannedTentative", "postedAt", "permalink", "mediaId", "exportDir", "note", "publishVia"] as const;
const TIME_FIELDS = new Set<string>(["plannedAt", "postedAt"]);

/** 시각은 같은 순간이면 같다(DB는 +00:00, 파일은 +09:00으로 적는다). */
function same(field: string, a: unknown, b: unknown): boolean {
  if (TIME_FIELDS.has(field) && typeof a === "string" && typeof b === "string") return Date.parse(a) === Date.parse(b);
  return (a ?? null) === (b ?? null);
}

/** 이름으로 출전 찾기. 표기 이름이나 별칭의 flatName이 같은 출전이 하나뿐일 때만 정한다. */
export function resolveParticipantByName(
  name: string,
  participants: FairParticipant[],
): { ok: true; id: string } | { ok: false; reason: string } {
  const key = flatName(name);
  if (!key) return { ok: false, reason: "이름이 비었어요" };
  const hits = participants.filter((p) => [p.displayName, ...(p.aliases ?? [])].some((n) => flatName(n) === key));
  if (hits.length === 1) return { ok: true, id: hits[0].id };
  if (hits.length === 0) return { ok: false, reason: "이 박람회 출전에서 이름을 못 찾았어요" };
  return { ok: false, reason: `같은 이름 출전이 ${hits.length}곳이에요(${hits.map((h) => h.id).join(", ")})` };
}

function planBrand(fb: CardNewsFileBrand, pid: string, cur: CardNewsEpisode | undefined, adminFields: Set<string> | undefined): BrandPlan {
  const row = cur?.brands.find((b) => b.participantId === pid);
  const want: CardNewsBrandPatch = {};
  if (fb.confirm !== undefined) want.confirm = fb.confirm;
  if (fb.slideNo !== undefined) want.slideNo = fb.slideNo;
  if (fb.note !== undefined) want.note = fb.note;
  if (!row) {
    return {
      participantId: pid,
      name: fb.name,
      kind: "create",
      diffs: Object.entries(want).map(([field, to]) => ({ field, from: null, to })),
      patch: want,
      kept: [],
    };
  }
  const diffs: FieldDiff[] = [];
  const kept: KeptField[] = [];
  const patch: CardNewsBrandPatch = {};
  for (const [field, to] of Object.entries(want) as [keyof CardNewsBrandPatch, unknown][]) {
    if (!same(field, row[field], to)) {
      if (adminFields?.has(field)) {
        kept.push({ field, db: row[field], file: to });
        continue;
      }
      diffs.push({ field, from: row[field], to });
      (patch as Record<string, unknown>)[field] = to;
    }
  }
  return { participantId: pid, name: row.name || fb.name, kind: diffs.length ? "update" : "same", diffs, patch, kept };
}

function planEpisode(fe: CardNewsFileEpisode, cur: CardNewsEpisode | undefined, participants: FairParticipant[], opts: CardNewsSyncOptions): EpisodePlan {
  // 지운 편은 다시 만들지 않는다. 파일에 남아 있어도 알리기만 한다.
  if (!cur && !opts.adminFromFile && opts.adminEdits?.deletedNos.has(fe.no)) {
    return {
      no: fe.no,
      title: fe.title,
      kind: "same",
      episodeId: null,
      diffs: [],
      patch: {},
      brands: [],
      unresolved: [],
      brandsNotInFile: [],
      plannedKept: null,
      kept: [],
      deletedKept: true,
      removedKept: [],
    };
  }
  const want: CardNewsEpisodePatch = {};
  for (const f of EPISODE_FIELDS) {
    const v = fe[f];
    if (v !== undefined) (want as Record<string, unknown>)[f] = v;
  }
  // 관리자에서 정한 시각(DB에 있고 시각 미정 아님)은 파일이 되돌리지 않는다. 어느 쪽이 나중에 바뀌었는지 표에 기록이 없어,
  // 정한 시각이 있으면 DB를 원천으로 본다. 파일이 같은 시각이면 아무것도 하지 않는다.
  let plannedKept: EpisodePlan["plannedKept"] = null;
  if (
    !opts.plannedFromFile &&
    want.plannedAt !== undefined &&
    cur?.plannedAt &&
    !cur.plannedTentative &&
    !same("plannedAt", cur.plannedAt, want.plannedAt)
  ) {
    plannedKept = { db: cur.plannedAt, file: want.plannedAt };
    delete want.plannedAt;
    delete want.plannedTentative;
  }
  // 파일이 올릴 시각을 정했는데 임시 표시를 적지 않았으면, DB에 남은 "시각 미정"을 푼다(0100).
  if (want.plannedAt !== undefined && want.plannedTentative === undefined && cur?.plannedTentative) want.plannedTentative = false;
  const diffs: FieldDiff[] = [];
  const kept: KeptField[] = [];
  let patch: CardNewsEpisodePatch;
  if (!cur) {
    patch = want;
    for (const [field, to] of Object.entries(want)) if (to !== null) diffs.push({ field, from: null, to });
  } else {
    patch = {};
    const adminFields = opts.adminFromFile ? undefined : opts.adminEdits?.episodes.get(cur.id);
    for (const [field, to] of Object.entries(want)) {
      const from = (cur as unknown as Record<string, unknown>)[field];
      if (!same(field, from, to)) {
        if (adminFields?.has(field)) {
          kept.push({ field, db: from ?? null, file: to });
          continue;
        }
        diffs.push({ field, from, to });
        (patch as Record<string, unknown>)[field] = to;
      }
    }
  }

  const fairIds = new Set(participants.map((p) => p.id));
  const brands: BrandPlan[] = [];
  const unresolved: EpisodePlan["unresolved"] = [];
  const removedKept: string[] = [];
  for (const fb of fe.brands ?? []) {
    let pid = fb.participantId;
    if (pid && !fairIds.has(pid)) {
      unresolved.push({ name: fb.name, reason: `${pid}는 이 박람회 출전이 아니에요` });
      continue;
    }
    if (!pid) {
      const r = resolveParticipantByName(fb.name, participants);
      if (!r.ok) {
        unresolved.push({ name: fb.name, reason: r.reason });
        continue;
      }
      pid = r.id;
    }
    if (brands.some((b) => b.participantId === pid)) {
      unresolved.push({ name: fb.name, reason: `같은 출전(${pid})이 이 편에 두 번 있어요` });
      continue;
    }
    const brandAdmin = cur && !opts.adminFromFile ? opts.adminEdits?.brands.get(brandEntityId(cur.id, pid)) : undefined;
    const row = cur?.brands.find((b) => b.participantId === pid);
    if (fb.remove) {
      // 빼라는 줄. DB에 없으면 할 일이 없다.
      if (row) brands.push({ participantId: pid, name: row.name || fb.name, kind: "remove", diffs: [], patch: {}, kept: [] });
      continue;
    }
    if (!row && brandAdmin?.has(REMOVED_FIELD)) {
      removedKept.push(fb.name);
      continue;
    }
    brands.push(planBrand(fb, pid, cur, brandAdmin));
  }
  const filePids = new Set(brands.map((b) => b.participantId));
  const brandsNotInFile = (cur?.brands ?? []).filter((b) => !filePids.has(b.participantId)).map((b) => b.name || b.participantId);

  const changed = diffs.length > 0;
  return {
    no: fe.no,
    title: fe.title,
    kind: !cur ? "create" : changed ? "update" : "same",
    episodeId: cur?.id ?? null,
    diffs,
    patch,
    brands,
    unresolved,
    brandsNotInFile,
    plannedKept,
    kept,
    deletedKept: false,
    removedKept,
  };
}

/** 파일과 DB의 이 박람회 편, 출전 목록으로 계획을 만든다. 쓰지 않는다. */
export function planCardNewsSync(
  file: CardNewsFile,
  current: CardNewsEpisode[],
  participants: FairParticipant[],
  opts: CardNewsSyncOptions = {},
): CardNewsSyncPlan {
  const mine = current.filter((e) => e.exhibitionId === file.exhibitionId);
  const episodes = [...file.episodes]
    .sort((a, b) => a.no - b.no)
    .map((fe) => planEpisode(fe, mine.find((e) => e.no === fe.no), participants, opts));
  const fileNos = new Set(file.episodes.map((e) => e.no));
  const notInFile = mine.filter((e) => !fileNos.has(e.no)).map((e) => ({ no: e.no, title: e.title }));
  return { exhibitionId: file.exhibitionId, episodes, notInFile };
}

/** 쓸 것이 있나(편이나 브랜드 줄 하나라도 create, update). */
export function hasWrites(plan: CardNewsSyncPlan): boolean {
  return plan.episodes.some((e) => e.kind !== "same" || e.brands.some((b) => b.kind !== "same"));
}

function show(v: unknown): string {
  if (v === null || v === undefined) return "(비어 있음)";
  return typeof v === "string" ? v : JSON.stringify(v);
}

/** 드라이런과 --apply가 같이 찍는 계획 줄. */
export function formatCardNewsPlan(plan: CardNewsSyncPlan): string[] {
  const out: string[] = [];
  const mark = { create: "+ 새로", update: "~ 바뀜", same: "= 같음" } as const;
  for (const e of plan.episodes) {
    if (e.deletedKept) {
      out.push(`! 지운 편  ${e.no}편 ${e.title}: 지운 기록이 있어 다시 만들지 않아요. 파일에서 빼 주세요. 다시 만들려면 --admin-from-file`);
      continue;
    }
    out.push(`${mark[e.kind]}  ${e.no}편 ${e.title}`);
    for (const d of e.diffs) out.push(`      ${d.field}: ${show(d.from)} → ${show(d.to)}`);
    if (e.plannedKept)
      out.push(
        `      ! plannedAt: 관리자에서 정한 ${show(e.plannedKept.db)}를 두고 파일 값 ${show(e.plannedKept.file)}는 쓰지 않아요. 파일을 관리자 시각에 맞추거나, 파일로 덮으려면 --planned-from-file`,
      );
    for (const k of e.kept)
      out.push(`      ! ${k.field}: 관리자에서 고친 ${show(k.db)}를 두고 파일 값 ${show(k.file)}는 쓰지 않아요. 파일로 덮으려면 --admin-from-file`);
    for (const b of e.brands)
      for (const k of b.kept)
        out.push(`      ! 브랜드 ${b.name} ${k.field}: 관리자에서 고친 ${show(k.db)}를 두고 파일 값 ${show(k.file)}는 쓰지 않아요`);
    for (const n of e.removedKept) out.push(`      ! 브랜드 ${n}: 관리자에서 뺀 줄이라 다시 넣지 않아요. 파일에서 빼거나 "remove": true로 적어 주세요`);
    for (const b of e.brands) {
      if (b.kind === "same") continue;
      if (b.kind === "remove") {
        out.push(`      - 브랜드 ${b.name}(${b.participantId}) 이 편에서 빼요`);
        continue;
      }
      out.push(`      ${b.kind === "create" ? "+" : "~"} 브랜드 ${b.name}(${b.participantId}) ${b.diffs.map((d) => `${d.field} ${show(d.from)} → ${show(d.to)}`).join(", ")}`);
    }
    for (const u of e.unresolved) out.push(`      ! 브랜드 ${u.name}: ${u.reason}. 쓰지 않아요`);
    if (e.brandsNotInFile.length) out.push(`      - 파일에 없는 브랜드(지우지 않아요): ${e.brandsNotInFile.join(", ")}`);
  }
  for (const n of plan.notInFile) out.push(`? 파일에 없음  ${n.no}편 ${n.title} (지우지 않아요)`);
  return out;
}

/** 계획대로 쓴다. 이미 같은 칸은 쓰지 않는다. 쓴 편과 브랜드 줄 수를 돌려준다. */
export async function applyCardNewsSync(repo: Repository, plan: CardNewsSyncPlan): Promise<{ episodes: number; brands: number }> {
  let episodes = 0;
  let brands = 0;
  for (const e of plan.episodes) {
    let id = e.episodeId;
    if (e.kind !== "same") {
      const saved = await repo.upsertCardNewsEpisode(plan.exhibitionId, e.no, e.kind === "create" ? { title: e.title, ...e.patch } : e.patch);
      id = saved.id;
      episodes++;
    }
    if (!id) throw new Error(`${e.no}편 id를 몰라 브랜드를 못 써요`);
    for (const b of e.brands) {
      if (b.kind === "same") continue;
      if (b.kind === "remove") {
        await repo.deleteCardNewsEpisodeBrand(id, b.participantId);
        brands++;
        continue;
      }
      const saved = await repo.upsertCardNewsEpisodeBrand(id, b.participantId, b.patch);
      if (!saved) throw new Error(`${e.no}편이 사라져 브랜드 ${b.name}를 못 썼어요`);
      brands++;
    }
  }
  return { episodes, brands };
}
