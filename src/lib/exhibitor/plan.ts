/**
 * 참가사 연결 계획 — 순수. DB도 네트워크도 안 탄다.
 *
 * 부스(이번 회차의 자리)를 참가사(행사를 넘는 정체)에 잇는다. 0040 구조:
 * exhibitor ← exhibition_participant(회차별 표기 이름) ← booth_participant.
 *
 * 규칙(설계 §4): 인스타 계정·웹 도메인이 겹치면 같은 참가사. 이름만 같으면 따로 두고
 * 연결 후보로 남긴다 — 0040 주석의 원칙("이름으로 자동 병합하지 않는다")이고,
 * 2026-10-01에 "분주"의 인스타 검색 1순위가 탄자니아 회사였던 것과 같은 이유다.
 */
import { identityKeys, nameKey } from "./identity";

export interface PlanBooth {
  id: string;
  exhibitionId: string;
  name: string;
  /** booth.aliases — 같은 부스 번호의 다른 표기(공동입점 포함). 같은 행사 이름 맞추기에서 이름이 안 맞을 때만 본다. */
  aliases?: string[];
  kind?: string;
  instagramUrl?: string;
  websiteUrl?: string;
}

export interface ExistingExhibitor {
  id: string;
  /** identityKeys로 만든 키(인스타·도메인). */
  keys: string[];
  /** 지금까지 회차별로 표기된 이름들 — 이름 후보 판정에만 쓴다. */
  names: string[];
}

export type Ref = { existing: string } | { new: string };

export interface PlanParticipant {
  id: string;
  exhibitorId: string;
  exhibitionId: string;
  /** 회차별 표기 이름. 부스가 아직 없는 참가 사실(브랜드 먼저 인입)에 부스를 이름으로 잇는다. */
  displayName?: string;
  aliases?: string[];
  /** 이미 대표 부스가 배정된 참가 사실이면 true — 이름 맞추기 대상이 아니다. */
  hasBooth?: boolean;
}

export interface PlanInput {
  booths: PlanBooth[];
  exhibitors?: ExistingExhibitor[];
  /** 기존 참가 사실 — 같은 참가사·같은 회차면 새로 만들지 않고 쓴다. */
  participants?: PlanParticipant[];
  /** 이미 참가 사실에 배정된 부스. 다시 건드리지 않는다(멱등). */
  assignedBoothIds?: Set<string>;
  /** 이미 낸 후보 — 다시 내지 않는다. 열쇠는 둘 다 받는다: 출전 `pt:${participantId}|${exhibitorId}`(판단 단위),
   *  옛 행은 부스 `${boothId}|${exhibitorId}`. candidateKeys()로 만든다. */
  decidedCandidates?: Set<string>;
}

export interface ExhibitorPlan {
  exhibitors: {
    key: string;
    canonicalName: string;
    instagramUrl?: string;
    websiteUrl?: string;
    /** 아래 셋은 브랜드 먼저 인입(brands.v1)만 채운다. 부스 연결은 안 쓴다. */
    legalName?: string;
    aliases?: string[];
    metadata?: Record<string, unknown>;
  }[];
  participants: {
    key: string;
    exhibitorRef: Ref;
    exhibitionId: string;
    displayName: string;
    aliases?: string[];
    sourceUrls?: string[];
    metadata?: Record<string, unknown>;
  }[];
  assignments: { boothId: string; participantRef: Ref; role: "primary" }[];
  /**
   * 이름만 같은 짝 — 사람이 본다. 판단 단위는 출전(participantRef)이다. 부스 인입이 낸 후보는 그 부스(boothId)를
   * 붙여 두고, 브랜드 먼저 인입(brands.v1)이 낸 후보는 부스가 없다(2026-11-20 Ted 결정).
   */
  candidates: { participantRef: Ref; boothId?: string; target: Ref; reason: string }[];
}

/** 이미 있는 후보 행에서 decidedCandidates 열쇠를 만든다. 출전 열쇠가 먼저, 부스 열쇠는 옛 행 몫. */
export function candidateKeys(rows: { boothId: string | null; participantId: string | null; exhibitorId: string }[]): Set<string> {
  const out = new Set<string>();
  for (const c of rows) {
    if (c.participantId) out.add(`pt:${c.participantId}|${c.exhibitorId}`);
    if (c.boothId) out.add(`${c.boothId}|${c.exhibitorId}`);
  }
  return out;
}

