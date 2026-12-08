import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { TemplateEditor } from "@/components/admin/tasks/template-editor";
import type { OpsTemplate } from "@/lib/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const dynamic = "force-dynamic";

/**
 * 할 일 틀 고치기(달력토끼, 0081). 단계를 더하고 빼고, 이름과 D-n, 기준(시작일이나 끝날)을 바꾼다.
 * 고친 틀은 다음에 그 틀을 고를 때부터 쓰인다. 이미 만든 제안과 할 일은 바뀌지 않는다.
 */
export default async function AdminTaskTemplatesPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();
  let templates: OpsTemplate[] = [];
  let loadError = "";
  try {
    templates = await repo.listOpsTemplates();
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link href="/admin/tasks" className="text-sm font-medium text-primary hover:underline">
          할 일로 돌아가기
        </Link>
        <h1 className="text-2xl font-extrabold">할 일 틀</h1>
        <p className="text-sm text-muted-foreground">
          박람회마다 깔리는 할 일 묶음이에요. 새 박람회는 기본 틀로 제안이 올라가고, 슬랙이나 할 일 화면에서 다른 틀로 바꿀 수 있어요.
          여기서 고친 틀은 다음에 고를 때부터 쓰여요. 이미 만든 제안과 할 일은 그대로예요.
        </p>
      </header>
      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          틀을 읽지 못했어요. 마이그레이션 0081을 적용했는지 확인해 주세요. ({loadError})
        </p>
      ) : (
        <TemplateEditor templates={templates} />
      )}
    </div>
  );
}
