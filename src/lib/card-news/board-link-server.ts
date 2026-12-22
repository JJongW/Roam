import "server-only";
// 카드뉴스 편과 브랜드 연락 보드를 같이 고치는 쓰기(2026-12-22). 판단은 board-link.ts와 contact-actions.ts(순수).
// - 칩에서 확답 → 보드 card-confirm(게시 전 공유, 사진 범위, 글, 계정 표기). applyBoardAction
// - 보드에서 확답 → 그 출전이 나오는 올리지 않은 편의 칩을 확답으로. confirmChipsFor
// - 게시 알림 보냄 기록 → 보드 체크 "게시 알림 보냄". markBoardNotified
// 보드에 못 쓰면(부스 없는 옛 길 등) 던지지 않고 이유를 돌려준다. 편 쪽 저장은 이미 끝난 뒤라 화면이 이유를 보여 준다.
import type { Repository } from "@/lib/repositories/types";
import type { ContactAction } from "@/lib/schemas";
import { planContactAction, type ActionPlan } from "@/lib/brands/contact-actions";
import { getOutreachStore, subjectsFromGraph, type OutreachStore, type ContactSubject } from "@/lib/brands/outreach-store";
import { todayISO } from "@/lib/exhibition/current";
import { CARD_NEWS_BRAND_ENTITY, brandEntityId, brandFieldDiffs } from "./admin-edits";
import { isPostedEpisode } from "./approval";
import { CARD_NEWS_NOTIFY_VIA_LABEL } from "./model";
import type { CardNewsBrandPatch, CardNewsConfirmBasis, CardNewsNotifyVia } from "@/lib/types";

export type BoardWrite = { ok: true; summary: string | null } | { ok: false; reason: string };

async function subjectOf(repo: Repository, participantId: string): Promise<{ subject: ContactSubject; store: OutreachStore } | null> {
  const [graph, store] = await Promise.all([repo.loadExhibitorGraph(), getOutreachStore(repo)]);
  const subject = subjectsFromGraph(graph, [participantId])[0];
  return subject ? { subject, store } : null;
}

async function applyPlan(
  found: { subject: ContactSubject; store: OutreachStore },
  plan: ActionPlan,
  actor: string | null,
): Promise<BoardWrite> {
  if (!plan.ok) return { ok: true, summary: null }; // 이미 그렇게 돼 있다
  const r = await found.store.apply(found.subject, plan, actor);
  return r.ok ? { ok: true, summary: plan.log.summary } : { ok: false, reason: r.reason };
}

/** 보드 동작 하나를 그 출전에 건다(연락 보드 버튼과 같은 길, 기록 한 줄). */
export async function applyBoardAction(repo: Repository, participantId: string, action: ContactAction, actor: string | null): Promise<BoardWrite> {
  const found = await subjectOf(repo, participantId);
  if (!found) return { ok: false, reason: "연락 보드에서 이 출전을 찾을 수 없어요" };
  const prev = (await found.store.read([found.subject])).get(participantId)!;
  if (!prev.writable) return { ok: false, reason: "부스가 없는 브랜드라 연락 보드에 저장할 수 없어요" };
  return applyPlan(found, planContactAction(prev.view, action, { today: todayISO(), logs: prev.logs }), actor);
}

/**
 * 게시 알림 보냄을 보드에 남긴다. on이면 체크 "게시 알림 보냄"을 켜고 몇 편, 어디로를 기록에 적는다(이미 켜져 있어도 기록은 남긴다).
 * off(되돌리기)면 기록을 남기고, keepOn이 아니면 체크를 끈다(같은 박람회 다른 편 알림이 남아 있으면 keepOn).
 */
export async function markBoardNotified(
  repo: Repository,
  participantId: string,
  opts: { episodeNo: number; via: CardNewsNotifyVia | null; keepOn: boolean },
  actor: string | null,
): Promise<BoardWrite> {
  const found = await subjectOf(repo, participantId);
  if (!found) return { ok: false, reason: "연락 보드에서 이 출전을 찾을 수 없어요" };
  const prev = (await found.store.read([found.subject])).get(participantId)!;
  if (!prev.writable) return { ok: false, reason: "부스가 없는 브랜드라 연락 보드에 저장할 수 없어요" };
  const on = opts.via !== null;
  const has = !!prev.view.checklist["post-notified"];
  const plan: ActionPlan = on
    ? {
        ok: true,
        patch: has ? {} : { checklist: { "post-notified": true } },
        log: {
          direction: "outbound",
          kind: "message",
          channel: opts.via === "email" ? "email" : "instagram",
          summary: `게시 알림 보냄(${opts.episodeNo}편, ${CARD_NEWS_NOTIFY_VIA_LABEL[opts.via!]})`,
        },
      }
    : {
        ok: true,
        patch: has && !opts.keepOn ? { checklist: { "post-notified": false } } : {},
        log: { direction: "internal", kind: "other", summary: `게시 알림 보냄 기록 지움(${opts.episodeNo}편)` },
      };
  return applyPlan(found, plan, actor);
}

/**
 * 보드에서 확답한 출전의 칩을 맞춘다: 그 출전의 박람회에서 올리지 않은 편 가운데 이 출전 줄이 확답이 아닌 것을 확답으로.
 * 근거는 0111 칸이 있을 때만 남긴다. 관리자 기록(change_log source=admin)이라 파일 들이기가 덮지 않는다. 고친 편 번호를 돌려준다.
 */
export async function confirmChipsFor(
  repo: Repository,
  participantId: string,
  basis: CardNewsConfirmBasis | undefined,
  actor: string | null,
): Promise<number[]> {
  const graph = await repo.loadExhibitorGraph();
  const p = graph.participants.find((x) => x.id === participantId);
  if (!p) return [];
  const changed: number[] = [];
  for (const ep of await repo.listCardNewsEpisodes({ exhibitionId: p.exhibitionId })) {
    if (isPostedEpisode(ep)) continue;
    const row = ep.brands.find((b) => b.participantId === participantId);
    if (!row || row.confirm === "confirmed") continue;
    const patch: CardNewsBrandPatch = { confirm: "confirmed" };
    if (row.confirmBasis !== undefined && basis) patch.confirmBasis = basis;
    await repo.upsertCardNewsEpisodeBrand(ep.id, participantId, patch);
    await repo.recordChange({
      entity: CARD_NEWS_BRAND_ENTITY,
      entityId: brandEntityId(ep.id, participantId),
      scopeId: ep.exhibitionId,
      source: "admin",
      actor,
      fieldDiffs: brandFieldDiffs(row, patch),
      reason: "연락 보드에서 확답",
    });
    changed.push(ep.no);
  }
  return changed;
}
