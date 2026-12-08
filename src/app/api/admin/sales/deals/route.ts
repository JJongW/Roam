import { z } from "zod";
import { created, getAdminActor, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { createDeal } from "@/lib/admin/sales-service";
import { writeFail } from "@/lib/admin/write-fail";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z
  .object({
    kind: z.enum(["brand", "organizer"]),
    exhibitorId: z.string().min(1).max(200).nullable(),
    counterpart: z.string().trim().min(1).max(200),
    product: z.enum(["brand-article", "sns-extension", "fair-package", "organizer-guide"]),
    tier: z.enum(["pilot", "paid"]),
    exhibitionId: z.string().min(1).max(200).nullable(),
    nextDueOn: day.nullable(),
    note: z.string().trim().max(2000).nullable(),
  })
  .strict()
  .refine((x) => x.kind === "organizer" || !!x.exhibitorId, { message: "브랜드 건은 브랜드 파트너 목록에서 골라 주세요", path: ["exhibitorId"] });

/** 영업 건 넣기(2026-12-08 PRD 인터뷰 13, 영업 시안 A). 수익 화면의 "+ 영업 건"과 브랜드 파트너 상세의 버튼이 같은 폼으로 부른다. */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const b = parsed.data;
    const r = await createDeal(
      await getRepository(),
      { ...b, exhibitorId: b.kind === "brand" ? b.exhibitorId : null, note: b.note || null },
      await getAdminActor(),
    );
    return r.ok ? created({ deal: r.value }) : writeFail(r.status, r.reason);
  });
}
