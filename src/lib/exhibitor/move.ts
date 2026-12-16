/**
 * 참가 하나를 다른 브랜드로 옮기는 계획 — 순수. DB도 네트워크도 안 탄다(쓰기는 저장소 moveParticipation).
 *
 * 왜 따로 두나: 후보 승인(decideExhibitorLinkCandidate)은 "이 참가의 브랜드를 대상 브랜드에 통째로 합친다"만 한다.
 * 잘못 붙은 참가를 원래 브랜드에서 떼어 내는 길은 없었다. 2026-12-16 V.22 L28 "백상아" 부스가 빠뻬뜨히 아뜰리에에
 * 붙었을 때, 합치기를 누르면 백상아와 빠뻬뜨히 아뜰리에가 한 브랜드가 되고 반려하면 잘못 붙은 부스가 그대로 남았다.
 *
 * 세 갈래(action)
 * - reassign: 참가의 부스를 전부 옮기고 대상 브랜드엔 그 행사 참가가 없다 → 참가의 주인만 바꾼다.
 * - merge:    참가의 부스를 전부 옮기고 대상 브랜드에 그 행사 참가가 이미 있다(백상아처럼 브랜드 먼저 인입이 만든
 *             부스 없는 참가) → 부스를 그 참가로 옮기고 이 참가는 지운다. 한 브랜드는 한 행사에 참가가 하나다(0040 unique).
 * - split:    부스 일부만 옮긴다(공용 주소로 한 참가에 여러 작가 부스가 뭉친 경우) → 대상의 그 행사 참가로, 없으면
 *             새 참가를 만들어 옮긴다. 이 참가는 남은 부스와 함께 남는다.
 * 대상은 기존 브랜드거나, 새 브랜드(이름과 링크를 사람이 적음)다.
 *
 * 대기 중인 연결 후보 정리: 옮긴 뒤 대상 쪽 참가(최종 참가)를 겨눈 후보 중 원래 브랜드를 가리키는 것은 반려로 닫는다
 * (사람이 "이 참가는 원래 브랜드가 아니다"를 방금 정했다. 반려로 두어야 다음 인입이 같은 짝을 다시 묻지 않는다).
 * 대상 브랜드를 가리키는 것은 이미 이뤄졌으니 superseded로 닫는다.
 */
import type { AuditContext, ChangeEntry } from "@/lib/audit/diff";
import type { ExhibitorGraph } from "@/lib/types";

export type MoveTarget =
  | { exhibitorId: string }
  | { newBrand: { name: string; instagramUrl?: string; websiteUrl?: string } };

export interface MovePlan {
  participantId: string;
  exhibitionId: string;
  displayName: string;
  from: { exhibitorId: string; name: string };
  target: { exhibitorId: string; name: string } | { new: { name: string; instagramUrl?: string; websiteUrl?: string } };
  action: "reassign" | "merge" | "split";
  /** 옮기는 부스(대표, 공동 모두 그 참가의 배정). */
  boothIds: string[];
  /** 이 참가에 남는 부스. split만 있다. */
  keptBoothIds: string[];
  /** 대상 브랜드의 같은 행사 참가. merge와 split(있을 때)에서 부스가 그리로 간다. */
  into: { participantId: string; displayName: string; boothIds: string[] } | null;
  /** split인데 대상에 그 행사 참가가 없으면 새로 만들 참가의 표기 이름. */
  newParticipantName: string | null;
  /** 닫을 대기 후보. 열쇠는 (participantId, exhibitorId) — 0073 unique와 같다. */
  closeCandidates: { participantId: string; exhibitorId: string; status: "rejected" | "superseded" }[];
  /** merge에서 지울 참가에 딸린 대기 후보 수(참가를 지우면 같이 지워진다, on delete cascade). */
  droppedCandidates: number;
  /** 옮긴 뒤 원래 브랜드에 남는 참가 수. 0이면 빈 브랜드가 남는다(지우지 않는다). */
  sourceLeft: number;
}

export type MovePlanResult = { ok: true; plan: MovePlan } | { ok: false; message: string };

