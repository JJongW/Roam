import { z } from "zod";
import { created, getAdminActor, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { addPayment } from "@/lib/admin/sales-service";
import { writeFail } from "@/lib/admin/write-fail";

type Ctx = { params: Promise<{ id: string }> };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z
  .object({
    kind: z.enum(["advance", "balance", "other"]),
    amountKrw: z.number().int().min(0).max(1_000_000_000),
    receivedOn: day,
    withholdingReceiptOn: day.nullable(),
    note: z.string().trim().max(500).nullable(),
  })
  .strict();

/** 받은 돈 한 줄 넣기(선금, 잔금, 기타). 넣기는 변경 이력 줄에서 되돌린다(그 줄을 지운다). */
export async function POST(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const { id } = await params;
    const b = parsed.data;
    const r = await addPayment(await getRepository(), { dealId: id, ...b, note: b.note || null }, await getAdminActor());
    return r.ok ? created({ payment: r.value }) : writeFail(r.status, r.reason);
  });
}
