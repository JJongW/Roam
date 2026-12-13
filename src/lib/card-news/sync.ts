// card-news.v1 파일 ↔ DB(0084) 맞추기. 계획(planCardNewsSync)은 순수하고, 쓰기(applyCardNewsSync)는 계획대로만 한다.
// 규칙
//  - 파일에 적힌 칸만 맞춘다. 적지 않은 칸(undefined)은 DB 값을 그대로 둔다.
//  - 편과 브랜드 줄을 지우지 않는다. DB에만 있는 편은 "파일에 없음"으로 알리기만 한다.
//  - participantId 없이 이름만 적힌 브랜드는 그 박람회 출전 표기 이름(flatName)으로 찾는다. 하나로 안 정해지면 쓰지 않고 알린다.
import { flatName } from "@/lib/exhibitor/identity";
import type { Repository } from "@/lib/repositories/types";
import type { CardNewsBrandPatch, CardNewsEpisode, CardNewsEpisodePatch, CardNewsStatus } from "@/lib/types";
import type { CardNewsFile, CardNewsFileBrand, CardNewsFileEpisode } from "./schema";

export interface FieldDiff {
  field: string;
  from: unknown;
  to: unknown;
}

export interface BrandPlan {
  participantId: string;
  name: string;
  kind: "create" | "update" | "same";
  diffs: FieldDiff[];
  patch: CardNewsBrandPatch;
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

const EPISODE_FIELDS = ["title", "status", "slideCount", "plannedAt", "plannedTentative", "postedAt", "permalink", "mediaId", "exportDir", "note"] as const;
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

function planBrand(fb: CardNewsFileBrand, pid: string, cur: CardNewsEpisode | undefined): BrandPlan {
  const row = cur?.brands.find((b) => b.participantId === pid);
  const want: CardNewsBrandPatch = { confirm: fb.confirm };
  if (fb.slideNo !== undefined) want.slideNo = fb.slideNo;
  if (fb.note !== undefined) want.note = fb.note;
  if (!row) {
    return {
      participantId: pid,
      name: fb.name,
      kind: "create",
      diffs: Object.entries(want).map(([field, to]) => ({ field, from: null, to })),
      patch: want,
    };
  }
  const diffs: FieldDiff[] = [];
  const patch: CardNewsBrandPatch = {};
  for (const [field, to] of Object.entries(want) as [keyof CardNewsBrandPatch, unknown][]) {
    if (!same(field, row[field], to)) {
      diffs.push({ field, from: row[field], to });
      (patch as Record<string, unknown>)[field] = to;
    }
  }
  return { participantId: pid, name: row.name || fb.name, kind: diffs.length ? "update" : "same", diffs, patch };
}

function planEpisode(fe: CardNewsFileEpisode, cur: CardNewsEpisode | undefined, participants: FairParticipant[]): EpisodePlan {
  const want: CardNewsEpisodePatch = {};
  for (const f of EPISODE_FIELDS) {
    const v = fe[f];
    if (v !== undefined) (want as Record<string, unknown>)[f] = v;
  }
  // 파일이 올릴 시각을 정했는데 임시 표시를 적지 않았으면, DB에 남은 "시각 미정"을 푼다(0100).
  if (want.plannedAt !== undefined && want.plannedTentative === undefined && cur?.plannedTentative) want.plannedTentative = false;
  const diffs: FieldDiff[] = [];
  let patch: CardNewsEpisodePatch;
  if (!cur) {
    patch = want;
    for (const [field, to] of Object.entries(want)) if (to !== null) diffs.push({ field, from: null, to });
  } else {
    patch = {};
    for (const [field, to] of Object.entries(want)) {
      const from = (cur as unknown as Record<string, unknown>)[field];
      if (!same(field, from, to)) {
        diffs.push({ field, from, to });
        (patch as Record<string, unknown>)[field] = to;
      }
    }
  }

  const fairIds = new Set(participants.map((p) => p.id));
  const brands: BrandPlan[] = [];
  const unresolved: EpisodePlan["unresolved"] = [];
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
    brands.push(planBrand(fb, pid, cur));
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
  };
}

/** 파일과 DB의 이 박람회 편, 출전 목록으로 계획을 만든다. 쓰지 않는다. */
export function planCardNewsSync(file: CardNewsFile, current: CardNewsEpisode[], participants: FairParticipant[]): CardNewsSyncPlan {
  const mine = current.filter((e) => e.exhibitionId === file.exhibitionId);
  const episodes = [...file.episodes]
    .sort((a, b) => a.no - b.no)
    .map((fe) => planEpisode(fe, mine.find((e) => e.no === fe.no), participants));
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

const STATUS_RANK: Record<Exclude<CardNewsStatus, "held">, number> = { planning: 0, making: 1, brand_review: 2, ready: 3, scheduled: 4, posted: 5 };

/**
 * 상태를 뒤로 돌리는 편. 사람 없이 쓸 때(--yes, GitHub Actions) 이게 하나라도 있으면 쓰지 않는다.
 * DB가 올림이나 보류인데 다른 값으로 바꾸거나, 앞 단계로 돌리는 것. 새로 만드는 편과 보류로 바꾸는 것은 막지 않는다.
 */
export function statusRollbacks(plan: CardNewsSyncPlan): { no: number; from: CardNewsStatus; to: CardNewsStatus }[] {
  const out: { no: number; from: CardNewsStatus; to: CardNewsStatus }[] = [];
  for (const e of plan.episodes) {
    if (e.kind !== "update") continue;
    const d = e.diffs.find((x) => x.field === "status");
    if (!d) continue;
    const from = d.from as CardNewsStatus;
    const to = d.to as CardNewsStatus;
    if (to === "held") continue;
    if (from === "held" || from === "posted" || STATUS_RANK[to] < STATUS_RANK[from]) out.push({ no: e.no, from, to });
  }
  return out;
}

/** 드라이런과 --apply가 같이 찍는 계획 줄. */
export function formatCardNewsPlan(plan: CardNewsSyncPlan): string[] {
  const out: string[] = [];
  const mark = { create: "+ 새로", update: "~ 바뀜", same: "= 같음" } as const;
  for (const e of plan.episodes) {
    out.push(`${mark[e.kind]}  ${e.no}편 ${e.title}`);
    for (const d of e.diffs) out.push(`      ${d.field}: ${show(d.from)} → ${show(d.to)}`);
    for (const b of e.brands) {
      if (b.kind === "same") continue;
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
      const saved = await repo.upsertCardNewsEpisodeBrand(id, b.participantId, b.patch);
      if (!saved) throw new Error(`${e.no}편이 사라져 브랜드 ${b.name}를 못 썼어요`);
      brands++;
    }
  }
  return { episodes, brands };
}