export function planParticipationMove(input: {
  graph: ExhibitorGraph;
  participantId: string;
  target: MoveTarget;
  /** 옮길 부스. 없으면 그 참가의 부스 전부. */
  boothIds?: string[];
  /** 부스 id → 표기(번호와 이름). 새 참가 이름에만 쓴다. */
  boothName?: (boothId: string) => string | undefined;
}): MovePlanResult {
  const { graph } = input;
  const p = graph.participants.find((x) => x.id === input.participantId);
  if (!p) return { ok: false, message: "참가를 찾을 수 없어요" };
  const exName = new Map(graph.exhibitors.map((e) => [e.id, e.canonicalName]));
  const fromName = exName.get(p.exhibitorId) ?? p.exhibitorId;

  let target: MovePlan["target"];
  if ("exhibitorId" in input.target) {
    const id = input.target.exhibitorId;
    if (id === p.exhibitorId) return { ok: false, message: "지금 브랜드와 같은 브랜드예요" };
    if (!exName.has(id)) return { ok: false, message: "옮길 브랜드를 찾을 수 없어요" };
    target = { exhibitorId: id, name: exName.get(id)! };
  } else {
    const name = input.target.newBrand.name.trim();
    if (!name) return { ok: false, message: "새 브랜드 이름을 적어 주세요" };
    target = {
      new: {
        name,
        ...(input.target.newBrand.instagramUrl?.trim() ? { instagramUrl: input.target.newBrand.instagramUrl.trim() } : {}),
        ...(input.target.newBrand.websiteUrl?.trim() ? { websiteUrl: input.target.newBrand.websiteUrl.trim() } : {}),
      },
    };
  }

  const own = [...new Set(graph.assignments.filter((a) => a.participantId === p.id).map((a) => a.boothId))];
  const picked = input.boothIds ? [...new Set(input.boothIds)] : own;
  const stray = picked.filter((id) => !own.includes(id));
  if (stray.length) return { ok: false, message: `이 참가의 부스가 아니에요: ${stray.join(", ")}` };
  if (input.boothIds && picked.length === 0) return { ok: false, message: "옮길 부스를 하나 이상 골라 주세요" };
  const kept = own.filter((id) => !picked.includes(id));
  const whole = kept.length === 0;

  const targetId = "exhibitorId" in target ? target.exhibitorId : null;
  const q = targetId ? graph.participants.find((x) => x.exhibitorId === targetId && x.exhibitionId === p.exhibitionId) : undefined;
  const into = q
    ? { participantId: q.id, displayName: q.displayName, boothIds: graph.assignments.filter((a) => a.participantId === q.id).map((a) => a.boothId) }
    : null;
  const action: MovePlan["action"] = !whole ? "split" : into ? "merge" : "reassign";
  const newParticipantName =
    action === "split" && !into ? ("new" in target ? target.new.name : (input.boothName?.(picked[0]) ?? p.displayName)) : null;

  // 옮긴 뒤 대상 브랜드 쪽에 있을 참가. split에서 새로 만들 참가는 아직 후보가 없다.
  const finalId = action === "reassign" ? p.id : (into?.participantId ?? null);
  const closeCandidates: MovePlan["closeCandidates"] = [];
  if (finalId)
    for (const c of graph.candidates) {
      if (c.status !== "pending" || c.participantId !== finalId) continue;
      if (c.exhibitorId === p.exhibitorId) closeCandidates.push({ participantId: finalId, exhibitorId: c.exhibitorId, status: "rejected" });
      else if (c.exhibitorId === targetId) closeCandidates.push({ participantId: finalId, exhibitorId: c.exhibitorId, status: "superseded" });
    }
  const droppedCandidates =
    action === "merge" ? graph.candidates.filter((c) => c.status === "pending" && c.participantId === p.id).length : 0;
  const sourceLeft = graph.participants.filter((x) => x.exhibitorId === p.exhibitorId).length - (action === "split" ? 0 : 1);

  return {
    ok: true,
    plan: {
      participantId: p.id,
      exhibitionId: p.exhibitionId,
      displayName: p.displayName,
      from: { exhibitorId: p.exhibitorId, name: fromName },
      target,
      action,
      boothIds: picked,
      keptBoothIds: kept,
      into,
      newParticipantName,
      closeCandidates,
      droppedCandidates,
      sourceLeft,
    },
  };
}

