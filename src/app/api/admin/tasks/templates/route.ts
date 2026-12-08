import { created, fail, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { opsTemplateSchema } from "@/lib/tokki/schema";
import { assignStepKeys } from "@/lib/tokki/templates";

/** 할 일 틀 만들기(어드민, 0081). 새 박람회 추천안의 틀 고르기에 다음 메시지부터 보인다. */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, opsTemplateSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    if ((await repo.listOpsTemplates()).some((t) => t.name === parsed.data.name)) {
      return fail("CONFLICT", "같은 이름의 틀이 있어요");
    }
    const template = await repo.createOpsTemplate({
      name: parsed.data.name,
      steps: assignStepKeys(parsed.data.steps),
      isDefault: parsed.data.isDefault ?? false,
    });
    return created({ template });
  });
}
