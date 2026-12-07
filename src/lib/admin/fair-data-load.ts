import "server-only";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition } from "@/lib/types";
import { loadContactBoard } from "@/lib/brands/board-load";
import { enrichmentQueueByFair, verifyQueue } from "@/lib/admin/queues";
import { FILE_KIND_LABEL, intakeQueue, readRepoFiles, type RepoFile } from "@/lib/intake/queue";
import { daysBetweenISO } from "@/lib/admin/fair-schedule";
import { buildFairDataRows, FILE_ONLY_WINDOW_DAYS, keepEnded, type FairDataInput, type FairDataRow } from "@/lib/admin/fair-data";

/** 한 칸이 실패해도 표 전체가 죽지 않게. 실패는 0이 아니라 null("기록 없음")이다. */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

/**
 * 행사 데이터 준비표를 채운다. 숫자마다 그 작업 화면이 부르는 함수를 같은 범위로 부른다
 * (부스 listBoothsByExhibitionId, 연락 보드 loadContactBoard, 태그 검토 listTagReviewQueue, 초안 검수 enrichmentQueueByFair,
 * 대조 검수 verifyQueue, 인입 intakeQueue). 그래서 칸을 누르면 같은 숫자가 그 화면에 보인다.
 */
export async function loadFairData(
  repo: Repository,
  input: { exhibitions: Exhibition[]; today: string; floorplanSlugs: Set<string>; files?: RepoFile[] | null },
): Promise<FairDataRow[]> {
  const { today, floorplanSlugs } = input;
  const files = input.files === undefined ? readRepoFiles() : input.files;
  const fairs = input.exhibitions.filter((e) => keepEnded(e.endDate || e.startDate, today));
  const live = fairs.filter((e) => (e.endDate || e.startDate).slice(0, 10) >= today);

  const graph = await orNull(repo.loadExhibitorGraph());
  const [intake, drafts] = await Promise.all([
    graph ? orNull(intakeQueue(repo, { today, exhibitions: input.exhibitions, graph, files })) : Promise.resolve(null),
    orNull(enrichmentQueueByFair(repo, fairs)),
  ]);
  const draftOf = new Map(drafts?.rows.map((r) => [r.exhibitionId, r.count]) ?? []);

  const brandFile = new Map((files ?? []).filter((f) => f.kind === "brands").map((f) => [f.slug, f.size ?? null]));
  const intakeOf = (slug: string, end: string): FairDataInput["intake"] => {
    if (!files) return null;
    const kinds = files.filter((f) => f.slug === slug).map((f) => FILE_KIND_LABEL[f.kind]);
    // 인입 대기는 끝나지 않은 행사만 센다(intakeQueue). 끝난 행사는 파일이 있으면 반영으로 본다.
    const pending = end < today ? [] : intake === null ? kinds : intake.filter((i) => i.slug === slug).map((i) => FILE_KIND_LABEL[i.kind]);
    return { files: [...new Set(kinds)], pending: [...new Set(pending)] };
  };

  const inputs: FairDataInput[] = await Promise.all(
    fairs.map(async (e) => {
      const isLive = live.includes(e);
      const [booths, board, tags, verify] = await Promise.all([
        orNull(repo.listBoothsByExhibitionId(e.id)),
        orNull(loadContactBoard(repo, e, today)),
        // 끝난 행사의 태그와 대조는 남은 일이 아니라 세지 않는다(기록 없음이 아니라 0으로 보이면 오해라 null로 둔다).
        isLive ? orNull(repo.listTagReviewQueue(e.id)) : Promise.resolve(null),
        isLive ? orNull(verifyQueue(repo, e)) : Promise.resolve(null),
      ]);
      return {
        id: e.id,
        slug: e.slug,
        name: e.name,
        startDate: e.startDate,
        endDate: e.endDate,
        venue: e.venue || null,
        floorplan: floorplanSlugs.has(e.slug),
        booths: booths ? booths.filter((b) => (b.kind ?? "exhibitor") === "exhibitor").length : null,
        board: board ? board.rows.length : null,
        brandFile: brandFile.get(e.slug) ?? null,
        tagsLeft: tags ? tags.remaining : null,
        drafts: drafts ? (draftOf.get(e.id) ?? 0) : null,
        verify: verify ? verify.rows.length : null,
        intake: intakeOf(e.slug, (e.endDate || e.startDate).slice(0, 10)),
      };
    }),
  );

  // 레포 data/exhibitions에만 있는 행사(행사 등록 전). 홈 다가오는 박람회와 같은 창(60일).
  const known = new Set(input.exhibitions.map((e) => e.slug));
  for (const f of files ?? []) {
    if (f.kind !== "exhibition" || known.has(f.slug) || !f.startDate) continue;
    if (f.startDate < today || daysBetweenISO(today, f.startDate) > FILE_ONLY_WINDOW_DAYS) continue;
    inputs.push({
      id: null,
      slug: f.slug,
      name: f.name ?? f.slug,
      startDate: f.startDate,
      endDate: f.endDate ?? f.startDate,
      venue: typeof f.raw.venue === "string" ? f.raw.venue : null,
      floorplan: floorplanSlugs.has(f.slug),
      booths: null,
      board: null,
      brandFile: brandFile.get(f.slug) ?? null,
      tagsLeft: null,
      drafts: null,
      verify: null,
      intake: intakeOf(f.slug, f.endDate ?? f.startDate),
    });
  }
  return buildFairDataRows(inputs, today);
}
