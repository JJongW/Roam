import "server-only";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition, ExhibitorGraph } from "@/lib/types";
import { brandLinkRows } from "@/lib/admin/queues";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import type { LinkRow } from "@/lib/brands/links";
import { buildPartners, type OutreachRecord, type Partner, type PermissionRecord } from "@/lib/brands/partners";

export interface PartnersData {
  partners: Partner[];
  links: LinkRow[];
  rejectedLinks: number;
  /** 읽지 못한 칸. 화면이 "기록 없음"과 함께 이유를 적는다. */
  missing: string[];
  /** 연락 금지를 저장할 수 있나(목표 모양 brand_outreach). 옛 길이면 저장하지 못한다. */
  canSaveDnc: boolean;
}

/**
 * 브랜드 파트너 화면을 채운다. 허락 기록은 연락 보드와 같은 저장 길목(outreach-store.ts)에서 읽고,
 * 연결 확인은 /admin/brands/links와 같은 brandLinkRows를 부른다. 화면 둘이 다른 숫자를 말하지 않게 한다.
 */
export async function loadPartners(repo: Repository, today: string): Promise<PartnersData> {
  const missing: string[] = [];
  const [graph, exhibitions, store] = await Promise.all([
    repo.loadExhibitorGraph(),
    repo.listExhibitions({ limit: 500, includeUnpublished: true }).then((r) => r.data),
    getOutreachStore(repo),
  ]);
  const [perm, episodes, links, rejected] = await Promise.all([
    readPermissions(repo, store.mode, graph, exhibitions).catch(() => {
      missing.push("허락 기록");
      return { permissions: new Map<string, PermissionRecord>(), outreach: new Map<string, OutreachRecord>() };
    }),
    repo.listCardNewsEpisodes().catch(() => {
      missing.push("카드뉴스 편");
      return [];
    }),
    brandLinkRows(repo).catch(() => {
      missing.push("연결 확인");
      return [] as LinkRow[];
    }),
    repo.listExhibitorLinkCandidates("rejected").then((r) => r.length).catch(() => 0),
  ]);
  return {
    partners: buildPartners({ graph, exhibitions, ...perm, episodes, links, today }),
    links,
    rejectedLinks: rejected,
    missing,
    canSaveDnc: store.mode === "participant",
  };
}

async function readPermissions(
  repo: Repository,
  mode: "participant" | "booth",
  graph: ExhibitorGraph,
  exhibitions: Exhibition[],
): Promise<{ permissions: Map<string, PermissionRecord>; outreach: Map<string, OutreachRecord> }> {
  const permissions = new Map<string, PermissionRecord>();
  const outreach = new Map<string, OutreachRecord>();
  if (mode === "participant") {
    // 기록과 대화는 읽지 않는다(목록에는 상태, 허락 범위, 사진 위치, 연락 금지만 쓴다).
    const [perms, outs] = await Promise.all([
      Promise.all(exhibitions.map((e) => repo.listParticipantPermissions(e.id))).then((x) => x.flat()),
      repo.listBrandOutreach(graph.exhibitors.map((e) => e.id)),
    ]);
    for (const p of perms) permissions.set(p.participantId, p);
    for (const o of outs) outreach.set(o.exhibitorId, { handle: o.handle, doNotContact: o.doNotContact });
    return { permissions, outreach };
  }
  // 옛 길(부스 키 brand_contact). 연락 보드와 같은 read를 쓴다.
  const store = await getOutreachStore(repo);
  const states = await store.read(subjectsFromGraph(graph));
  const byParticipant = new Map(graph.participants.map((p) => [p.id, p.exhibitorId]));
  for (const [pid, s] of states) {
    if (!s.saved) continue;
    permissions.set(pid, s.view);
    const ex = byParticipant.get(pid);
    if (ex && s.view.handle && !outreach.has(ex)) outreach.set(ex, { handle: s.view.handle, doNotContact: s.view.doNotContact });
  }
  return { permissions, outreach };
}
