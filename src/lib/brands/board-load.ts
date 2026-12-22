import "server-only";
import type { Repository } from "@/lib/repositories/types";
import { boardStatus, buildRow, CONFIDENCE_SOURCE_PREFIX, emailFromMailto, HANDLE_CONFIDENCES, handleCandidates, type BoardRow, type BoardStatus, type HandleConfidence } from "@/lib/brands/board";
import type { ImportTarget } from "@/lib/brands/handle-import";
import { confirmedItems } from "@/lib/brands/profile";
import { brandPhotoPaths, mergeBoothImages } from "@/lib/brands/booth-photos";
import { getOutreachStore, subjectsFromGraph, type OutreachMode } from "@/lib/brands/outreach-store";
import type { SubjectState, ContactSubject } from "@/lib/brands/outreach-store";
import type { Exhibition, ExhibitorGraph, ProfileField } from "@/lib/types";

/**
 * 연락 보드의 데이터 길목 하나. 화면과 API는 이 함수가 주는 `BoardRow`만 본다.
 *
 * 줄은 그 박람회의 **출전**이다(부스가 아니다). 부스 번호는 대표 배정 부스가 있으면 붙는 칸일 뿐이다
 * (2026-11-17 Ted: "브랜드가 우선, 부스는 그 이후"). 저장 자리는 outreach-store.ts가 고른다.
 *
 * ⚠️ 부스는 목록 조회(BoothListItem)다 — 여기서 쓰는 칸(code, kind, instagramUrl)은
 * 목록 조회가 가져오는 칸이다(CLAUDE.md "없음과 비어 있음").
 */
export async function loadContactBoard(
  repo: Repository,
  exhibition: Exhibition,
  today: string,
): Promise<{ rows: BoardRow[]; targets: ImportTarget[]; mode: OutreachMode; unlinkedBooths: number }> {
  const [booths, graph, store] = await Promise.all([
    repo.listBoothsByExhibitionId(exhibition.id),
    repo.loadExhibitorGraph(),
    getOutreachStore(repo),
  ]);
  const participants = graph.participants.filter((p) => p.exhibitionId === exhibition.id);
  const exhibitorById = new Map(graph.exhibitors.map((e) => [e.id, e]));
  const subjects = subjectsFromGraph(graph, participants.map((p) => p.id));
  const states = await store.read(subjects);

  // 아직 브랜드로 정리되지 않은 부스(백필 전). 출전이 없어 줄이 될 수 없다 — 개수만 알린다.
  const linkedBooths = new Set(subjects.flatMap((s) => (s.boothId ? [s.boothId] : [])));
  const unlinkedBooths = booths.filter((b) => (b.kind ?? "exhibitor") === "exhibitor" && !linkedBooths.has(b.id)).length;

  const exhibitorIds = [...new Set(participants.map((p) => p.exhibitorId))];
  const fields = exhibitorIds.length ? await repo.listProfileFields({ exhibitorIds }) : [];
  const { rows, profileInstagram } = rowsFromStates({ subjects, states, graph, booths, fields, today });

  // csv 가져오기는 브랜드에 쓴다 — 이 박람회의 브랜드와 그 이름들.
  const targets = new Map<string, ImportTarget>();
  for (const p of participants) {
    const e = exhibitorById.get(p.exhibitorId);
    const t = targets.get(p.exhibitorId) ?? { exhibitorId: p.exhibitorId, names: [], currentHandle: null };
    t.names.push(p.displayName, ...(p.aliases ?? []), ...(e ? [e.canonicalName, ...(e.aliases ?? [])] : []));
    // 이미 있는 인스타: 프로필 links 칸, 없으면 브랜드 공식 링크. 다르면 충돌로 보여 주고 덮지 않는다.
    t.currentHandle = profileInstagram(p.exhibitorId)?.url ?? e?.instagramUrl ?? t.currentHandle;
    targets.set(p.exhibitorId, t);
  }
  return { rows, targets: [...targets.values()], mode: store.mode, unlinkedBooths };
}

/**
 * 부스에서 줄을 만드는 데 쓰는 칸. 목록 조회(BoothListItem)와 전체 조회 둘 다 가진다.
 * images는 목록 조회도 가져온다(BOOTH_LIST_COLS). 넘기지 않은 화면은 서비스 사진 수를 모름(null)으로 둔다.
 */
type BoothLite = { id: string; name: string; code?: string | null; instagramUrl?: string | null; images?: string[] };

/**
 * 저장된 연락 상태와 브랜드, 부스, 프로필 칸으로 보드 줄을 만든다. 연락 보드와 브랜드 목록, 브랜드 상세가
 * 이 함수 하나를 써서 "연락 수단 없음" 기준(연락 수단 종류와 출처 순서)이 화면마다 갈리지 않게 한다
 * (2026-11-28 Ted "아직 안보냄과 보낼 연락수단이 없는 거랑은 구분").
 */
