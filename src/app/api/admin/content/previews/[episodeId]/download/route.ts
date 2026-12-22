import { fail, notFound, ok, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { approvalIsCurrent, publishRoute } from "@/lib/card-news/approval";
import { getCardNewsApprovalStore } from "@/lib/card-news/approval-store";
import { postedLongAgo } from "@/lib/card-news/storage-cleanup";

type Ctx = { params: Promise<{ episodeId: string }> };

/**
 * 승인된 장 내려받기(2026-12-08 PRD 인터뷰 13). 11장 넘는 편은 Aside가 웹에서 올리므로, 관리자에서 승인한 그 장과 캡션을
 * 잠깐 쓰는 내려받기 주소 목록으로 준다(zip을 만들지 않는다. 서버에서 파일을 모으지 않아 가볍고, 주소는 15분 뒤 닫힌다).
 * 지금 미리보기에 맞는 승인이 있을 때만 준다. 승인한 뒤 미리보기를 다시 만들었으면 거절한다.
 * 승인자가 아니어도 관리자면 받는다(Aside가 받는다). 아무것도 쓰지 않는다.
 * 게시 방법(0110)이 인스타 웹 예약이나 앱에서 직접인 편도 손으로 올리니 10장 이하여도 준다(2026-12-22).
 */
export async function GET(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("read");
    if (denied) return denied;
    const { episodeId } = await params;
    const ep = await (await getRepository()).getCardNewsEpisode(episodeId);
    if (!ep) return notFound("편을 찾을 수 없어요");

    const store = getCardNewsApprovalStore();
    let preview, latest;
    try {
      [[preview], [latest]] = await Promise.all([store.listPreviews([ep.id]), store.latestApprovals([ep.id])]);
    } catch {
      return fail("CONFLICT", "승인 기록을 읽지 못했어요. 마이그레이션 0086을 적용했는지 확인해 주세요");
    }
    if (!preview) return fail("CONFLICT", "미리보기 기록이 없어요");
    if (postedLongAgo(ep, new Date())) return fail("CONFLICT", "게시 뒤 정리한 장이에요. 내려받을 장이 남아 있지 않아요");
    const handUpload = ep.publishVia === "web_schedule" || ep.publishVia === "app_manual";
    if (publishRoute(preview.slideUrls.length) !== "aside" && !handUpload)
      return fail("CONFLICT", "10장까지인 편은 ig:publish로 올려요. 웹 예약이나 앱으로 올리면 게시 방법을 먼저 바꿔 주세요");
    if (!approvalIsCurrent(latest, ep, preview)) return fail("CONFLICT", "지금 미리보기로 승인한 기록이 없어요. 승인한 뒤에 내려받아 주세요");

    // 장과 같은 폴더의 caption.txt(--preview가 같이 올림).
    const folder = preview.slideUrls[0].includes("/") ? preview.slideUrls[0].slice(0, preview.slideUrls[0].lastIndexOf("/")) : null;
    const paths = [...preview.slideUrls, ...(folder && !/^https?:/.test(folder) ? [`${folder}/caption.txt`] : [])];
    let urls: string[];
    try {
      urls = await store.signSlides(paths, { download: true });
    } catch {
      return fail("CONFLICT", "내려받기 주소를 만들지 못했어요. 비공개 버킷 card-preview가 있는지 확인해 주세요");
    }
    const files = paths.map((p, i) => ({ name: p.split("/").pop() || `${i + 1}`, url: urls[i] }));
    return ok({ files });
  });
}
