// ig:publish --episode <박람회 slug>:<번호>가 부르는 두 가지. 확인(findEpisode)은 읽기만, 올림 표시(markEpisodePosted)만 쓴다.
// 게시 CLI 본체(lib/instagram/publish-cli.ts)는 deps로만 이걸 부른다 — 드라이런과 --check에선 쓰기를 부르지 않는다.
import type { Repository } from "@/lib/repositories/types";
import type { CardNewsEpisode } from "@/lib/types";
import { parseEpisodeRef } from "./schema";

/** 편을 찾는다. 못 찾으면 이유(해요체). */
export async function findEpisode(
  repo: Pick<Repository, "getExhibitionIdBySlug" | "listCardNewsEpisodes">,
  ref: string,
): Promise<{ ok: true; episode: CardNewsEpisode } | { ok: false; reason: string }> {
  const r = parseEpisodeRef(ref);
  if (!r) return { ok: false, reason: `--episode는 <박람회 slug>:<번호>로 적어요(예: newyear-store-2026:6). 받은 값: ${ref}` };
  const exhibitionId = await repo.getExhibitionIdBySlug(r.slug);
  if (!exhibitionId) return { ok: false, reason: `박람회 ${r.slug}를 찾지 못했어요` };
  const episode = (await repo.listCardNewsEpisodes({ exhibitionId })).find((e) => e.no === r.no);
  if (!episode) return { ok: false, reason: `${r.slug}의 ${r.no}편이 없어요. npm run card-news로 먼저 넣어 주세요` };
  return { ok: true, episode };
}

/** 게시가 끝난 뒤 그 편을 올림으로. 게시는 이미 됐으니 실패해도 던지지 않고 이유를 돌려준다. */
export async function markEpisodePosted(
  repo: Pick<Repository, "getExhibitionIdBySlug" | "listCardNewsEpisodes" | "updateCardNewsEpisode">,
  ref: string,
  res: { mediaId: string; permalink?: string },
  postedAt: string,
): Promise<{ ok: true; line: string } | { ok: false; reason: string }> {
  try {
    const found = await findEpisode(repo, ref);
    if (!found.ok) return found;
    const ep = await repo.updateCardNewsEpisode(found.episode.id, {
      status: "posted",
      postedAt,
      mediaId: res.mediaId,
      ...(res.permalink ? { permalink: res.permalink } : {}),
    });
    if (!ep) return { ok: false, reason: `${found.episode.no}편이 그사이 사라졌어요` };
    return { ok: true, line: `${ep.no}편 ${ep.title}을 올림으로 표시했어요` };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
