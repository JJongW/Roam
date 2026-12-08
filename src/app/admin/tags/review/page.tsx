import { getRepository } from "@/lib/repositories";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { TagReviewB, TagReviewStats } from "@/components/admin/tags/tag-review-b";
import type { TagReviewQueue } from "@/lib/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

/**
 * 태그 검토(0083). 자동 태깅이 단 태그를 Ted와 동업자가 맞음, 아님, 바꾸기로 확인한다.
 * 화면은 B안 "한 곳씩 넘기기"(2026-12-02 Ted). 확신 낮은 태그와 후보가 있는 곳이 먼저다.
 */
export default async function AdminTagReviewPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { exhibitions, exhibition } = await getAdminFairScope();
  let queue: TagReviewQueue | null = null;
  let failure: string | null = null;
  if (exhibition) {
    try {
      queue = await (await getRepository()).listTagReviewQueue(exhibition.id);
    } catch (e) {
      // 0083을 적용하기 전이면 표가 없다. 빈 큐로 위장하지 않고 그대로 알린다.
      failure = e instanceof Error ? e.message : String(e);
    }
  }
  return (
    <div className="space-y-6">
      <AdminFairHeader
        title="태그 검토"
        exhibitions={exhibitions}
        exhibition={exhibition}
        description="자동 태깅이 단 태그를 확인해요. 누를 때마다 바로 저장되고, 아님으로 고른 태그도 지우지 않고 남겨요."
      >
        {queue && <TagReviewStats initial={queue} />}
      </AdminFairHeader>
      {failure && (
        <p className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          태그 검토 큐를 읽지 못했어요. 0083 마이그레이션을 적용했는지 확인해 주세요. ({failure})
        </p>
      )}
      {exhibition && queue && <TagReviewB key={exhibition.id} exhibitionId={exhibition.id} initialQueue={queue} />}
    </div>
  );
}
