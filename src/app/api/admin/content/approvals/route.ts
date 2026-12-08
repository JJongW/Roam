import { createHash } from "node:crypto";
import { isApproverAdmin } from "@/lib/admin/approver";
import { adminEmailAllowlist } from "@/lib/env";
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { cardNewsApprovalSchema } from "@/lib/card-news/schema";
import { approvalIsCurrent, approveBlock } from "@/lib/card-news/approval";
import { getCardNewsApprovalStore } from "@/lib/card-news/approval-store";

/**
 * 카드뉴스 게시 승인(0086, 2026-12-07 PRD 인터뷰 10). 누가, 언제, 어느 시각으로 승인했는지 한 줄을 남긴다.
 * 게시하지 않는다. 실제 게시는 지금처럼 npm run ig:publish가 한다.
 * 화면이 버튼을 켠 조건(카드 장을 다 봄, 캡션을 끝까지 읽음)을 여기서 다시 본다. 그사이 올릴 시각이나 미리보기가
 * 바뀌었으면 거절한다(본 것과 승인한 것이 달라지지 않게). 이미 같은 것을 승인했으면 새 줄을 남기지 않는다.
 * 동시에 두 번 보내 둘 다 위 확인을 지나도 표의 unique(0086)가 한 줄만 남기고, 늦은 쪽은 그 줄을 "already"로 받는다.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("approve");
    if (denied) return denied;
    const parsed = await parseBody(req, cardNewsApprovalSchema);
    if (!parsed.ok) return parsed.res;
    const input = parsed.data;
    const actor = await getAdminActor();
    if (!actor) return fail("FORBIDDEN", "누가 승인하는지 알 수 없어요. 관리자 계정으로 다시 들어와 주세요");
    // 승인자는 자동화 화면 승인(#280)과 같은 기준 하나다: 관리자 메일이 슬랙 승인자(SLACK_APPROVER_USER_IDS)와 이어져 있어야 한다.
    if (!isApproverAdmin(actor, adminEmailAllowlist, process.env)) return fail("FORBIDDEN", "이 관리자 계정은 슬랙 승인자와 이어져 있지 않아요(ADMIN_SLACK_USER_IDS)");

    const repo = await getRepository();
    const ep = await repo.getCardNewsEpisode(input.episodeId);
    if (!ep) return notFound("편을 찾을 수 없어요");
    const store = getCardNewsApprovalStore();
    const [preview] = await store.listPreviews([ep.id]);

    const block = approveBlock(ep, preview, { slides: input.seenSlides, caption: input.captionRead });
    if (block) return fail("CONFLICT", block);
    if (Date.parse(input.plannedAt) !== Date.parse(ep.plannedAt!) || Date.parse(input.previewPreparedAt) !== Date.parse(preview!.preparedAt)) {
      return fail("CONFLICT", "그사이 올릴 시각이나 미리보기가 바뀌었어요. 화면을 새로 열어 다시 봐 주세요");
    }

    const [latest] = await store.latestApprovals([ep.id]);
    if (approvalIsCurrent(latest, ep, preview)) return ok({ state: "already" as const, approval: latest });

    const { approval, created } = await store.addApproval({
      episodeId: ep.id,
      approvedBy: actor,
      plannedAt: ep.plannedAt!,
      slideCount: preview!.slideUrls.length,
      captionSha256: createHash("sha256").update(preview!.caption).digest("hex"),
      previewPreparedAt: preview!.preparedAt,
    });
    return ok({ state: created ? ("done" as const) : ("already" as const), approval });
  });
}
