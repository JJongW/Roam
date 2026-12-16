/**
 * 부스 인입 뒤 부스 연결(lib/exhibitor/plan.ts) 미리보기 — 순수. 아직 적용하지 않은 brands.v1 계획을 얹어 볼 수 있다.
 *
 * 부스 미리보기(planIntake)는 부스 칸만 보여 주고, 어느 브랜드에 붙는지는 적용 뒤 planFromRepository가 정한다.
 * 브랜드 먼저 인입(brands.v1)과 부스 인입을 차례로 올릴 때, 브랜드를 올리기 전에 "부스마다 어느 브랜드로 가는지,
 * 부스 단계에서 새 브랜드가 생기는지"를 보려고 둔다. 브랜드 계획을 적용한 것처럼 새 브랜드와 참가 사실을 메모리에
 * 얹고, 파일의 부스를 새 부스로 넣어 같은 planExhibitorLinks를 돌린다. 운영 DB에는 쓰지 않는다.
 */
import { brandKeyIdentity, identityKeys } from "@/lib/exhibitor/identity";
import { planExhibitorLinks, type ExistingExhibitor, type PlanParticipant, type Ref } from "@/lib/exhibitor/plan";
import type { BrandsPlan } from "./brands-plan";
import type { IntakeBooth } from "./schema";

export interface BoothLinkPreviewInput {
  exhibitionId: string;
  /** service.ts existingExhibitors(graph, booths)와 같은 값. */
  existing: ExistingExhibitor[];
  /** 지금 운영의 참가 사실(hasBooth 포함). */
  participants: PlanParticipant[];
  /** 아직 적용하지 않은 brands.v1 계획. 없으면 지금 운영 그대로 본다. */
  brandsPlan?: BrandsPlan;
  booths: IntakeBooth[];
}

export interface BoothLinkPreview {
  /** 부스 → 브랜드. 기존 브랜드 id, 브랜드 계획이 만들 새 브랜드 키(`new:…`), 부스 단계 새 브랜드(`booth-new:…`). */
  booths: { code: string; name: string; exhibitor: string }[];
  /** 부스 단계에서 새로 생길 브랜드. 0이어야 브랜드 파일과 부스 파일이 맞는다. */
  newBrands: { code: string; name: string }[];
}

export function previewBoothLinks(input: BoothLinkPreviewInput): BoothLinkPreview {
  const existing = [...input.existing];
  const participants = [...input.participants];
  const refId = (r: Ref) => ("existing" in r ? r.existing : r.new);
  const ep = input.brandsPlan?.exhibitorPlan;
  if (ep) {
    // 브랜드 계획을 적용한 것처럼: 새 브랜드는 링크와 파일 키(brandKeys)를 신원 키로, 참가 사실은 부스 없이.
    for (const e of ep.exhibitors) {
      const brandKeys = ((e.metadata?.brandKeys as string[] | undefined) ?? []).map(brandKeyIdentity);
      existing.push({ id: e.key, keys: [...identityKeys(e), ...brandKeys], names: [e.canonicalName, ...(e.aliases ?? [])] });
    }
    for (const p of ep.participants)
      participants.push({
        id: p.key,
        exhibitorId: refId(p.exhibitorRef),
        exhibitionId: p.exhibitionId,
        displayName: p.displayName,
        aliases: p.aliases,
        hasBooth: false,
      });
  }
  const exhibitorOfParticipant = new Map(participants.map((p) => [p.id, p.exhibitorId]));

  const boothId = (code: string) => `booth:${code}`;
  const plan = planExhibitorLinks({
    booths: input.booths.map((b) => ({
      id: boothId(b.code),
      exhibitionId: input.exhibitionId,
      name: b.name ?? b.code,
      aliases: b.aliases,
      kind: b.kind,
      instagramUrl: b.instagramUrl,
      websiteUrl: b.websiteUrl,
    })),
    exhibitors: existing,
    participants,
  });

  const newParticipant = new Map(plan.participants.map((p) => [p.key, p.exhibitorRef]));
  const out: BoothLinkPreview = { booths: [], newBrands: [] };
  for (const b of input.booths) {
    const a = plan.assignments.find((x) => x.boothId === boothId(b.code));
    if (!a) continue; // 시설 부스
    const name = b.name ?? b.code;
    let exhibitor: string;
    if ("existing" in a.participantRef) exhibitor = exhibitorOfParticipant.get(a.participantRef.existing)!;
    else {
      const ref = newParticipant.get(a.participantRef.new)!;
      exhibitor = "new" in ref ? `booth-${ref.new}` : ref.existing;
      if ("new" in ref) out.newBrands.push({ code: b.code, name });
    }
    out.booths.push({ code: b.code, name, exhibitor });
  }
  return out;
}