export function rowsFromStates(args: {
  subjects: ContactSubject[];
  states: Map<string, SubjectState>;
  graph: ExhibitorGraph;
  booths: BoothLite[];
  fields: ProfileField[];
  today: string;
}) {
  const { subjects, states, graph, booths, fields, today } = args;
  const exhibitorById = new Map(graph.exhibitors.map((e) => [e.id, e]));
  const boothById = new Map(booths.map((b) => [b.id, b]));
  const fieldOf = new Map<string, ProfileField>();
  for (const f of fields) if (f.exhibitorId) fieldOf.set(`${f.exhibitorId}:${f.field}`, f);
  const profileLinks = (exhibitorId: string) => {
    const links = fieldOf.get(`${exhibitorId}:links`);
    return links && Array.isArray(links.value) ? { list: links.value as { kind?: string; url?: string }[], sources: links.sources } : null;
  };
  const profileInstagram = (exhibitorId: string) => {
    const links = profileLinks(exhibitorId);
    const url = links?.list.find((l) => l.kind === "instagram")?.url;
    return url && links ? { url, confidence: confidenceFromSources(links.sources) } : null;
  };
  // 인스타 말고 보낼 수 있는 연락 수단: X 링크, mailto 링크(어느 종류 칸에 들어 있든).
  // 사이트와 판매 페이지는 보내는 곳이 아니라 세지 않는다.
  const profileX = (exhibitorId: string) => profileLinks(exhibitorId)?.list.find((l) => l.kind === "x")?.url ?? null;
  const profileEmail = (exhibitorId: string) =>
    profileLinks(exhibitorId)?.list.map((l) => emailFromMailto(l.url)).find((e) => e) ?? null;

  // DM 품목 자리는 확인된 칸만. AI 초안이 "공식 계정에 소개된" 사실처럼 브랜드에게 나가지 않게 한다.
  const itemsOf = (exhibitorId: string) => confirmedItems(fieldOf.get(`${exhibitorId}:items`));

  // 서비스 사진 수(2026-12-22): 부스 상세가 실제로 내는 것과 같은 규칙(lib/brands/booth-photos.ts). 브랜드 사진(사람이 확인한 사진 칸)
  // + 대표 부스 사진(같은 주소는 한 번). 부스가 없으면 브랜드 사진만. 부스 사진 칸을 안 받은 화면이면 모름(null).
  const servicePhotos = (exhibitorId: string, booth: BoothLite | undefined): number | null => {
    if (booth && booth.images === undefined) return null;
    return mergeBoothImages(brandPhotoPaths(fieldOf.get(`${exhibitorId}:photos`)), booth?.images ?? []).length;
  };

  const nameOf = new Map(graph.participants.map((p) => [p.id, p.displayName]));
  const rows: BoardRow[] = subjects.map((s) => {
    const booth = s.boothId ? boothById.get(s.boothId) : undefined;
    const st = states.get(s.participantId);
    return buildRow(
      {
        ref: { participantId: s.participantId, exhibitorId: s.exhibitorId, boothId: s.boothId },
        name: nameOf.get(s.participantId) ?? booth?.name ?? "",
        code: booth?.code ?? null,
        view: st?.view ?? null,
        writable: st?.writable ?? false,
        logs: st?.logs ?? [],
        // 브랜드가 먼저, 부스는 나중(handleCandidates) — 브랜드와 부스 인스타가 다른 23곳에서 부스 계정으로 DM이 가지 않게 한다.
        handles: handleCandidates({
          profile: profileInstagram(s.exhibitorId),
          brandOfficial: exhibitorById.get(s.exhibitorId)?.instagramUrl,
          booth: booth?.instagramUrl,
        }),
        profileX: profileX(s.exhibitorId),
        profileEmail: profileEmail(s.exhibitorId),
        items: itemsOf(s.exhibitorId),
        servicePhotos: servicePhotos(s.exhibitorId, booth),
      },
      today,
    );
  });
  return { rows, profileInstagram };
}

/** 출전 id → 보드에 보이는 상태("연락 수단 없음" 포함). 브랜드 목록 배지용. */
export function boardStatusMap(rows: BoardRow[]): Record<string, BoardStatus> {
  return Object.fromEntries(rows.map((r) => [r.ref.participantId, boardStatus(r)]));
}

function confidenceFromSources(sources: string[]): HandleConfidence {
  const tag = sources.find((s) => s.startsWith(CONFIDENCE_SOURCE_PREFIX))?.slice(CONFIDENCE_SOURCE_PREFIX.length);
  return (HANDLE_CONFIDENCES as readonly string[]).includes(tag ?? "") ? (tag as HandleConfidence) : "official";
}
