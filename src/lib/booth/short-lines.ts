// 부스 API 응답(목록, 상세)에 짧은 설명 한 줄(shortLine)을 붙인다(2026-12-11 Ted 16번).
//
// 왜 저장소가 아니라 여기서: brand-ids.ts와 같은 이유다. 부스 읽기는 피드, 인입, 관리자 화면이 같이 쓴다.
// 앱이 받는 두 응답에서만 한 번 더 읽는다. 키를 더하기만 하므로 iOS의 기존 디코딩은 그대로다.
//
// 고르는 규칙은 lib/booth/short-summary.ts resolveShortLine 하나다: 숨기지 않았고 규칙 검사를 통과한 요약 > 태그 한 줄.
// 실패해도 부스 화면은 떠야 한다 — 요약 표를 못 읽으면(0104 적용 전 포함) 분류 이름으로 태그 한 줄을 만든다.
// 분류도 못 읽으면 shortLine 없이 그대로 돌려준다.
import { resolveShortLine } from "@/lib/booth/short-summary";
import type { Repository } from "@/lib/repositories/types";
import type { BoothShortLine, BoothShortSummary, Category } from "@/lib/types";

type BoothLike = { id: string; exhibitionId: string; categoryId: string; kind?: string };

export async function withShortLines<T extends BoothLike>(
  repo: Repository,
  booths: T[],
  opts: { categories?: Category[] } = {},
): Promise<(T & { shortLine?: BoothShortLine })[]> {
  const targets = booths.filter((b) => b.kind !== "facility");
  if (targets.length === 0) return booths;

  let rows: BoothShortSummary[] = [];
  try {
    rows = await repo.listBoothShortSummaries(targets.map((b) => b.id));
  } catch {
    rows = [];
  }
  const byBooth = new Map(rows.map((r) => [r.boothId, r]));

  let categoryName = new Map<string, string>();
  try {
    const cats =
      opts.categories ??
      (await Promise.all([...new Set(targets.map((b) => b.exhibitionId))].map((id) => repo.listCategories(id)))).flat();
    categoryName = new Map(cats.map((c) => [c.id, c.name]));
  } catch {
    // 분류를 못 읽어도 요약은 붙인다.
  }

  return booths.map((b) => {
    if (b.kind === "facility") return b;
    const line = resolveShortLine(byBooth.get(b.id), { categoryName: categoryName.get(b.categoryId) });
    return line ? { ...b, shortLine: line } : b;
  });
}
