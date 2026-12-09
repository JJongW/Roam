// 행사 서비스 노출 문(0101, Ted 12-09)의 저장소 계약. 기본 읽기는 올린 행사만, 관리자만 includeUnpublished로 다 본다.
import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "./repository";
import { isExhibitionPublished } from "@/lib/exhibition/publish";
import type { ExhibitionInput } from "@/lib/schemas";

const fairInput = (slug: string): ExhibitionInput => ({
  slug,
  name: `${slug} 페어`,
  venue: "코엑스",
  description: "",
  startDate: "2027-01-10",
  endDate: "2027-01-12",
  mapWidth: 1000,
  mapHeight: 700,
  tips: {},
});

describe("행사 서비스 노출(0101)", () => {
  let repo: MockRepository;
  beforeEach(() => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    repo = new MockRepository();
  });

  it("새 행사는 안 올린 채로 생기고, 기본 목록과 상세엔 없고 관리자 읽기에만 있다", async () => {
    const ex = await repo.createExhibition(fairInput("momsholic-baby-2027-01"));
    expect(ex.publishedAt).toBeNull();
    expect((await repo.listExhibitions({ limit: 500 })).data.map((e) => e.id)).not.toContain(ex.id);
    expect((await repo.listExhibitions({ limit: 500, includeUnpublished: true })).data.map((e) => e.id)).toContain(ex.id);
    expect(await repo.getExhibition(ex.slug)).toBeNull();
    expect((await repo.getExhibition(ex.slug, { includeUnpublished: true }))?.exhibition.id).toBe(ex.id);
    // 주소 풀이는 그대로 준다(인입, 카드뉴스가 쓴다). 방문객 경로는 open-gate가 막는다.
    expect(await repo.getExhibitionIdBySlug(ex.slug)).toBe(ex.id);
    expect((await repo.publishedExhibitionIds([ex.id])).has(ex.id)).toBe(false);
  });

  it("칸이 없는 행사(0101 전, 시드)는 예전처럼 보인다", async () => {
    const seeded = (await repo.listExhibitions({ limit: 500 })).data;
    expect(seeded.length).toBeGreaterThan(0);
    for (const e of seeded) expect(e.publishedAt).toBeUndefined();
    expect(isExhibitionPublished({})).toBe(true);
    expect(isExhibitionPublished({ publishedAt: null })).toBe(false);
  });

  it("지도에 부스가 놓였어도 안 올렸으면 열 수 없다(openExhibitionIds)", async () => {
    const sif = (await repo.getExhibition("sif-2026"))!.exhibition;
    expect((await repo.openExhibitionIds([sif.id])).has(sif.id)).toBe(true);
    await repo.setExhibitionPublished(sif.id, false, "ted@example.com");
    expect((await repo.openExhibitionIds([sif.id])).has(sif.id)).toBe(false);
    expect(await repo.getExhibition("sif-2026")).toBeNull();
  });

  it("올리고 내리면 상태가 바뀌고, 같은 쪽으로 다시 누르면 그대로다", async () => {
    const ex = await repo.createExhibition(fairInput("housing-brand-fair-2027"));
    const up = await repo.setExhibitionPublished(ex.id, true, "ted@example.com");
    expect(up?.before.publishedAt).toBeNull();
    expect(up?.after.publishedAt).toEqual(expect.any(String));
    expect(up?.after.publishedBy).toBe("ted@example.com");
    expect((await repo.listExhibitions({ limit: 500 })).data.map((e) => e.id)).toContain(ex.id);
    const again = await repo.setExhibitionPublished(ex.id, true, "ted@example.com");
    expect(again?.after.publishedAt).toBe(up?.after.publishedAt);
    const down = await repo.setExhibitionPublished(ex.id, false, "ted@example.com");
    expect(down?.after.publishedAt).toBeNull();
    expect(await repo.setExhibitionPublished("exh_none", true, "ted@example.com")).toBeNull();
    const states = await repo.listExhibitionPublishStates();
    expect(states?.find((s) => s.id === ex.id)).toMatchObject({ publishedAt: null, publishedBy: "ted@example.com" });
  });

  it("다가오는 참가(마이 하트, 다음 박람회, 오래 쉰 뒤 홈)는 안 올린 행사를 빼고, 부스 화면의 다른 회차도 뺀다", async () => {
    const ex = await repo.createExhibition(fairInput("k-illustration-fair-seoul-2027"));
    const st = (globalThis as unknown as {
      __roamStore: { exhibitorGraph: { exhibitors: { id: string; canonicalName: string }[]; participants: { id: string; exhibitorId: string; exhibitionId: string; displayName: string; createdAt?: string }[]; assignments: { boothId: string; participantId: string; role: string }[] } };
    }).__roamStore;
    const g = st.exhibitorGraph;
    const sifBooth = (await repo.listBooths("sif-2026", { limit: 1 })).data[0];
    g.exhibitors.push({ id: "ex_gate", canonicalName: "문지기상점" });
    g.participants.push({ id: "pt_gate_sif", exhibitorId: "ex_gate", exhibitionId: sifBooth.exhibitionId, displayName: "문지기상점" });
    g.assignments.push({ boothId: sifBooth.id, participantId: "pt_gate_sif", role: "primary" });
    g.participants.push({ id: "pt_gate_new", exhibitorId: "ex_gate", exhibitionId: ex.id, displayName: "문지기상점", createdAt: "2026-12-09T00:00:00.000Z" });
    const otherBooth = await repo.createBooth({ ...sifBooth, exhibitionId: ex.id, code: "Z9", name: "문지기상점", longDescription: "" } as unknown as Parameters<typeof repo.createBooth>[0]);
    g.assignments.push({ boothId: otherBooth.id, participantId: "pt_gate_new", role: "primary" });

    expect((await repo.listUpcomingParticipations(["ex_gate"], "2026-12-09")).map((u) => u.exhibition.id)).not.toContain(ex.id);
    expect((await repo.listParticipationsCreatedSince("2026-12-01T00:00:00.000Z", "2026-12-09")).map((p) => p.exhibition.id)).not.toContain(ex.id);
    expect(await repo.boothAppearances(sifBooth.id)).toEqual([]);

    await repo.setExhibitionPublished(ex.id, true, "ted@example.com");
    expect((await repo.listUpcomingParticipations(["ex_gate"], "2026-12-09")).map((u) => u.exhibition.id)).toContain(ex.id);
    expect((await repo.boothAppearances(sifBooth.id)).map((a) => a.boothId)).toEqual([otherBooth.id]);
  });

  it("피드 근거(exhibitorHistory)의 지난 회차에 안 올린 행사 이름이 나오지 않는다", async () => {
    await repo.listExhibitions(); // 저장소(메모리)를 먼저 깨운다
    const st = (globalThis as unknown as {
      __roamStore: { exhibitorGraph: { exhibitors: { id: string; canonicalName: string }[]; participants: { id: string; exhibitorId: string; exhibitionId: string; displayName: string }[]; assignments: { boothId: string; participantId: string; role: string }[] } };
    }).__roamStore;
    const g = st.exhibitorGraph;
    const sif = (await repo.getExhibition("sif-2026"))!.exhibition;
    const sifBooth = (await repo.listBooths("sif-2026", { limit: 1 })).data[0];
    // sif보다 먼저 열린, 안 올린 행사
    const past = await repo.createExhibition({ ...fairInput("seoul-illustration-fair-v22"), name: "숨은 지난 페어", startDate: "2025-01-01", endDate: "2025-01-03" });
    g.exhibitors.push({ id: "ex_hist", canonicalName: "기억상점" });
    g.participants.push({ id: "pt_hist_sif", exhibitorId: "ex_hist", exhibitionId: sif.id, displayName: "기억상점" });
    g.assignments.push({ boothId: sifBooth.id, participantId: "pt_hist_sif", role: "primary" });
    g.participants.push({ id: "pt_hist_past", exhibitorId: "ex_hist", exhibitionId: past.id, displayName: "기억상점" });

    const hidden = await repo.exhibitorHistory(sif.id, null);
    expect(JSON.stringify(hidden)).not.toContain("숨은 지난 페어");
    expect(hidden[sifBooth.id]).toBeUndefined();

    await repo.setExhibitionPublished(past.id, true, "ted@example.com");
    expect((await repo.exhibitorHistory(sif.id, null))[sifBooth.id]?.past?.exhibition).toBe("숨은 지난 페어");
  });

  it("내 노트(context)는 본문을 두고 안 올린 행사의 부스, 행사, 브랜드만 뺀다", async () => {
    const user = await repo.createUser("노트");
    const booth = (await repo.listBooths("sif-2026", { limit: 1 })).data[0];
    await repo.upsertNote(user.id, booth.id, { memo: "다시 볼 곳" } as Parameters<typeof repo.upsertNote>[2], undefined);
    const sifId = (await repo.getExhibitionIdBySlug("sif-2026"))!;
    await repo.setExhibitionPublished(sifId, false, "ted@example.com");
    const [n] = await repo.listNotesWithContext(user.id);
    expect(n.memo).toBe("다시 볼 곳");
    expect(n).toMatchObject({ booth: null, exhibition: null, brand: null });
    await repo.setExhibitionPublished(sifId, true, "ted@example.com");
    expect((await repo.listNotesWithContext(user.id))[0].exhibition?.slug).toBe("sif-2026");
  });
});

