import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { cardNewsEpisodeActionSchema } from "@/lib/card-news/schema";
import { isPostedEpisode } from "@/lib/card-news/approval";
import { resolveParticipantByName } from "@/lib/card-news/sync";
import { findOwnPost, parseMediaRef, resolveShareRef, type MediaRef } from "@/lib/instagram/media-lookup";
import { getIgGraph, getInsightsStore } from "@/lib/instagram/insights-server";
import {
  CARD_NEWS_BRAND_ENTITY,
  CARD_NEWS_EPISODE_ENTITY,
  brandEntityId,
  brandFieldDiffs,
  episodeFieldDiffs,
} from "@/lib/card-news/admin-edits";
import type { Repository } from "@/lib/repositories/types";
import type { CardNewsEpisode, CardNewsEpisodePatch } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 카드뉴스 편 하나 고치기(어드민, 0084). Ted가 누르는 것만 받는다: 상태, 올릴 시각, 올림 표시(앱으로 직접 올린 편), 메모,
 * 브랜드 확인 상태, 편에 브랜드 넣기와 빼기(2026-12-16). 나머지(장 수, 폴더)는 헤더가 data/card-news/<slug>.json과 npm run card-news로 맞춘다.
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
      // 확답 고르기는 편에 있는 브랜드만. 넣기는 addBrand로 한다.
      const row = ep.brands.find((b) => b.participantId === a.participantId);
      if (!row) return notFound("이 편에 없는 브랜드예요");
      const patch = { confirm: a.confirm };
      await repo.upsertCardNewsEpisodeBrand(id, a.participantId, patch);
      await repo.recordChange({
        entity: CARD_NEWS_BRAND_ENTITY,
        entityId: brandEntityId(id, a.participantId),
        scopeId: ep.exhibitionId,
        source: "admin",
        actor,
        fieldDiffs: brandFieldDiffs(row, patch),
      });
      return ok({ episode: await repo.getCardNewsEpisode(id) });
    }
    if (a.action === "addBrand" || a.action === "removeBrand") {
      // 편 구성(어느 브랜드가 이 편에 나오나)도 운영 중에 바뀐다. 파일과 머지를 거치지 않고 여기서 고치고 change_log에 남긴다.
      // 파일 들이기는 이 기록을 읽어 관리자가 뺀 줄을 다시 만들지 않는다(sync.ts). 올린 편의 구성은 사실이라 막는다.
      const ep = await repo.getCardNewsEpisode(id);
      if (!ep) return notFound("편을 찾을 수 없어요");
      if (isPostedEpisode(ep)) return fail("CONFLICT", "이미 올린 편이라 브랜드를 바꿀 수 없어요");
      const log = (participantId: string, fieldDiffs: Record<string, { before: unknown; after: unknown }>) =>
        repo.recordChange({
          entity: CARD_NEWS_BRAND_ENTITY,
          entityId: brandEntityId(id, participantId),
          scopeId: ep.exhibitionId,
          source: "admin",
          actor,
          fieldDiffs,
        });
      if (a.action === "removeBrand") {
        const row = ep.brands.find((b) => b.participantId === a.participantId);
        if (!row) return notFound("이 편에 없는 브랜드예요");
        await repo.deleteCardNewsEpisodeBrand(id, a.participantId);
        await log(a.participantId, { removed: { before: false, after: true }, confirm: { before: row.confirm, after: null } });
        return ok({ episode: await repo.getCardNewsEpisode(id) });
      }
      // 이 박람회 출전만 넣는다. 이름이면 표기 이름이나 별칭이 하나로 맞을 때만(파일 들이기와 같은 규칙).
      const fair = (await repo.loadExhibitorGraph()).participants.filter((p) => p.exhibitionId === ep.exhibitionId);
      let pid = a.participantId;
      if (pid) {
        if (!fair.some((p) => p.id === pid)) return fail("VALIDATION", "이 박람회 출전이 아니에요");
      } else {
        const r = resolveParticipantByName(a.name!, fair);
        if (!r.ok) return fail("VALIDATION", `${a.name}: ${r.reason}`);
        pid = r.id;
      }
      if (ep.brands.some((b) => b.participantId === pid)) return fail("CONFLICT", "이미 이 편에 있는 브랜드예요");
      await repo.upsertCardNewsEpisodeBrand(id, pid, { confirm: a.confirm });
      await log(pid, { added: { before: false, after: true }, confirm: { before: null, after: a.confirm } });
      return ok({ episode: await repo.getCardNewsEpisode(id) });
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
      a.action === "status"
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
