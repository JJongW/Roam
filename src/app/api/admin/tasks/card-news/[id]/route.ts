import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { cardNewsEpisodeActionSchema, cardNewsEpisodeDeleteSchema } from "@/lib/card-news/schema";
import { getCardNewsApprovalStore } from "@/lib/card-news/approval-store";
import { getCardNewsCheckStore } from "@/lib/card-news/check-log-store";
import { deleteBlock, deleteSecondConfirm } from "@/lib/card-news/delete";
import { deleteCardNewsEpisode, loadDeleteImpact } from "@/lib/card-news/delete-server";
import { isPostedEpisode } from "@/lib/card-news/approval";
import { findOwnPost, parseMediaRef, resolveShareRef, type MediaRef } from "@/lib/instagram/media-lookup";
import { getIgGraph, getInsightsStore } from "@/lib/instagram/insights-server";
import {
  CARD_NEWS_BRAND_ENTITY,
  CARD_NEWS_EPISODE_ENTITY,
  REMOVED_FIELD,
  brandEntityId,
  brandFieldDiffs,
  episodeFieldDiffs,
} from "@/lib/card-news/admin-edits";
import type { Repository } from "@/lib/repositories/types";
import { applyBoardAction, markBoardNotified } from "@/lib/card-news/board-link-server";
import type { CardNewsBrandPatch, CardNewsEpisode, CardNewsEpisodePatch } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 카드뉴스 편 하나 고치기(어드민, 0084). Ted가 누르는 것만 받는다: 상태, 올릴 시각, 올림 표시(앱으로 직접 올린 편), 메모,
 * 브랜드 확인 상태(확답이면 연락 보드도 같이, 근거는 0111), 게시 방법(0110), 브랜드 줄 빼기와 다른 편으로 옮기기(2026-12-22),
 * 게시 알림 보냄 기록과 알림 안 함(0111, 보내는 일은 하지 않는다). 나머지(장 수, 새 브랜드, 폴더)는
 * 헤더가 data/card-news/<slug>.json과 npm run card-news로 맞춘다. GET은 지우기 전에 같이 지워질 것을, DELETE는 편 지우기.
 *
 * 고친 칸은 change_log(source=admin, 누가)에 남긴다. 파일 들이기는 이 기록을 읽어 관리자가 고친 칸을 덮지 않는다
 * (lib/card-news/admin-edits.ts, 2026-12-16). 그래서 브랜드 답장이나 상태는 PR과 배포 없이 여기서 고친 순간 원천이 된다.
 */
async function updateLogged(repo: Repository, before: CardNewsEpisode, patch: CardNewsEpisodePatch, actor: string | null) {
  const episode = await repo.updateCardNewsEpisode(before.id, patch);
  if (episode) {
    await repo.recordChange({
      entity: CARD_NEWS_EPISODE_ENTITY,
      entityId: before.id,
      scopeId: before.exhibitionId,
      source: "admin",
      actor,
      fieldDiffs: episodeFieldDiffs(before, patch),
    });
  }
  return episode;
}

/** 지우기 전에 보여 줄 것: 막는 이유, 한 번 더 확인할 이유, 같이 지워질 것의 수. 읽기만. */
export async function GET(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const { id } = await params;
    const repo = await getRepository();
    const ep = await repo.getCardNewsEpisode(id);
    if (!ep) return notFound("편을 찾을 수 없어요");
    const { impact } = await loadDeleteImpact(ep, { approvals: getCardNewsApprovalStore(), checks: getCardNewsCheckStore() });
    return ok({ no: ep.no, impact, block: deleteBlock(ep), secondConfirm: deleteSecondConfirm(ep, impact) });
  });
}

/**
 * 편 지우기(2026-12-22). 올라간 편은 거절한다. 편 번호를 한 번 더 받고, 승인했거나 올릴 시각을 정한 편은 confirmApproved까지
 * 받아야 지운다. 감사 줄은 change_log(누가, 언제, 지운 편 요약)에 남고 파일 들이기는 그 번호를 다시 만들지 않는다.
 */