/** 미리보기 문장 — 확인 창에 그대로 보인다. boothLabel은 부스 id → "L28 백상아". */
export function describeMove(plan: MovePlan, boothLabel: (id: string) => string): string[] {
  const to = "new" in plan.target ? `새 브랜드 "${plan.target.new.name}"` : `브랜드 "${plan.target.name}"`;
  const booths = plan.boothIds.length ? plan.boothIds.map(boothLabel).join(", ") : "부스 없음";
  const lines: string[] = [];
  // 부스 표기 뒤에 조사가 바로 붙지 않게 괄호로 감싼다(받침을 모른다).
  if (plan.action === "reassign")
    lines.push(`"${plan.displayName}" 참가(부스 ${booths})를 "${plan.from.name}"에서 떼어 ${to}로 옮겨요`);
  else if (plan.action === "merge")
    lines.push(
      `${to}에 이 행사 참가 "${plan.into!.displayName}"(${plan.into!.boothIds.length ? `부스 ${plan.into!.boothIds.map(boothLabel).join(", ")}` : "부스 없음"})가 이미 있어요. 이 참가의 부스(${booths})를 그 참가로 옮기고 "${plan.from.name}"의 "${plan.displayName}" 참가는 지워요`,
    );
  else
    lines.push(
      `고른 부스(${booths})만 ${to}로 옮겨요. ${plan.into ? `그 브랜드의 이 행사 참가 "${plan.into.displayName}"에 붙여요` : `새 참가 "${plan.newParticipantName}"를 만들어 붙여요`}. 남은 부스(${plan.keptBoothIds.map(boothLabel).join(", ")})는 "${plan.from.name}"에 그대로 있어요`,
    );
  if (plan.action === "merge") lines.push("지우는 참가의 출전 칸과 허락 기록은 남는 참가로 옮겨요");
  const rejected = plan.closeCandidates.filter((c) => c.status === "rejected").length;
  const superseded = plan.closeCandidates.length - rejected;
  if (rejected) lines.push(`"${plan.from.name}"에 이을지 묻던 연결 후보 ${rejected}건은 다른 브랜드로 두기로 닫아요`);
  if (superseded) lines.push(`이미 이뤄진 연결 후보 ${superseded}건은 정리돼요`);
  if (plan.droppedCandidates) lines.push(`지우는 참가에 걸린 연결 후보 ${plan.droppedCandidates}건은 같이 사라져요`);
  if (plan.sourceLeft === 0) lines.push(`"${plan.from.name}"에는 참가가 하나도 남지 않아요. 브랜드는 지우지 않아요`);
  return lines;
}

/** 옮긴 뒤 change_log에 남길 줄. 저장소 두 벌(supabase, mock)이 같은 모양으로 남기게 여기 둔다. */
export function moveChangeEntries(
  plan: MovePlan,
  done: { exhibitorId: string; participantId: string },
  audit: AuditContext,
): ChangeEntry[] {
  const toName = "new" in plan.target ? plan.target.new.name : plan.target.name;
  const base = {
    entity: "exhibition_participant" as const,
    scopeId: plan.exhibitionId,
    source: audit.source,
    actor: audit.actor ?? null,
    reason: audit.reason ?? `참가 옮기기: ${plan.from.name} → ${toName}`,
  };
  const out: ChangeEntry[] = [];
  if ("new" in plan.target)
    out.push({
      ...base,
      entity: "exhibitor",
      entityId: done.exhibitorId,
      fieldDiffs: {
        canonicalName: { before: null, after: plan.target.new.name },
        ...(plan.target.new.instagramUrl ? { instagramUrl: { before: null, after: plan.target.new.instagramUrl } } : {}),
        ...(plan.target.new.websiteUrl ? { websiteUrl: { before: null, after: plan.target.new.websiteUrl } } : {}),
      },
    });
  const own = [...plan.boothIds, ...plan.keptBoothIds];
  if (plan.action === "reassign")
    out.push({ ...base, entityId: plan.participantId, fieldDiffs: { exhibitorId: { before: plan.from.exhibitorId, after: done.exhibitorId } } });
  else if (plan.action === "merge")
    out.push({
      ...base,
      entityId: plan.participantId,
      fieldDiffs: {
        exhibitorId: { before: plan.from.exhibitorId, after: null },
        boothIds: { before: own, after: [] },
        mergedInto: { before: null, after: done.participantId },
      },
    });
  else out.push({ ...base, entityId: plan.participantId, fieldDiffs: { boothIds: { before: own, after: plan.keptBoothIds } } });
  if (plan.action !== "reassign") {
    const before = plan.into?.boothIds ?? [];
    out.push({
      ...base,
      entityId: done.participantId,
      fieldDiffs: {
        ...(plan.into ? {} : { exhibitorId: { before: null, after: done.exhibitorId } }),
        boothIds: { before, after: [...before, ...plan.boothIds] },
      },
    });
  }
  return out;
}
