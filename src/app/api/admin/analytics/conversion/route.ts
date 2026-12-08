import { getRepository } from "@/lib/repositories";
import { fail, ok, requireAdmin } from "@/lib/api/http";

export async function GET(req: Request) {
  const denied = await requireAdmin("read");
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const exhibitionId = searchParams.get("exhibitionId");
  if (!exhibitionId) return fail("VALIDATION", "exhibitionId required");
  const repo = await getRepository();
  return ok({ funnel: await repo.analyticsConversion(exhibitionId) });
}
