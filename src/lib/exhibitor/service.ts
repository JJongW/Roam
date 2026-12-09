import type { Repository } from "@/lib/repositories/types";
import type { Booth, ExhibitorGraph } from "@/lib/types";
import { brandKeyIdentity, identityKeys } from "./identity";
import { candidateKeys, planExhibitorLinks, type ExhibitorPlan, type ExistingExhibitor } from "./plan";
import { planCarryover, type CarryoverItem } from "./carryover";
import { autoPassPending } from "@/lib/enrichment/run-draft";

/**
 * 저장소의 참가사 그래프 + 부스들로 연결 계획을 만든다. 백필과 인입이 같은 판정을
 * 쓰도록 한 곳에 둔다(같은 규칙이 두 벌 있으면 다음 사람이 한 벌만 고친다).
 */
export async function planFromRepository(
  repo: Repository,
): Promise<{ plan: ExhibitorPlan; graph: ExhibitorGraph; booths: Booth[] }> {
  const exhibitions = await repo.listExhibitions({ limit: 200, includeUnpublished: true });
  // listBoothsFull — 목록 조회(listBoothsByExhibitionId)는 좁힌 컬럼이라 링크가
  // 빠질 수 있다. 신원 판정은 링크를 읽으니 전 필드 조회를 쓴다(CLAUDE.md "없음 ≠ 비어 있음").
  const [graph, ...perExhibition] = await Promise.all([
    repo.loadExhibitorGraph(),
    ...exhibitions.data.map((e) => repo.listBoothsFull(e.id)),
  ]);
  const booths = perExhibition.flat();
  const exhibitors = existingExhibitors(graph, booths);
  const withBooth = new Set(graph.assignments.filter((a) => a.role === "primary").map((a) => a.participantId));

  const plan = planExhibitorLinks({
    booths: booths.map((b) => ({
      id: b.id,
      exhibitionId: b.exhibitionId,
      name: b.name,
      aliases: b.aliases,
      kind: b.kind,
      instagramUrl: b.instagramUrl,
      websiteUrl: b.websiteUrl,
    })),
    exhibitors,
    participants: graph.participants.map((p) => ({ ...p, hasBooth: withBooth.has(p.id) })),
    assignedBoothIds: new Set(graph.assignments.map((a) => a.boothId)),
    // 판단했든 대기 중이든 이미 낸 후보는 다시 내지 않는다.
    decidedCandidates: candidateKeys(graph.candidates),
  });
  return { plan, graph, booths };
}

/**
 * 기존 참가사의 신원 키와 이름들. 키 = 참가사 자체 링크 + 그 참가사에 배정된 모든 부스의 링크
 * + 브랜드 먼저 인입의 파일 키(brandKeys). 이름 = 대표 이름 + 회차별 표기 + 다른 이름.
 * 부스 연결과 브랜드 먼저 인입이 같은 판정을 쓰도록 한 곳에 둔다.
 */
export function existingExhibitors(graph: ExhibitorGraph, booths: Booth[]): ExistingExhibitor[] {
  const boothById = new Map(booths.map((b) => [b.id, b]));
  const exhibitorOfParticipant = new Map(graph.participants.map((p) => [p.id, p.exhibitorId]));
  const keys = new Map<string, Set<string>>();
  const names = new Map<string, Set<string>>();
  for (const e of graph.exhibitors) {
    keys.set(e.id, new Set([...identityKeys(e), ...(e.brandKeys ?? []).map(brandKeyIdentity)]));
    names.set(e.id, new Set([e.canonicalName, ...(e.aliases ?? [])]));
  }
  for (const p of graph.participants) {
    const n = names.get(p.exhibitorId);
    if (!n) continue;
    n.add(p.displayName);
    for (const a of p.aliases ?? []) n.add(a);
  }
  for (const a of graph.assignments) {
    const ex = exhibitorOfParticipant.get(a.participantId);
    const b = boothById.get(a.boothId);
    if (ex && b) for (const k of identityKeys(b)) keys.get(ex)?.add(k);
  }
  return graph.exhibitors.map((e) => ({
    id: e.id,
    keys: [...(keys.get(e.id) ?? [])],
    names: [...(names.get(e.id) ?? [])],
  }));
}

/**
 * 한 회차에 이월 초안을 만든다. 핵심이 빈 부스 중 같은 참가사의 다른 회차에 승인된
 * 정보가 있으면 그걸 초안(`source: "carryover"`)으로 넣고, 비어 있는 사진·링크를 채운다.
 *
 * 초안은 같은 승인 큐를 탄다. 신뢰도 0.97 — 원천은 이미 승인(사람 또는 자동 통과 ≥0.95)된
 * 글이고 연결은 인스타·도메인 또는 사람 확인이라, 자동 통과 정책(review-policy)을 그대로
 * 통과한다. 이름만 같은 쌍은 사람이 합치기 전엔 연결이 아니라 여기 안 온다.
 */
export async function runCarryover(
  repo: Repository,
  exhibitionId: string,
  opts: { apply: boolean; actor?: string | null },
): Promise<{ items: CarryoverItem[]; autoPassed: number }> {
  const exhibitions = await repo.listExhibitions({ limit: 200, includeUnpublished: true });
  const [graph, pending, ...perExhibition] = await Promise.all([
    repo.loadExhibitorGraph(),
    repo.listEnrichmentCandidates({ exhibitionId, status: "pending", limit: 1000 }),
    ...exhibitions.data.map((e) => repo.listBoothsFull(e.id)),
  ]);
  const items = planCarryover({
    exhibitionId,
    graph,
    exhibitions: exhibitions.data,
    booths: perExhibition.flat().map((b) => ({ ...b, images: b.images ?? [] })),
    pendingBoothIds: new Set(pending.map((c) => c.boothId)),
  });
  if (!opts.apply || items.length === 0) return { items, autoPassed: 0 };

  await repo.createEnrichmentCandidates(
    items.map((it) => ({
      boothId: it.boothId,
      exhibitionId,
      source: "carryover",
      payload: it.payload as Record<string, unknown>,
      sources: [{ uri: `/booths/${it.sourceBoothId}`, title: it.sourceLabel }],
      confidence: 0.97,
      issues: [],
    })),
  );
  for (const it of items) {
    if (Object.keys(it.boothPatch).length === 0) continue;
    await repo.updateBooth(it.boothId, it.boothPatch, {
      source: "carryover",
      actor: opts.actor ?? null,
      reason: `이월: ${it.sourceLabel}`,
    });
  }
  const auto = await autoPassPending(repo, exhibitionId, {
    boothIds: new Set(items.map((i) => i.boothId)),
    actor: opts.actor ?? null,
  });
  return { items, autoPassed: auto.autoPassed };
}