export async function DELETE(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("destructive");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, cardNewsEpisodeDeleteSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const ep = await repo.getCardNewsEpisode(id);
    if (!ep) return notFound("편을 찾을 수 없어요");
    const block = deleteBlock(ep);
    if (block) return fail("CONFLICT", block);
    if (parsed.data.confirmNo !== ep.no) return fail("VALIDATION", `편 번호가 달라요. ${ep.no}편을 지우려면 ${ep.no}를 보내 주세요`);
    const stores = { approvals: getCardNewsApprovalStore(), checks: getCardNewsCheckStore() };
    const { impact } = await loadDeleteImpact(ep, stores);
    const second = deleteSecondConfirm(ep, impact);
    if (second && !parsed.data.confirmApproved) return fail("CONFLICT", second);
    const r = await deleteCardNewsEpisode(repo, ep, stores, { actor: await getAdminActor(), source: "admin" });
    if (!r.ok) return fail("CONFLICT", r.reason);
    return ok({ deleted: true, impact: r.impact, filesRemoved: r.filesRemoved, fileWarning: r.fileWarning });
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, cardNewsEpisodeActionSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const actor = await getAdminActor();
    const a = parsed.data;
    if (a.action === "brand") {
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      // 이 편에 없는 브랜드는 여기서 더하지 않는다(브랜드 목록은 파일이 원천).
      const row = ep.brands.find((b) => b.participantId === a.participantId);
      if (!row) return notFound("이 편에 없는 브랜드예요");
      // 확답 근거와 "Ted 확인 필요"는 0111 칸이다. 적용 전이면 근거는 버리고 "Ted 확인 필요"는 받지 않는다(DB 검사에 걸린다).
      const basisReady = row.confirmBasis !== undefined;
      if (a.confirm === "needs_ted" && !basisReady) return fail("CONFLICT", "마이그레이션 0111을 적용한 뒤에 Ted 확인 필요를 고를 수 있어요");
      const patch: CardNewsBrandPatch = { confirm: a.confirm };
      // 근거는 확답일 때만 남긴다. 다른 값으로 바꾸면 지운다(지난 확답의 근거가 남아 헷갈리지 않게).
      if (basisReady) patch.confirmBasis = a.confirm === "confirmed" ? (a.basis ?? row.confirmBasis ?? null) : null;
      await repo.upsertCardNewsEpisodeBrand(id, a.participantId, patch);
      await repo.recordChange({
        entity: CARD_NEWS_BRAND_ENTITY,
        entityId: brandEntityId(id, a.participantId),
        scopeId: ep.exhibitionId,
        source: "admin",
        actor,
        fieldDiffs: brandFieldDiffs(row, patch),
      });
      // 확답이면 연락 보드도 같이 켠다(게시 전 공유, 고른 사진 범위, 글, 계정 표기). 칩만 바뀌고 허락 문이 막히던 일(12/20 18편)을 막는다.
      // 보드에 못 쓰면 칩은 그대로 두고 이유를 돌려준다(화면이 알린다).
      const board =
        a.confirm === "confirmed"
          ? await applyBoardAction(repo, a.participantId, { type: "card-confirm", photo: a.photo ?? "keep", ...(a.basis ? { basis: a.basis } : {}) }, actor)
          : null;
      return ok({ episode: await repo.getCardNewsEpisode(id), board });
    }
    if (a.action === "notify") {
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      if (!isPostedEpisode(ep)) return fail("CONFLICT", "게시 알림은 올린 편에만 남겨요");
      const row = ep.brands.find((b) => b.participantId === a.participantId);
      if (!row) return notFound("이 편에 없는 브랜드예요");
      // 편 줄 기록은 0111 칸이다. 적용 전이면 보드 체크로만 남는다(화면도 보드 체크로 읽는다).
      if (row.notifiedAt !== undefined) {
        const patch: CardNewsBrandPatch = a.via ? { notifiedAt: new Date().toISOString(), notifiedVia: a.via } : { notifiedAt: null, notifiedVia: null };
        await repo.upsertCardNewsEpisodeBrand(id, a.participantId, patch);
        await repo.recordChange({
          entity: CARD_NEWS_BRAND_ENTITY,
          entityId: brandEntityId(id, a.participantId),
          scopeId: ep.exhibitionId,
          source: "admin",
          actor,
          fieldDiffs: brandFieldDiffs(row, patch),
        });
      }
      // 되돌릴 때 같은 박람회 다른 올린 편에 이 브랜드 알림 기록이 남아 있으면 보드 체크는 켜 둔다.
      const keepOn =
        !a.via &&
        (await repo.listCardNewsEpisodes({ exhibitionId: ep.exhibitionId })).some(
          (e) => e.id !== id && e.brands.some((b) => b.participantId === a.participantId && b.notifiedAt),
        );
      const board = await markBoardNotified(repo, a.participantId, { episodeNo: ep.no, via: a.via, keepOn }, actor);
      return ok({ episode: await repo.getCardNewsEpisode(id), board });
    }
    if (a.action === "notifySkip") {
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      if (ep.postNotifySkip === undefined) return fail("CONFLICT", "마이그레이션 0111을 적용한 뒤에 알림 안 함을 표시할 수 있어요");
      const episode = await updateLogged(repo, ep, { postNotifySkip: a.skip }, actor);
      if (!episode) return notFound("편을 찾을 수 없어요");
      return ok({ episode });
    }
    if (a.action === "brandRemove" || a.action === "brandMove") {
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      const row = ep.brands.find((b) => b.participantId === a.participantId);
      if (!row) return notFound("이 편에 없는 브랜드예요");
      // 올린 편의 브랜드 줄은 그 게시물에 실제로 나온 브랜드라 그대로 둔다(게시 알림과 성과가 이 줄을 본다).
      if (isPostedEpisode(ep)) return fail("CONFLICT", "올린 편의 브랜드 줄은 빼거나 옮길 수 없어요");
      const before = { slideNo: row.slideNo, confirm: row.confirm, note: row.note };
      let movedTo: number | null = null;
      if (a.action === "brandMove") {
        const target = (await repo.listCardNewsEpisodes({ exhibitionId: ep.exhibitionId })).find((e) => e.no === a.toNo);
        if (!target) return notFound(`${a.toNo}편을 찾을 수 없어요`);
        if (target.id === ep.id) return fail("VALIDATION", "같은 편으로는 옮길 수 없어요");
        if (isPostedEpisode(target)) return fail("CONFLICT", `${target.no}편은 올린 편이라 옮길 수 없어요`);
        if (target.brands.some((b) => b.participantId === a.participantId)) return fail("CONFLICT", `${target.no}편에 이미 있는 브랜드예요`);
        // 장 번호, 확답, 메모를 같이 옮긴다. 옮긴 칸은 관리자 기록이라 파일 들이기가 덮지 않는다.
        const saved = await repo.upsertCardNewsEpisodeBrand(target.id, a.participantId, before);
        if (!saved) return notFound(`${target.no}편을 찾을 수 없어요`);
        await repo.recordChange({
          entity: CARD_NEWS_BRAND_ENTITY,
          entityId: brandEntityId(target.id, a.participantId),
          scopeId: ep.exhibitionId,
          source: "admin",
          actor,
          fieldDiffs: Object.fromEntries(Object.entries(before).map(([k, v]) => [k, { before: null, after: v }])),
          reason: `${ep.no}편에서 옮김`,
        });
        movedTo = target.no;
      }
      await repo.deleteCardNewsEpisodeBrand(ep.id, a.participantId);
      // 뺀 줄은 파일 들이기가 다시 넣지 않는다(admin-edits.ts REMOVED_FIELD).
      await repo.recordChange({
        entity: CARD_NEWS_BRAND_ENTITY,
        entityId: brandEntityId(ep.id, a.participantId),
        scopeId: ep.exhibitionId,
        source: "admin",
        actor,
        fieldDiffs: { [REMOVED_FIELD]: { before, after: null } },
        reason: movedTo ? `${movedTo}편으로 옮김` : "이 편에서 뺌",
      });
      return ok({ episode: await repo.getCardNewsEpisode(id), movedTo });
    }
    if (a.action === "media" || a.action === "mediaRef") {
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      if (a.action === "media" && a.mediaId === null) {
        // 잘못 이은 게시물을 푼다. 주소도 그 게시물 것이라 같이 비운다. 올림 상태와 시각은 그대로 둔다.
        return ok({ episode: await updateLogged(repo, ep, { mediaId: null, permalink: null }, actor) });
      }
      let ref: MediaRef | null;
      if (a.action === "media") ref = { kind: "id", mediaId: a.mediaId! };
      else {
        const parsed = parseMediaRef(a.ref);
        if (!parsed) return fail("VALIDATION", "인스타 게시물 주소(https://www.instagram.com/p/…)나 공유 링크, 숫자로 된 media id를 넣어 주세요");
        if (parsed.kind === "share") {
          // 인스타 앱 "링크 복사"의 공유 링크는 리디렉트로만 게시물 주소를 알려 준다. instagram.com 안에서만 따라간다.
          const resolved = await resolveShareRef(parsed);
          if (!resolved.ok) return fail("UNPROCESSABLE", resolved.reason);
          ref = resolved.ref;
        } else ref = parsed;
      }
      // 우리 계정 게시물만 잇는다. 수집 표에 있으면 그대로, 없으면 Graph에서 찾아 기본 줄을 남긴다(수집 전 게시물). 아무 숫자나 받지 않는다.
      const found = await findOwnPost({ ref, store: getInsightsStore(), graph: getIgGraph });
      if (!found.ok) return fail(found.code, found.reason);
      const post = found.post;
      const other = (await repo.listCardNewsEpisodes()).find((e) => e.mediaId === post.mediaId && e.id !== id);
      if (other) return fail("CONFLICT", `이 게시물은 이미 다른 편(${other.no}편 ${other.title})과 이어져 있어요`);
      // 게시물이 있으니 올린 것은 사실이다. 아직 올림이 아니면 게시물의 올린 시각으로 올림 표시도 한다.
      const episode = await updateLogged(
        repo,
        ep,
        {
          mediaId: post.mediaId,
          permalink: post.permalink ?? ep.permalink,
          ...(ep.status !== "posted" ? { status: "posted" as const, postedAt: ep.postedAt ?? post.postedAt } : {}),
        },
        actor,
      );
      if (!episode) return notFound("편을 찾을 수 없어요");
      return ok({ episode });
    }
    const ep = await repo.getCardNewsEpisode(id);
    if (!ep) return notFound("편을 찾을 수 없어요");
    let untentative = {};
    let unpost = {};
    if (a.action === "status" && a.status !== "posted" && isPostedEpisode(ep)) {
      // 올림을 되돌린다(잘못 누른 올림 표시). 이은 게시물이 있으면 올린 것이 사실이라 잇기부터 풀게 한다.
      if (ep.mediaId) return fail("CONFLICT", "인스타 게시물과 이어진 편이에요. 게시물 잇기를 먼저 풀어 주세요");
      unpost = { postedAt: null, permalink: null };
    }
    if (a.action === "plan") {
      // 올린 편의 올릴 시각을 바꾸면 상태가 올릴 시각 정함으로 되돌아간다. 올린 편은 막는다.
      if (isPostedEpisode(ep)) return fail("CONFLICT", "이미 올린 편이라 올릴 시각을 바꿀 수 없어요");
      // 시각을 고르거나 지우면 "시각 미정"(0100)도 푼다. 0100 적용 전이면 이 칸이 true일 수 없어 보내지 않는다.
      // 승인은 승인한 올릴 시각을 품고 있어(0086 planned_at) 시각이 바뀌면 approvalIsCurrent가 저절로 풀린다. 여기서 승인 줄을 지우지 않는다.
      if (ep.plannedTentative) untentative = { plannedTentative: false };
    }
    const patch =
      a.action === "publishVia"
        ? { publishVia: a.publishVia }
        : a.action === "status"
        ? { status: a.status, ...unpost }
        : a.action === "plan"
          ? // 시각을 정하면 올릴 시각 정함으로. 지우면 상태는 그대로 둔다.
            a.plannedAt
            ? { plannedAt: a.plannedAt, status: "scheduled" as const, ...untentative }
            : { plannedAt: null, ...untentative }
          : a.action === "posted"
            ? { status: "posted" as const, postedAt: a.postedAt, ...(a.permalink !== undefined ? { permalink: a.permalink } : {}) }
            : { note: a.note };
    const episode = await updateLogged(repo, ep, patch, actor);
    if (!episode) return notFound("편을 찾을 수 없어요");
    return ok({ episode });
  });
}
