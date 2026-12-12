import { z } from "zod";
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { isMissingTableError } from "@/lib/repositories/errors";
import { SHORT_SUMMARY_MAX_CHARS, shortSummaryIssues } from "@/lib/booth/short-summary";

type Ctx = { params: Promise<{ boothId: string }> };

/**
 * 부스 짧은 요약 고치기와 숨기기(2026-12-11 Ted 16번 Q5, 관리자 /admin/enrichment?view=summary).
 *  - { text }: 사람이 고친 요약. 브랜드 규칙과 길이 검사(shortSummaryIssues)를 통과해야 저장한다. origin=edited가 되어 스크립트가 덮지 않는다.
 *  - { hidden }: 숨기기와 다시 보이기. 숨기면 앱은 요약 대신 태그 한 줄을 본다. 글은 그대로 둔다.
 * 원문에 없는 사실인지는 사람이 책임진다(모델이 쓴 글에만 그 검사를 건다).
 * 바뀐 칸은 change_log(entity booth_short_summary)에 남는다.
 */
const bodySchema = z.union([
  z.object({ text: z.string().max(SHORT_SUMMARY_MAX_CHARS * 4) }).strict(),
  z.object({ hidden: z.boolean() }).strict(),
]);

export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await requireAdmin("edit");
  if (denied) return denied;
  const { boothId } = await params;
  const parsed = await parseBody(req, bodySchema);
  if (!parsed.ok) return parsed.res;

  const repo = await getRepository();
  const detail = await repo.getBoothDetail(boothId);
  if (!detail) return notFound("부스를 찾을 수 없어요");
  if (detail.booth.kind === "facility") return fail("VALIDATION", "시설 부스엔 짧은 요약을 두지 않아요");

  const actor = await getAdminActor();
  try {
    if ("text" in parsed.data) {
      const text = parsed.data.text.replace(/\s+/g, " ").trim();
      const issues = shortSummaryIssues(text);
      if (issues.length > 0) return fail("UNPROCESSABLE", issues.join(" / "), { text: issues });
      const saved = await repo.saveBoothShortSummary(boothId, { text, origin: "edited", issues: [] }, { source: "admin", actor });
      return ok({ summary: saved });
    }
    const saved = await repo.saveBoothShortSummary(boothId, { hidden: parsed.data.hidden }, { source: "admin", actor });
    return ok({ summary: saved });
  } catch (e) {
    if (isMissingTableError(e)) return fail("CONFLICT", "짧은 요약 표(0104)가 아직 없어요. 마이그레이션을 먼저 적용해 주세요");
    throw e;
  }
}
