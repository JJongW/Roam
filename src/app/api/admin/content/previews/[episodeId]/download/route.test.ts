// 승인된 장 내려받기: 11장 넘는 편, 지금 미리보기로 승인했을 때만 서명 주소를 준다. 아무것도 쓰지 않는다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardNewsEpisode } from "@/lib/types";
import type { CardNewsPreview } from "@/lib/card-news/approval";
import { createMemoryApprovalStore } from "@/lib/card-news/approval-store";

const h = vi.hoisted(() => ({
  episode: null as CardNewsEpisode | null,
  store: null as unknown as ReturnType<typeof createMemoryApprovalStore>,
}));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null };
});
vi.mock("@/lib/repositories", () => ({ getRepository: async () => ({ getCardNewsEpisode: async (id: string) => (h.episode?.id === id ? h.episode : null) }) }));
vi.mock("@/lib/card-news/approval-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/card-news/approval-store")>();
  return { ...mod, getCardNewsApprovalStore: () => h.store };
});

import { GET } from "./route";

const PLANNED = "2026-12-08T10:00:00Z";
const PREPARED = "2026-12-08T05:00:00.000Z";
const preview = (n: number, over: Partial<CardNewsPreview> = {}): CardNewsPreview => ({
  episodeId: "e1",
  slideUrls: Array.from({ length: n }, (_, i) => `newyear-store-2026-6/20261208T050000Z/${String(i + 1).padStart(2, "0")}.jpg`),
  caption: "캡션",
  preparedBy: null,
  preparedAt: PREPARED,
  slideSha256: Array.from({ length: n }, () => "a".repeat(64)),
  source: "publish-preview",
  gateResult: { checkedAt: PREPARED, noBrands: true, brands: [], problems: [] },
  ...over,
});
const get = () => GET(new Request("http://localhost/api/admin/content/previews/e1/download"), { params: Promise.resolve({ episodeId: "e1" }) });
const approve = () =>
  h.store.addApproval({ episodeId: "e1", approvedBy: "ted@roam.kr", plannedAt: PLANNED, slideCount: 16, captionSha256: "0".repeat(64), previewPreparedAt: PREPARED });

beforeEach(() => {
  h.episode = {
    id: "e1",
    exhibitionId: "f1",
    no: 6,
    title: "새해 도서전 2",
    status: "scheduled",
    slideCount: 16,
    plannedAt: PLANNED,
    postedAt: null,
    permalink: null,
    mediaId: null,
    exportDir: null,
    note: null,
    brands: [],
    createdAt: "x",
    updatedAt: "x",
  };
  h.store = createMemoryApprovalStore({ previews: [preview(16)] });
});

describe("GET /api/admin/content/previews/[episodeId]/download", () => {
  it("승인한 16장과 캡션을 내려받기 서명 주소로 준다", async () => {
    await approve();
    const res = await get();
    expect(res.status).toBe(200);
    const { files } = (await res.json()).data;
    expect(files).toHaveLength(17);
    expect(files[0]).toEqual({ name: "01.jpg", url: "signed:dl:newyear-store-2026-6/20261208T050000Z/01.jpg" });
    expect(files.at(-1).name).toBe("caption.txt");
  });

  it("게시하고 7일 지나 장을 정리한 편이면 서명 주소를 만들지 않고 거절", async () => {
    await approve();
    h.episode = { ...h.episode!, status: "posted", postedAt: "2026-11-01T10:00:00Z" };
    const res = await get();
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("게시 뒤 정리한 장이에요");
  });

  it("승인 전이면 거절", async () => {
    const res = await get();
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("승인한 뒤에");
  });

  it("승인 뒤 미리보기를 다시 만들었으면 거절", async () => {
    await approve();
    await h.store.savePreview(preview(16, { preparedAt: "2026-12-08T06:00:00.000Z" }));
    expect((await get()).status).toBe(409);
  });

  it("10장까지인 편은 내려받지 않는다", async () => {
    h.store = createMemoryApprovalStore({ previews: [preview(10)] });
    await approve();
    expect((await get()).status).toBe(409);
  });

  it("게시 방법이 웹 예약이나 앱에서 직접이면 10장 이하여도 준다(0110)", async () => {
    h.store = createMemoryApprovalStore({ previews: [preview(10)] });
    h.episode = { ...h.episode!, slideCount: 10, publishVia: "web_schedule" };
    await approve();
    expect((await get()).status).toBe(200);
    h.episode = { ...h.episode!, publishVia: "ig_publish" };
    expect((await get()).status).toBe(409);
  });

  it("장 수 기록이 미리보기와 달라지면 승인이 풀려 내려받지 않는다", async () => {
    await approve();
    h.episode = { ...h.episode!, slideCount: 17 };
    expect((await get()).status).toBe(409);
  });

  it("버킷이 없어 서명에 실패해도 500이 아니라 이유를 준다", async () => {
    h.store = createMemoryApprovalStore({ previews: [preview(16)], signError: "Bucket not found" });
    await approve();
    const res = await get();
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("card-preview");
  });
});
