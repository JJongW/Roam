// 영업 건 규칙(0087): 6단계 표시 문구 가드, 되돌리기 계획, 기한, 조사.
import { describe, expect, it } from "vitest";
import { dueOn, planDealUndo, planDisclosure, planMove, planStatus, ro } from "./sales";
import type { SalesDeal } from "@/lib/types";

const T0 = "2026-12-08T01:00:00.000Z";
const deal = (over: Partial<SalesDeal> = {}): SalesDeal => ({
  id: "d1",
  exhibitorId: "ex1",
  counterpart: "브랜드",
  kind: "brand",
  product: "brand-article",
  tier: "pilot",
  exhibitionId: null,
  stage: "quote",
  stageEnteredAt: T0,
  status: "open",
  lostReason: null,
  disclosureCheckedAt: null,
  quotedKrw: null,
  nextDueOn: null,
  note: null,
  createdBy: null,
  updatedBy: null,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

describe("planMove", () => {
  it("표시 문구 확인이 없으면 6 제작 게재로 못 넘어간다", () => {
    const r = planMove(deal(), "production", T0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("표시 문구");
  });
  it("확인이 있으면 넘어가고 단계에 들어온 때를 새로 적는다", () => {
    const r = planMove(deal({ disclosureCheckedAt: T0 }), "production", "2026-12-09T00:00:00.000Z");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.patch).toEqual({ stage: "production", stageEnteredAt: "2026-12-09T00:00:00.000Z" });
      expect(r.diffs.stage).toEqual({ before: "quote", after: "production" });
      expect(r.reason).toBe("5 견적에서 6 제작 게재로");
    }
  });
  it("멈춘 건과 같은 단계는 옮기지 않는다", () => {
    expect(planMove(deal({ status: "paused" }), "terms", T0).ok).toBe(false);
    expect(planMove(deal(), "quote", T0).ok).toBe(false);
  });
});

describe("planStatus와 planDisclosure", () => {
  it("놓침은 이유가 있어야 한다", () => {
    expect(planStatus(deal(), "lost", " ").ok).toBe(false);
    const r = planStatus(deal(), "lost", "예산 없음");
    expect(r.ok && r.patch).toEqual({ status: "lost", lostReason: "예산 없음" });
  });
  it("6단계부터는 표시 문구 확인을 지울 수 없다", () => {
    expect(planDisclosure(deal({ stage: "production", disclosureCheckedAt: T0 }), false, T0).ok).toBe(false);
    expect(planDisclosure(deal({ disclosureCheckedAt: T0 }), false, T0).ok).toBe(true);
  });
});

describe("planDealUndo", () => {
  const moved = { stage: { before: "terms", after: "quote" }, stageEnteredAt: { before: "2026-12-01T00:00:00.000Z", after: T0 } };
  it("지금 값이 그 줄의 후면 전으로 돌린다", () => {
    const r = planDealUndo(deal(), moved);
    expect(r.ok && r.patch).toEqual({ stage: "terms", stageEnteredAt: "2026-12-01T00:00:00.000Z" });
  });
  it("그 뒤에 또 바뀌었으면 되돌리지 않는다", () => {
    expect(planDealUndo(deal({ stage: "production", disclosureCheckedAt: T0 }), moved).ok).toBe(false);
  });
  it("만든 기록은 되돌리지 않는다", () => {
    expect(planDealUndo(deal(), { created: { before: null, after: {} } }).ok).toBe(false);
  });
  it("되돌린 결과가 6단계에 표시 문구 확인 없이 남으면 막는다", () => {
    const r = planDealUndo(deal({ stage: "production", disclosureCheckedAt: T0 }), { disclosureCheckedAt: { before: null, after: T0 } });
    expect(r.ok).toBe(false);
  });
});

describe("dueOn과 ro", () => {
  it("사람이 적은 날이 먼저, 없으면 단계 기한(한국 날짜)", () => {
    expect(dueOn(deal({ nextDueOn: "2026-12-31" }))).toBe("2026-12-31");
    expect(dueOn(deal({ stage: "first-talk" }))).toBe("2026-12-11");
    expect(dueOn(deal({ stage: "terms" }))).toBeNull();
  });
  it("받침에 맞춰 로와 으로", () => {
    expect(ro("견적")).toBe("견적으로");
    expect(ro("첫 대화")).toBe("첫 대화로");
    expect(ro("결과 리포트")).toBe("결과 리포트로");
    expect(ro("팀원")).toBe("팀원으로");
  });
});
