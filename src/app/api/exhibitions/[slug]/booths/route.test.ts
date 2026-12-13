// 부스 목록 응답에 브랜드 이름(exhibitorName)이 붙는지 본다(2026-12-13, Roam-ios #323 로그인 전 하트 브랜드 이름).
// 키를 더하기만 하므로 기존 필드는 저장소가 준 그대로여야 한다(옛 iOS 빌드 호환).
import { beforeEach, describe, expect, it } from "vitest";
import { getRepository } from "@/lib/repositories";
import type { ExhibitorGraph } from "@/lib/types";
import { GET } from "./route";

const SLUG = "sif-2026";
const ctx = { params: Promise.resolve({ slug: SLUG }) };
const graph = () =>
  (globalThis as unknown as { __roamStore: { exhibitorGraph: ExhibitorGraph } }).__roamStore.exhibitorGraph;

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  await (await getRepository()).listExhibitions(); // 스토어 초기화
});

describe("GET /api/exhibitions/[slug]/booths", () => {
  it("대표 브랜드가 있는 부스에 exhibitorId와 exhibitorName을 더하고, 기존 필드는 그대로 둔다", async () => {
    const repo = await getRepository();
    const exhibitionId = (await repo.getExhibitionIdBySlug(SLUG))!;
    const before = (await repo.listBooths(SLUG, { limit: 20 })).data;
    const [linked, other] = before.filter((b) => !graph().assignments.some((a) => a.boothId === b.id));
    const g = graph();
    g.exhibitors.push({ id: "ex-test", canonicalName: "꽃잠" });
    g.participants.push({ id: "pt-test", exhibitorId: "ex-test", exhibitionId, displayName: "꽃잠 부스" });
    g.assignments.push({ boothId: linked.id, participantId: "pt-test", role: "primary" });

    const res = await GET(new Request(`http://localhost/api/exhibitions/${SLUG}/booths?limit=20`), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    const rows = body.data.data as Record<string, unknown>[];

    const got = rows.find((b) => b.id === linked.id)!;
    expect(got).toMatchObject({ exhibitorId: "ex-test", participantId: "pt-test", exhibitorName: "꽃잠" });
    const plain = JSON.parse(JSON.stringify(linked)) as Record<string, unknown>;
    for (const [k, v] of Object.entries(plain)) {
      if (k === "images") continue; // 브랜드 허락 사진이 앞에 붙을 수 있는 칸(lib/brands/booth-photos.ts)
      expect(got[k]).toEqual(v);
    }

    const none = rows.find((b) => b.id === other.id)!;
    expect(none).not.toHaveProperty("exhibitorId");
    expect(none).not.toHaveProperty("exhibitorName");
  });
});
