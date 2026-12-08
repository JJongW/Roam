import { fail, getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { vocPasteSchema } from "@/lib/voc/schema";

/**
 * 인스타 DM 붙여 넣기(PRD 인터뷰 16: DM 읽기는 메타 권한 심사가 따로 필요해 사람이 붙여 넣는다).
 * 빈칸 채우기라 edit 열쇠. 출처 "인스타 DM"(instagram_dm)과 붙여 넣은 사람을 남긴다. 원문은 고치지 않는다.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, vocPasteSchema);
    if (!parsed.ok) return parsed.res;
    const by = (await getAdminActor()) ?? "관리자";
    const repo = await getRepository();
    const added = await repo.addVocItem({
      source: "instagram_dm",
      text: parsed.data.text,
      // 붙여 넣기마다 새 줄이다. 같은 DM을 두 번 붙여 넣으면 두 줄이 되고, 하나를 빼면 된다.
      sourceRef: `paste:${globalThis.crypto.randomUUID()}`,
      addedBy: by,
      author: parsed.data.author ? `@${parsed.data.author.replace(/^@/, "")}` : null,
      exhibitionSlug: parsed.data.exhibitionSlug ?? null,
    });
    if (added === "not-ready") return fail("CONFLICT", "VOC 출처 칸이 아직 없어요. 0098을 적용해 주세요.");
    return ok({ feedback: added.feedback });
  });
}
