import { describe, expect, it } from "vitest";
import type { ExhibitorGraph } from "@/lib/types";
import { describeMove, moveChangeEntries, planParticipationMove } from "./move";

// 2026-12-16 V.22: L28 "백상아" 부스가 빠뻬뜨히 아뜰리에의 V.22 참가로 붙었고, 백상아 브랜드엔 부스 없는 V.22 참가가 따로 있었다.
const graph = (): ExhibitorGraph => ({
  exhibitors: [
    { id: "exPap", canonicalName: "빠뻬뜨히 아뜰리에" },
    { id: "exBaek", canonicalName: "백상아" },
    { id: "exChoco", canonicalName: "쪼꼬지 패밀리" },
  ],
  participants: [
    { id: "ptPap21", exhibitorId: "exPap", exhibitionId: "v21", displayName: "빠뻬뜨히 아뜰리에" },
    { id: "ptPap22", exhibitorId: "exPap", exhibitionId: "v22", displayName: "백상아" },
    { id: "ptBaek21", exhibitorId: "exBaek", exhibitionId: "v21", displayName: "백상아" },
    { id: "ptBaek22", exhibitorId: "exBaek", exhibitionId: "v22", displayName: "백상아" },
    { id: "ptChoco22", exhibitorId: "exChoco", exhibitionId: "v22", displayName: "달리" },
  ],
  assignments: [
    { boothId: "G48", participantId: "ptPap21", role: "primary" },
    { boothId: "L28", participantId: "ptPap22", role: "primary" },
    { boothId: "D07", participantId: "ptBaek21", role: "primary" },
    { boothId: "M18", participantId: "ptChoco22", role: "primary" },
    { boothId: "K24", participantId: "ptChoco22", role: "primary" },
  ],
  candidates: [
    { boothId: null, participantId: "ptBaek22", exhibitorId: "exPap", status: "pending" },
    { boothId: null, participantId: "ptBaek22", exhibitorId: "exBaek", status: "approved" },
    { boothId: "L28", participantId: "ptPap22", exhibitorId: "exBaek", status: "pending" },
  ],
});
const label = (id: string) => id;

describe("planParticipationMove", () => {
  it("대상 브랜드에 같은 행사의 부스 없는 참가가 있으면 부스를 그리로 옮기고 이 참가는 지운다(merge)", () => {
    const r = planParticipationMove({ graph: graph(), participantId: "ptPap22", target: { exhibitorId: "exBaek" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.action).toBe("merge");
    expect(r.plan.boothIds).toEqual(["L28"]);
    expect(r.plan.into).toEqual({ participantId: "ptBaek22", displayName: "백상아", boothIds: [] });
    // 빠뻬뜨히에 이을지 묻던 후보는 반려로 닫는다. 지우는 참가의 후보는 같이 사라진다.
    expect(r.plan.closeCandidates).toEqual([{ participantId: "ptBaek22", exhibitorId: "exPap", status: "rejected" }]);
    expect(r.plan.droppedCandidates).toBe(1);
    expect(r.plan.sourceLeft).toBe(1);
    const lines = describeMove(r.plan, label);
    expect(lines[0]).toContain("이 참가의 부스(L28)를 그 참가로 옮기고");
    expect(lines.join("\n")).not.toMatch(/·|전시/);
  });

  it("대상 브랜드에 그 행사 참가가 없으면 참가의 주인만 바꾼다(reassign)", () => {
    const g = graph();
    g.participants = g.participants.filter((p) => p.id !== "ptBaek22");
    const r = planParticipationMove({ graph: g, participantId: "ptPap22", target: { exhibitorId: "exBaek" } });
    expect(r.ok && r.plan.action).toBe("reassign");
    // 옮긴 참가가 대상 브랜드에 이을지 묻던 후보는 이뤄졌으니 정리한다.
    expect(r.ok && r.plan.closeCandidates).toEqual([{ participantId: "ptPap22", exhibitorId: "exBaek", status: "superseded" }]);
  });

  it("부스 일부만 고르면 새 브랜드로 떼고 나머지는 남긴다(split)", () => {
    const r = planParticipationMove({
      graph: graph(),
      participantId: "ptChoco22",
      boothIds: ["K24"],
      target: { newBrand: { name: "아코, 아이콩", instagramUrl: "https://www.instagram.com/xas2ko" } },
      boothName: (id) => (id === "K24" ? "아코, 아이콩" : undefined),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.action).toBe("split");
    expect(r.plan.keptBoothIds).toEqual(["M18"]);
    expect(r.plan.newParticipantName).toBe("아코, 아이콩");
    expect(r.plan.sourceLeft).toBe(1);
  });

  it("막는 것: 같은 브랜드, 없는 브랜드, 남의 부스, 빈 고르기", () => {
    const g = graph();
    expect(planParticipationMove({ graph: g, participantId: "ptPap22", target: { exhibitorId: "exPap" } })).toMatchObject({ ok: false });
    expect(planParticipationMove({ graph: g, participantId: "ptPap22", target: { exhibitorId: "nope" } })).toMatchObject({ ok: false });
    expect(planParticipationMove({ graph: g, participantId: "ptPap22", boothIds: ["G48"], target: { exhibitorId: "exBaek" } })).toMatchObject({
      ok: false,
    });
    expect(planParticipationMove({ graph: g, participantId: "ptPap22", boothIds: [], target: { exhibitorId: "exBaek" } })).toMatchObject({ ok: false });
    expect(planParticipationMove({ graph: g, participantId: "nope", target: { exhibitorId: "exBaek" } })).toMatchObject({ ok: false });
  });

  it("이력은 지운 참가와 받은 참가 둘 다 남긴다", () => {
    const r = planParticipationMove({ graph: graph(), participantId: "ptPap22", target: { exhibitorId: "exBaek" } });
    if (!r.ok) throw new Error(r.message);
    const entries = moveChangeEntries(r.plan, { exhibitorId: "exBaek", participantId: "ptBaek22" }, { source: "admin", actor: "ted" });
    expect(entries.map((e) => [e.entity, e.entityId])).toEqual([
      ["exhibition_participant", "ptPap22"],
      ["exhibition_participant", "ptBaek22"],
    ]);
    expect(entries[1].fieldDiffs.boothIds).toEqual({ before: [], after: ["L28"] });
    expect(entries[0].reason).toBe("참가 옮기기: 빠뻬뜨히 아뜰리에 → 백상아");
  });
});