export function planExhibitorLinks(input: PlanInput): ExhibitorPlan {
  const assigned = input.assignedBoothIds ?? new Set<string>();
  const decided = input.decidedCandidates ?? new Set<string>();
  const existing = input.exhibitors ?? [];
  const booths = input.booths.filter((b) => b.kind !== "facility" && !assigned.has(b.id));

  // ── 확정 키로 묶는다(union-find) ─────────────────────────────────────────
  // 이번 부스끼리만 묶는다. 기존 브랜드는 묶음에 넣지 않고, 묶음의 키가 맞는 기존 브랜드를 따로 센다(identityHits).
  // 예전엔 기존 브랜드도 같은 union-find에 넣어서, 부스 하나가 기존 브랜드 둘에 맞으면 둘이 한 묶음이 되고
  // 그중 하나(나중에 묶인 쪽)를 말없이 골랐다. 2026-12-16 V.22 L28 "백상아"는 인스타로 백상아에, 공용 주소
  // "cara.app"으로 빠뻬뜨히 아뜰리에에 맞았는데 빠뻬뜨히 아뜰리에에 붙었다. 이제 둘 이상이면 고르지 않는다(아래).
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const byKey = new Map<string, string>();
  for (const b of booths) {
    parent.set(b.id, b.id);
    for (const k of identityKeys(b)) {
      const seen = byKey.get(k);
      if (!seen) byKey.set(k, b.id);
      else if (find(seen) !== find(b.id)) parent.set(find(b.id), find(seen));
    }
  }
  const existingByKey = new Map<string, Set<string>>();
  for (const e of existing)
    for (const k of e.keys) {
      if (!existingByKey.has(k)) existingByKey.set(k, new Set());
      existingByKey.get(k)!.add(e.id);
    }

  const groups = new Map<string, PlanBooth[]>();
  for (const b of booths) {
    const r = find(b.id);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(b);
  }
  /** 묶음의 인스타·도메인이 맞는 기존 브랜드들. 하나면 그 브랜드, 둘 이상이면 고르지 않는다. */
  const identityHits = new Map<string, Set<string>>();
  for (const [root, members] of groups) {
    const hits = new Set<string>();
    for (const m of members) for (const k of identityKeys(m)) for (const id of existingByKey.get(k) ?? []) hits.add(id);
    identityHits.set(root, hits);
  }
  const singleHit = (root: string): string | null => {
    const hits = identityHits.get(root)!;
    return hits.size === 1 ? [...hits][0] : null;
  };

  const plan: ExhibitorPlan = { exhibitors: [], participants: [], assignments: [], candidates: [] };
  const participantOf = new Map<string, Ref>(); // `${exhibitorKey}|${exhibitionId}`
  const participantOfBooth = new Map<string, Ref>(); // boothId → 이번 계획의 대표 배정 출전
  for (const p of input.participants ?? []) {
    participantOf.set(`ex:${p.exhibitorId}|${p.exhibitionId}`, { existing: p.id });
  }
  const refOfGroup = new Map<string, Ref>();

  // ── 같은 행사의 부스 없는 참가 사실에 이름으로 잇는다 ─────────────────────
  // 브랜드 먼저 인입(brands.v1)이 부스 번호보다 먼저 참가 사실을 만든다. 같은 행사 안에서
  // 표기 이름이 정확히 같으면 같은 브랜드로 본다 — 주최 명단 한 장에서 온 이름끼리라
  // 다른 행사 사이의 동명이인과 다르다. 다른 행사 이름 일치는 아래처럼 후보로만 남긴다.
  const openByName = new Map<string, Set<string>>(); // `${exhibitionId}|${이름}` → exhibitorIds
  const nameForms = (name: string): string[] => {
    const t = name.trim();
    const k = nameKey(t);
    return [`=${t}`, ...(k ? [`~${k}`] : [])];
  };
  for (const p of input.participants ?? []) {
    if (p.hasBooth || !p.displayName) continue;
    for (const n of [p.displayName, ...(p.aliases ?? [])])
      for (const f of nameForms(n)) {
        const k = `${p.exhibitionId}|${f}`;
        if (!openByName.has(k)) openByName.set(k, new Set());
        openByName.get(k)!.add(p.exhibitorId);
      }
  }
  const brandsOf = (exhibitionId: string, names: string[]): Set<string> => {
    const out = new Set<string>();
    for (const n of names) for (const f of nameForms(n)) for (const id of openByName.get(`${exhibitionId}|${f}`) ?? []) out.add(id);
    return out;
  };
  // 같은 행사에 같은 이름 브랜드가 둘일 때(서울일러스트레이션페어 V.22 "결" F14와 K46, "이륙" K36과 L15) 동점을 가른다.
  // 1) 부스 별칭(영문 간판 이름 등)이 그중 하나의 참가 사실 별칭과도 맞으면 그쪽.
  // 2) 이번 계획에서 한쪽이 인스타·도메인으로 제 부스를 이미 찾았으면 남은 쪽.
  // 동점일 때만 쓴다. 한 브랜드의 두 부스(하나는 인스타, 하나는 이름만)가 같은 브랜드로 가는 길은 그대로 둔다.
  const claimedByIdentity = new Set<string>();
  for (const [root, members] of groups) {
    const hit = singleHit(root);
    if (hit) for (const m of members) claimedByIdentity.add(`${m.exhibitionId}|${hit}`);
  }
  const breakTie = (m: PlanBooth, ids: Set<string>): Set<string> => {
    if (ids.size < 2) return ids;
    const byAlias = brandsOf(m.exhibitionId, m.aliases ?? []);
    const both = new Set([...ids].filter((id) => byAlias.has(id)));
    if (both.size === 1) return both;
    const left = new Set([...ids].filter((id) => !claimedByIdentity.has(`${m.exhibitionId}|${id}`)));
    return left.size === 1 ? left : ids;
  };
  const sameFairMatch = (members: PlanBooth[]): string | null => {
    const hits = new Set<string>();
    for (const m of members) {
      // 부스 이름이 먼저다. 이름이 아무 데도 안 맞을 때만 부스 별칭을 본다(2026-11-24, SDF E-27 "진주도원"의
      // 별칭 "진주 복숭아주"가 부스 없는 참가 사실이었는데 새 브랜드가 생겼다). 별칭엔 공동입점 브랜드도 들어가서,
      // 이름이 맞은 부스를 별칭 때문에 못 고르게 만들지 않는다.
      let mine = breakTie(m, brandsOf(m.exhibitionId, [m.name]));
      if (mine.size === 0) mine = brandsOf(m.exhibitionId, m.aliases ?? []);
      // 한 부스(이름, 또는 별칭들)가 두 브랜드에 맞으면 고르지 않는다.
      if (mine.size > 1) return null;
      for (const id of mine) hits.add(id);
    }
    // 한 묶음(인스타로 묶인 여러 회차 부스)이 서로 다른 브랜드에 맞아도 고르지 않는다.
    return hits.size === 1 ? [...hits][0] : null;
  };

  const namedRoots = new Set<string>();
  /** 인스타·도메인이 기존 브랜드 여러 곳에 맞아 고르지 않은 묶음 → 맞은 브랜드들. 맞은 곳마다 후보를 낸다. */
  const ambiguous = new Map<string, Set<string>>();
  for (const [root, members] of groups) {
    let ref: Ref;
    const hit = singleHit(root);
    const hits = identityHits.get(root)!;
    let named = hit ? null : sameFairMatch(members);
    // 여러 곳에 맞았으면, 같은 행사 이름 맞추기가 그중 한 곳을 가리킬 때만 그곳에 붙인다.
    // 이름이 맞은 곳이 인스타·도메인이 맞은 곳 밖이면 어느 쪽도 고르지 않는다.
    if (hits.size > 1 && (!named || !hits.has(named))) {
      named = null;
      ambiguous.set(root, hits);
    }
    if (named) namedRoots.add(root);
    if (hit) {
      ref = { existing: hit };
    } else if (named) {
      ref = { existing: named };
    } else {
      const key = `new:${root}`;
      ref = { new: key };
      plan.exhibitors.push({
        key,
        canonicalName: members[0].name,
        instagramUrl: members.find((m) => m.instagramUrl)?.instagramUrl,
        websiteUrl: members.find((m) => m.websiteUrl)?.websiteUrl,
      });
    }
    refOfGroup.set(root, ref);
    const exKey = "existing" in ref ? `ex:${ref.existing}` : ref.new;
    for (const m of members) {
      const pk = `${exKey}|${m.exhibitionId}`;
      let pref = participantOf.get(pk);
      if (!pref) {
        // 같은 회차 첫 부스의 표기 이름 — 그 행사에 표기된 명칭으로 보여준다(설계 §3).
        pref = { new: pk };
        participantOf.set(pk, pref);
        plan.participants.push({ key: pk, exhibitorRef: ref, exhibitionId: m.exhibitionId, displayName: m.name });
      }
      plan.assignments.push({ boothId: m.id, participantRef: pref, role: "primary" });
      participantOfBooth.set(m.id, pref);
    }
  }

  // ── 이름만 같은 것 → 연결 후보(사람이 본다) ───────────────────────────────
  const refKey = (r: Ref) => ("existing" in r ? `ex:${r.existing}` : r.new);
  const byName = new Map<string, Ref[]>();
  const addName = (name: string, r: Ref) => {
    const k = nameKey(name);
    if (!k) return;
    const list = byName.get(k) ?? [];
    if (!list.some((x) => refKey(x) === refKey(r))) list.push(r);
    byName.set(k, list);
  };
  for (const e of existing) for (const n of e.names) addName(n, { existing: e.id });
  const order: string[] = [];
  for (const [root, members] of groups) {
    const r = refOfGroup.get(root)!;
    order.push(refKey(r));
    for (const m of members) addName(m.name, r);
  }
  const rank = (r: Ref) => ("existing" in r ? -1 : order.indexOf(r.new));
  const emitted = new Set<string>();
  // 인스타·도메인이 기존 브랜드 여러 곳에 맞아 새로 만든 묶음 → 맞은 곳마다 후보(brands-plan.ts와 같은 규칙, 2026-12-07 Ted 결정).
  for (const [root, hits] of ambiguous) {
    const mine = refOfGroup.get(root)!;
    const m = groups.get(root)![0];
    const pref = participantOfBooth.get(m.id)!;
    for (const id of hits) {
      if (decided.has(`${m.id}|${id}`)) continue;
      if ("existing" in pref && decided.has(`pt:${pref.existing}|${id}`)) continue;
      emitted.add(`${refKey(mine)}>ex:${id}`);
      plan.candidates.push({
        participantRef: pref,
        boothId: m.id,
        target: { existing: id },
        reason: "인스타나 도메인이 같아요. 맞은 기존 브랜드가 여러 곳이라 한 곳씩 올려요",
      });
    }
  }
  for (const [root, members] of groups) {
    const mine = refOfGroup.get(root)!;
    // 인스타·도메인으로 기존 참가사에 붙은 묶음은 더 볼 게 없다. 같은 행사 이름으로 붙은 묶음은
    // 다른 행사의 동명 참가사를 계속 후보로 낸다 — 브랜드 먼저 인입이 만든 브랜드가 사실은
    // 지난 회차의 그 브랜드일 수 있고, 후보 승인이 둘을 합친다.
    if ("existing" in mine && !namedRoots.has(root)) continue;
    for (const m of members) {
      const k = nameKey(m.name);
      if (!k) continue;
      for (const other of byName.get(k) ?? []) {
        if (refKey(other) === refKey(mine)) continue;
        // 한 쌍은 한 번만 — 기존 참가사 쪽으로, 새끼리면 먼저 생긴 쪽으로 붙인다.
        if (rank(other) > rank(mine)) continue;
        const pair = `${refKey(mine)}>${refKey(other)}`;
        if (emitted.has(pair)) continue;
        const pref = participantOfBooth.get(m.id)!;
        if ("existing" in other && decided.has(`${m.id}|${other.existing}`)) continue;
        if ("existing" in other && "existing" in pref && decided.has(`pt:${pref.existing}|${other.existing}`)) continue;
        emitted.add(pair);
        plan.candidates.push({ participantRef: pref, boothId: m.id, target: other, reason: `이름이 같아요: "${m.name}"` });
      }
    }
  }
  return plan;
}
