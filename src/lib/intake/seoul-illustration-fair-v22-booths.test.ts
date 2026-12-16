import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getRepository } from "@/lib/repositories";
import { exhibitionInputSchema } from "@/lib/schemas";
import { existingExhibitors, planFromRepository } from "@/lib/exhibitor/service";
import { planBrandsFromRepository } from "./brands-apply";
import { previewBoothLinks } from "./booth-link-preview";
import { brandsFileSchema } from "./brands-schema";
import { intakeFileSchema } from "./schema";

vi.mock("@/lib/api/http", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/http")>()),
  getUserId: async () => null,
}));
import { POST as intake } from "@/app/api/admin/intake/route";

// 서울일러스트레이션페어 V.22를 운영과 같은 순서로 mock에서 끝까지 돌린다:
// V.21 브랜드 그래프 → 행사 행 → brands.v1 적용 → 부스(intake.v1) 적용과 부스 연결.
// 965부스가 모두 brands.v1의 제 브랜드 하나에 붙고, 부스 단계에서 새 브랜드가 생기지 않는지 본다.
const read = (p: string) => JSON.parse(readFileSync(join(process.cwd(), p), "utf8"));
// exhibitorId는 운영 브랜드 id라 mock엔 없다. mock에선 빼고 링크로 잇는다(운영 쪽은 intake:dry-run --after-brands로 본다).
const brands = (() => {
  const f = brandsFileSchema.parse(read("data/brands/seoul-illustration-fair-v22.json"));
  return { ...f, brands: f.brands.map((b) => ({ ...b, exhibitorId: undefined })) };
})();
const booths = intakeFileSchema.parse(read("data/intake/seoul-illustration-fair-v22.json"));
const exhibitionRow = exhibitionInputSchema.parse(read("data/exhibitions/seoul-illustration-fair-v22.json"));

// 같은 이름 두 팀은 오크레오 계정 id(키 끝)로 가른다(12-15 명단의 ocreo_user_id).
const SAME_NAME: Record<string, string> = {
  F14: "sif22-결-683bf84e33b79d8977e20d73",
  K46: "sif22-결-683bf84e33b79d8977e20da5",
  K36: "sif22-이륙-683bf85f33b79d8977e22ccd",
  L15: "sif22-이륙-687f887f699a25e18dfd2951",
};

