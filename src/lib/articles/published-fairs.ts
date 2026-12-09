// 공개 아티클은 서비스에 올린 행사(0101, Ted 12-09)만 다룬 것이어야 한다. 다룬 행사 중 하나라도 안 올렸으면 그 글은 나가지 않는다 —
// 글 안에 행사 이름과 날짜가 있어 안 올린 행사가 새기 때문이다. 0101 적용 전이면 저장소가 모두 올린 것으로 답한다.
import type { Repository } from "@/lib/repositories/types";
import type { Article } from "@/lib/types";

export async function withPublishedFairsOnly<T extends Pick<Article, "exhibitionIds">>(
  repo: Pick<Repository, "publishedExhibitionIds">,
  articles: T[],
): Promise<T[]> {
  const ids = [...new Set(articles.flatMap((a) => a.exhibitionIds))];
  if (ids.length === 0) return articles;
  const published = await repo.publishedExhibitionIds(ids);
  return articles.filter((a) => a.exhibitionIds.every((id) => published.has(id)));
}
