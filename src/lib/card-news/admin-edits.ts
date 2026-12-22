// 관리자(/admin/content)에서 고친 카드뉴스 칸의 기록과 읽기. 순수, I/O 없음.
//
// 편 상태, 올릴 시각, 올린 시각과 주소, 브랜드 확답은 운영 중에 바뀌는 사실이다. 관리자에서 고치면 바로 DB에 들어가고,
// 같은 순간 change_log(0049)에 source=admin 한 줄을 남긴다. 파일 들이기(npm run card-news, card-news:runs)는 이 줄을 읽어
// 관리자가 한 번이라도 고친 칸은 파일 값으로 덮지 않는다(알리기만). 표에 칸을 더하지 않아 마이그레이션 없이 된다.
// docs/decisions/2026-12-16_카드뉴스-확답과-상태-관리자에서.md
import type { ChangeRecord, CardNewsBrandPatch, CardNewsEpisode, CardNewsEpisodeBrand, CardNewsEpisodePatch } from "@/lib/types";
import type { FieldDiffs } from "@/lib/audit/diff";

export const CARD_NEWS_EPISODE_ENTITY = "card_news_episode" as const;
export const CARD_NEWS_BRAND_ENTITY = "card_news_episode_brand" as const;

/** 브랜드 줄의 change_log entity_id. 한 편 안에서 출전 하나. */
export const brandEntityId = (episodeId: string, participantId: string) => `${episodeId}:${participantId}`;

/** 관리자에서 고친 칸. 편 id → 칸 이름, 브랜드 entity_id → 칸 이름. 칸 이름은 patch 키(camelCase)다. */
export interface CardNewsAdminEdits {
  episodes: Map<string, Set<string>>;
  brands: Map<string, Set<string>>;
  /**
   * 지운 편 번호(2026-12-22). 관리자나 npm run card-news --delete로 지운 편이다(source는 가리지 않는다).
   * 파일 들이기는 이 번호의 편이 DB에 없으면 다시 만들지 않는다. 다시 만들려면 --admin-from-file.
   */
  deletedNos: Set<number>;
}

/** 편 지우기 감사 줄의 칸 이름(change_log field_diffs). before에 지운 편의 요약이 들어간다. */
export const DELETED_FIELD = "deleted" as const;
/** 브랜드 줄 빼기 감사 줄의 칸 이름. 관리자에서 뺀 줄은 파일 들이기가 다시 넣지 않는다. */
export const REMOVED_FIELD = "removed" as const;

/**
 * 올라간 편 자동 잇기(lib/card-news/autolink-server.ts)가 남기는 change_log source. 인스타에서 확인한 사실(올림, 주소, media id,
 * 올린 시각으로 채운 올릴 시각)이라 관리자 기록처럼 파일 들이기가 덮지 않는다.
 */
export const AUTOLINK_SOURCE = "card-news-autolink" as const;
const PROTECTED_SOURCES = new Set<string>(["admin", AUTOLINK_SOURCE]);

export const emptyAdminEdits = (): CardNewsAdminEdits => ({ episodes: new Map(), brands: new Map(), deletedNos: new Set() });

/** change_log 줄들 → 관리자에서 고친 칸. 지운 편 번호는 출처를 가리지 않고, 나머지는 source=admin과 자동 잇기만 센다. */
export function adminEditsFrom(changes: Pick<ChangeRecord, "entity" | "entityId" | "source" | "fieldDiffs">[]): CardNewsAdminEdits {
  const out = emptyAdminEdits();
  for (const c of changes) {
    if (c.entity === CARD_NEWS_EPISODE_ENTITY && c.fieldDiffs?.[DELETED_FIELD]) {
      const no = (c.fieldDiffs[DELETED_FIELD].before as { no?: unknown } | null)?.no;
      if (typeof no === "number") out.deletedNos.add(no);
      continue;
    }
    if (!PROTECTED_SOURCES.has(c.source)) continue;
    const map = c.entity === CARD_NEWS_EPISODE_ENTITY ? out.episodes : c.entity === CARD_NEWS_BRAND_ENTITY ? out.brands : null;
    if (!map) continue;
    const set = map.get(c.entityId) ?? new Set<string>();
    for (const f of Object.keys(c.fieldDiffs ?? {})) set.add(f);
    map.set(c.entityId, set);
  }
  return out;
}

const TIME_FIELDS = new Set(["plannedAt", "postedAt"]);
function same(field: string, a: unknown, b: unknown): boolean {
  if (TIME_FIELDS.has(field) && typeof a === "string" && typeof b === "string") return Date.parse(a) === Date.parse(b);
  return (a ?? null) === (b ?? null);
}

/** 보낸 칸 중 실제로 바뀐 칸만 before/after로. 바뀐 게 없으면 빈 객체(recordChange가 안 남긴다). */
export function episodeFieldDiffs(before: CardNewsEpisode, patch: CardNewsEpisodePatch): FieldDiffs {
  const out: FieldDiffs = {};
  for (const [k, after] of Object.entries(patch)) {
    if (after === undefined) continue;
    const prev = (before as unknown as Record<string, unknown>)[k] ?? null;
    if (!same(k, prev, after)) out[k] = { before: prev, after };
  }
  return out;
}

export function brandFieldDiffs(before: CardNewsEpisodeBrand, patch: CardNewsBrandPatch): FieldDiffs {
  const out: FieldDiffs = {};
  for (const [k, after] of Object.entries(patch)) {
    if (after === undefined) continue;
    const prev = (before as unknown as Record<string, unknown>)[k] ?? null;
    if (prev !== after) out[k] = { before: prev, after };
  }
  return out;
}

/**
 * 한 박람회의 관리자 기록을 읽는다(스크립트용). change_log의 scope_id는 박람회 id다.
 * PostgREST가 한 번에 1천 줄까지 주므로 한 박람회 편 기록은 그 안에 든다고 본다(편 10여 개, 칸 몇 개).
 * 0049가 없거나 읽기에 실패하면 던진다 — "관리자가 고친 칸 없음"으로 위장하면 파일이 관리자 값을 덮는다.
 */
export async function loadCardNewsAdminEdits(
  repo: { listChanges(opts: { entity?: string; scopeId?: string; limit?: number }): Promise<ChangeRecord[]> },
  exhibitionId: string,
): Promise<CardNewsAdminEdits> {
  const [eps, brands] = await Promise.all([
    repo.listChanges({ entity: CARD_NEWS_EPISODE_ENTITY, scopeId: exhibitionId, limit: 1000 }),
    repo.listChanges({ entity: CARD_NEWS_BRAND_ENTITY, scopeId: exhibitionId, limit: 1000 }),
  ]);
  return adminEditsFrom([...eps, ...brands]);
}
