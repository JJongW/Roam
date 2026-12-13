import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { isMissingTableError } from "@/lib/repositories/errors";
import { resolveShortLine } from "@/lib/booth/short-summary";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { ShortSummaryBoard, type ShortSummaryItem } from "@/components/admin/short-summary-board";
import { cn } from "@/lib/utils";
import type { BoothShortSummary } from "@/lib/types";

/** 초안 검수와 짧은 요약을 오가는 두 칸. 같은 주소(/admin/enrichment)에 ?view만 바꾼다. */
export function EnrichmentViewTabs({ current }: { current: "queue" | "summary" }) {
  const tab = (key: "queue" | "summary", href: string, label: string) => (
    <Link
      href={href}
      aria-current={current === key ? "page" : undefined}
      className={cn(
        "press rounded-full border px-3 py-1.5 text-sm",
        current === key ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:bg-secondary",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav className="flex gap-2" aria-label="초안 검수와 짧은 요약">
      {tab("queue", "/admin/enrichment", "초안 검수")}
      {tab("summary", "/admin/enrichment?view=summary", "짧은 요약")}
    </nav>
  );
}

/**
 * 박람회별 부스 짧은 요약 목록(2026-12-11 Ted 16번 Q5). 요약은 스크립트(npm run booth-summary:short)가 만들고,
 * 여기서는 앱에 지금 무엇이 보이는지 보고, 고치고, 숨긴다. 보이는 줄은 부스 API와 같은 함수(resolveShortLine)로 정한다.
 */
export async function ShortSummaryView() {
  const repo = await getRepository();
  const { exhibition } = await getAdminFairScope();
  const booths = exhibition ? (await repo.listBoothsFull(exhibition.id)).filter((b) => b.kind !== "facility") : [];
  const categories = exhibition ? await repo.listCategories(exhibition.id) : [];
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  let tableMissing = false;
  let rows: BoothShortSummary[] = [];
  try {
    rows = await repo.listBoothShortSummaries(booths.map((b) => b.id));
  } catch (e) {
    if (!isMissingTableError(e)) throw e;
    tableMissing = true;
  }
  const byBooth = new Map(rows.map((r) => [r.boothId, r]));
  const items: ShortSummaryItem[] = booths
    .map((b) => {
      const row = byBooth.get(b.id) ?? null;
      return {
        boothId: b.id,
        code: b.code ?? null,
        name: b.name,
        row,
        shown: resolveShortLine(row, { categoryName: categoryName.get(b.categoryId) }) ?? null,
      };
    })
    .sort((a, b) => (a.code ?? "").localeCompare(b.code ?? "") || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <AdminFairHeader
        title="짧은 요약"
        exhibition={exhibition}
        description="부스를 누르면 이름 아래 보이는 한두 줄이에요. 소개가 있으면 요약, 없거나 숨겼거나 규칙 검사에 걸리면 태그 한 줄이 보여요."
      />
      <EnrichmentViewTabs current="summary" />
      {tableMissing && (
        <div className="rounded-2xl border border-warning/40 bg-warning/5 p-4 text-sm">
          짧은 요약 표(0104)가 아직 없어요. <code>supabase/migrations/0104_booth_short_summary.sql</code>을 적용하면 고치기와 숨기기가 돼요.
          지금 앱에는 분류 이름이 태그 한 줄로 보여요.
        </div>
      )}
      {exhibition ? (
        <ShortSummaryBoard items={items} slug={exhibition.slug} disabled={tableMissing} />
      ) : (
        <p className="text-sm text-muted-foreground">위에서 행사를 골라 주세요.</p>
      )}
    </div>
  );
}
