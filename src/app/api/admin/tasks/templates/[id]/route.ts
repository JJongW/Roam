import { fail, noContent, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { opsTemplateSchema } from "@/lib/tokki/schema";
import { assignStepKeys } from "@/lib/tokki/templates";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 틀 고치기(이름, 단계, 기본 틀). 통째로 받는다 — 단계 목록은 순서와 넣고 뺀 것이 한 덩어리다.
 * 이미 만든 제안과 할 일은 바뀌지 않는다. 고친 틀은 다음에 그 틀을 고를 때부터 쓰인다.
 */
export async function PUT(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const { id } = await params;
    const parsed = await parseBody(req, opsTemplateSchema);
    if (!parsed.ok) return parsed.res;
    const repo = await getRepository();
    const all = await repo.listOpsTemplates();
    const cur = all.find((t) => t.id === id);
    if (!cur) return notFound("틀을 찾을 수 없어요");
    if (all.some((t) => t.id !== id && t.name === parsed.data.name)) return fail("CONFLICT", "같은 이름의 틀이 있어요");
    // 기본 틀은 하나는 있어야 한다. 기본을 끄려면 다른 틀을 기본으로 켠다.
    if (cur.isDefault && parsed.data.isDefault === false) return fail("VALIDATION", "다른 틀을 기본으로 고르면 이 틀의 기본이 꺼져요");
    const template = await repo.updateOpsTemplate(id, {
      name: parsed.data.name,
      steps: assignStepKeys(parsed.data.steps),
      ...(parsed.data.isDefault ? { isDefault: true } : {}),
    });
    if (!template) return notFound("틀을 찾을 수 없어요");
    return ok({ template });
  });
}

/** 틀 지우기. 기본 틀은 못 지운다. 이 틀을 고른 제안은 틀 없음이 되고, 이미 만든 할 일은 남는다. */
export async function DELETE(req: Request, { params }: Ctx) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("destructive");
    if (denied) return denied;
    const { id } = await params;
    const repo = await getRepository();
    const cur = await repo.getOpsTemplate(id);
    if (!cur) return notFound("틀을 찾을 수 없어요");
    if (cur.isDefault) return fail("VALIDATION", "기본 틀은 지울 수 없어요. 다른 틀을 기본으로 고른 뒤 지워 주세요");
    await repo.deleteOpsTemplate(id);
    return noContent();
  });
}