const post = async (body: unknown) => {
  const res = await intake(
    new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
  return (await res.json()) as { data: Record<string, unknown> };
};

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

describe("서울일러스트레이션페어 V.22 브랜드 뒤 부스(mock)", () => {
  it("brands.v1 965곳과 부스 965칸이 일대일이다", () => {
    expect(brands.brands).toHaveLength(965);
    const byName = new Map<string, number>();
    for (const b of brands.brands) byName.set(b.name, (byName.get(b.name) ?? 0) + 1);
    for (const bt of booths.booths) {
      if (SAME_NAME[bt.code]) expect(brands.brands.some((b) => b.key === SAME_NAME[bt.code] && b.name === bt.name)).toBe(true);
      else expect([bt.code, byName.get(bt.name!)]).toEqual([bt.code, 1]);
    }
  });

  it("부스마다 브랜드 하나에 붙고 부스 단계에서 새 브랜드가 생기지 않는다", async () => {
    const repo = await getRepository();
    const { plan: backfill } = await planFromRepository(repo);
    await repo.applyExhibitorPlan(backfill);
    const ex = await repo.createExhibition(exhibitionRow);

    const brandPreview = (await post({ file: brands })).data as {
      plan: { errors: unknown[]; brands: { keys: string[]; target: { existing?: string; new?: string } }[] };
    };
    expect(brandPreview.plan.errors).toEqual([]);

    // 운영 미리보기(intake:dry-run --after-brands)와 같은 계산: 브랜드를 올리기 전에 부스 연결을 본다.
    const planned = await planBrandsFromRepository(repo, brands);
    if (!planned.ok) throw new Error(planned.message);
    const g0 = await repo.loadExhibitorGraph();
    const exs = await repo.listExhibitions({ limit: 200, includeUnpublished: true });
    const allBooths = (await Promise.all(exs.data.map((e) => repo.listBoothsFull(e.id)))).flat();
    const withBooth = new Set(g0.assignments.filter((a) => a.role === "primary").map((a) => a.participantId));
    const preview = previewBoothLinks({
      exhibitionId: ex.id,
      existing: existingExhibitors(g0, allBooths),
      participants: g0.participants.map((p) => ({ ...p, hasBooth: withBooth.has(p.id) })),
      brandsPlan: planned.plan,
      booths: booths.booths,
    });
    expect(preview.newBrands).toEqual([]);
    const brandApplied = (await post({ file: brands, apply: true })).data as { applied: { failures: unknown[] } };
    expect(brandApplied.applied.failures).toEqual([]);

    const mid = await repo.loadExhibitorGraph();
    // 파일 키 → 브랜드 id. 새 브랜드는 brandKeys로, 기존 브랜드에 이은 곳은 미리보기의 target으로 찾는다.
    const prefix = `brands.v1:${brands.exhibitionSlug}#`;
    const exhibitorOfKey = new Map<string, string>();
    for (const e of mid.exhibitors) for (const k of e.brandKeys ?? []) if (k.startsWith(prefix)) exhibitorOfKey.set(k.slice(prefix.length), e.id);
    for (const b of brandPreview.plan.brands) if (b.target.existing) for (const k of b.keys) exhibitorOfKey.set(k, b.target.existing);
    expect(exhibitorOfKey.size).toBe(brands.brands.length);
    const exhibitorsBefore = mid.exhibitors.length;

    const boothApplied = (await post({ file: booths, apply: true })).data as { applied: { failures: unknown[]; createdBooths: number } };
    expect(boothApplied.applied.failures).toEqual([]);
    expect(boothApplied.applied.createdBooths).toBe(965);

    const after = await repo.loadExhibitorGraph();
    const created = await repo.listBoothsFull(ex.id);
    const participant = new Map(after.participants.map((p) => [p.id, p]));
    const keyOfName = new Map(brands.brands.map((b) => [b.name, b.key]));
    const wrong: string[] = [];
    for (const bt of created) {
      const mine = after.assignments.filter((a) => a.boothId === bt.id);
      const exhibitorIds = new Set(mine.map((a) => participant.get(a.participantId)!.exhibitorId));
      const expected = exhibitorOfKey.get(SAME_NAME[bt.code ?? ""] ?? keyOfName.get(bt.name ?? "")!);
      if (exhibitorIds.size !== 1 || !exhibitorIds.has(expected!)) wrong.push(`${bt.code} ${bt.name}`);
    }
    expect(wrong).toEqual([]);
    // 미리보기가 적용 결과와 같다(새 브랜드는 계획 키 → 실제 id로 바꿔 비교).
    const actualOfPlanned = new Map<string, string>();
    for (const b of brandPreview.plan.brands) if (b.target.new) actualOfPlanned.set(b.target.new, exhibitorOfKey.get(b.keys[0])!);
    const actualOfCode = new Map(
      created.map((bt) => {
        const a = after.assignments.find((x) => x.boothId === bt.id)!;
        return [bt.code, participant.get(a.participantId)!.exhibitorId];
      }),
    );
    expect(preview.booths.filter((p) => (actualOfPlanned.get(p.exhibitor) ?? p.exhibitor) !== actualOfCode.get(p.code))).toEqual([]);
    // 부스 단계에서 생긴 브랜드 0, 이 행사 참가 사실도 brands.v1이 만든 것 그대로다.
    expect(after.exhibitors.length).toBe(exhibitorsBefore);
    const mineParticipants = after.participants.filter((p) => p.exhibitionId === ex.id);
    expect(mineParticipants.length).toBe(mid.participants.filter((p) => p.exhibitionId === ex.id).length);
    console.log(
      `[seoul-illustration-fair-v22 mock 부스] 부스 ${created.length}, 브랜드 ${new Set(exhibitorOfKey.values()).size}, 참가 ${mineParticipants.length}, 부스 단계 새 브랜드 ${after.exhibitors.length - exhibitorsBefore}`,
    );
  }, 120_000);
});
