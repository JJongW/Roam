import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { ExhibitorGraph, ParticipantPermission, ProfileField } from "@/lib/types";
import { GET } from "./route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const graph = () =>
  (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;

// iOS 부스 상세 브랜드 줄(UI 19-A1)이 부스 이름 대신 브랜드 이름을 쓴다(2026-11-19).
describe("GET /api/booths/[id] 브랜드 이름", () => {
  const repo = new MockRepository();
  let boothId: string;

  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    boothId = (await repo.listBooths("sibf-2026")).data[0].id;
  });

  it("대표 배정이 있으면 exhibitorId와 함께 브랜드 이름을 싣는다", async () => {
    const g = graph();
    g.exhibitors.push({ id: "ex1", canonicalName: "꽃잠" });
    g.participants.push({ id: "pt1", exhibitorId: "ex1", exhibitionId: "e", displayName: "꽃잠 부스" });
    g.assignments.push({ boothId, participantId: "pt1", role: "primary" });
    const body = await (await GET(new Request("http://localhost"), ctx(boothId))).json();
    expect(body.data.booth).toMatchObject({ id: boothId, exhibitorId: "ex1", participantId: "pt1", exhibitorName: "꽃잠" });
  });

  it("배정이 없으면 브랜드 키를 싣지 않는다(옛 응답 모양 그대로)", async () => {
    const body = await (await GET(new Request("http://localhost"), ctx(boothId))).json();
    expect(body.data.booth).not.toHaveProperty("exhibitorId");
    expect(body.data.booth).not.toHaveProperty("exhibitorName");
  });
});

// 2026-12-04 Ted: 브랜드가 보내 준 소개와 사진 먼저. 응답 모양은 키 추가만(iOS 디코딩 그대로).
describe("GET /api/booths/[id] 브랜드가 보내 준 자료 먼저", () => {
  const repo = new MockRepository();
  let boothId: string;
  let exhibitionId: string;
  type Store = {
    exhibitorGraph: ExhibitorGraph;
    profileFields: ProfileField[];
    participantPermissions: ParticipantPermission[];
  };
  const store = () => (globalThis as unknown as { __roamStore: Store }).__roamStore;
  const field = (id: string, key: string, value: unknown, status: ProfileField["status"], sources: string[]): ProfileField => ({
    id,
    exhibitorId: "ex1",
    participantId: null,
    field: key,
    value,
    sources,
    status,
    verifiedAt: "",
    actor: null,
    createdAt: "",
    updatedAt: "",
  });

  beforeEach(async () => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
    const b = (await repo.listBooths("sibf-2026")).data[0];
    boothId = b.id;
    exhibitionId = b.exhibitionId;
    const g = graph();
    g.exhibitors.push({ id: "ex1", canonicalName: "꽃잠" });
    g.participants.push({ id: "pt1", exhibitorId: "ex1", exhibitionId, displayName: "꽃잠" });
    g.assignments.push({ boothId, participantId: "pt1", role: "primary" });
  });

  it("보낸 소개는 쓴 그대로 source brand_sent, 허락 사진은 images 앞에", async () => {
    const sent = "저희는 꽃을 그립니다.";
    store().profileFields.push(
      field("ex:ex1:intro", "intro", { original: sent, display: sent }, "artist_confirmed", ["brand-sent:instagram-dm/x/소개.md"]),
      field("ex:ex1:photos", "photos", [{ path: "https://cdn/brand-photos/k.jpg", scope: "보낸 사진" }], "reviewed", ["brand-sent:x"]),
    );
    store().participantPermissions.push({
      participantId: "pt1",
      exhibitionId,
      status: "granted",
      sentAt: null,
      reply: null,
      allowedUse: ["sent-photo"],
      photoSource: null,
      textSource: null,
      notes: null,
      checklist: {},
      updatedBy: null,
      createdAt: "",
      updatedAt: "",
    });
    const before = (await repo.getBoothDetail(boothId))!.booth.images;
    const body = await (await GET(new Request("http://localhost"), ctx(boothId))).json();
    expect(body.data.brandIntro).toMatchObject({ text: sent, source: "brand_sent", exhibitorId: "ex1" });
    expect(body.data.booth.images).toEqual(["https://cdn/brand-photos/k.jpg", ...before]);
    expect(body.data.booth.brandPhotoCount).toBe(1);
  });

  it("회차 허락이 없어도 브랜드 사진 먼저(Ted 12-08 기준: 서비스 사진은 허락과 상관없음)", async () => {
    store().profileFields.push(
      field("ex:ex1:photos", "photos", [{ path: "https://cdn/brand-photos/k.jpg", scope: "보낸 사진" }], "reviewed", ["brand-sent:x"]),
    );
    const before = (await repo.getBoothDetail(boothId))!.booth.images;
    const body = await (await GET(new Request("http://localhost"), ctx(boothId))).json();
    expect(body.data.booth.images).toEqual(["https://cdn/brand-photos/k.jpg", ...before]);
    expect(body.data.booth.brandPhotoCount).toBe(1);
  });

  it("사진 칸이 주최 측에서 모은 것(collected)이면 주최 측 사진 그대로, brandPhotoCount 키도 없다", async () => {
    store().profileFields.push(
      field("ex:ex1:photos", "photos", [{ path: "https://cdn/brand-photos/k.jpg", scope: "모은 사진" }], "collected", ["roam:booth/x"]),
    );
    const before = (await repo.getBoothDetail(boothId))!.booth.images;
    const body = await (await GET(new Request("http://localhost"), ctx(boothId))).json();
    expect(body.data.booth.images).toEqual(before);
    expect(body.data.booth).not.toHaveProperty("brandPhotoCount");
  });
});
