import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getRepository } from "@/lib/repositories";
import { exhibitionInputSchema } from "@/lib/schemas";
import { existingExhibitors, planFromRepository } from "@/lib/exhibitor/service";
import { FLOORPLANS } from "@/lib/floorplans";
import { planBrandsFromRepository } from "./brands-apply";
import { previewBoothLinks } from "./booth-link-preview";
import { brandsFileSchema } from "./brands-schema";
import { intakeFileSchema } from "./schema";
import { planIntake } from "./plan";

vi.mock("@/lib/api/http", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/http")>()),
  getUserId: async () => null,
}));
import { POST as intake } from "@/app/api/admin/intake/route";

// 2026 공예트렌드페어를 운영과 같은 순서로 mock에서 끝까지 돌린다:
// 기존 브랜드 그래프 → 행사 행 → brands.v1 적용 → 부스(intake.v1) 적용과 부스 연결.
// 참가사 부스 306칸이 모두 brands.v1의 제 브랜드 하나에 붙고, 부스 단계에서 새 브랜드가 생기지 않는지 본다.
// 운영 쪽은 행사 행을 만든 뒤 `intake:dry-run -- <부스 파일> --after-brands <브랜드 파일>`로 같은 것을 본다.
const read = (p: string) => JSON.parse(readFileSync(join(process.cwd(), p), "utf8"));
const brands = brandsFileSchema.parse(read("data/brands/craft-trend-fair-2026.json"));
const booths = intakeFileSchema.parse(read("data/intake/craft-trend-fair-2026.json"));
const exhibitionRow = exhibitionInputSchema.parse(read("data/exhibitions/craft-trend-fair-2026.json"));

const post = async (body: unknown) => {
  const res = await intake(
    new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
  return (await res.json()) as { data: Record<string, unknown> };
};

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

describe("2026 공예트렌드페어 인입(mock)", () => {
  it("행사 행 뒤 부스 미리보기가 오류와 충돌 없이 318칸(참가사 306 + 행사 공간 12)을 새로 만든다", async () => {
    const repo = await getRepository();
    const ex = await repo.createExhibition(exhibitionRow);
    const plan = planIntake({
      file: booths,
      booths: await repo.listBoothsFull(ex.id),
      halls: await repo.listHalls(ex.id),
      categories: await repo.listCategories(ex.id),
      floorplanBooths: FLOORPLANS["craft-trend-fair-2026"].booths,
    });
    expect(plan.errors).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.creates).toHaveLength(318);
    expect(plan.newHalls).toEqual(["코엑스 A홀"]);
    expect(plan.newCategories.map((c) => c.slug).sort()).toEqual([
      "ctf26-fashion",
      "ctf26-furniture-light",
      "ctf26-gallery",
      "ctf26-living-office",
      "ctf26-mediator",
      "ctf26-object-deco",
      "ctf26-tableware",
      "ctf26-venue-space",
    ]);
  });

  it("참가사 부스마다 브랜드 하나에 붙고 부스 단계에서 새 브랜드가 생기지 않는다", async () => {
    const repo = await getRepository();
    const { plan: backfill } = await planFromRepository(repo);
    await repo.applyExhibitorPlan(backfill);
    const ex = await repo.createExhibition(exhibitionRow);

    const brandPreview = (await post({ file: brands })).data as {
      plan: { errors: unknown[]; brands: { keys: string[]; target: { existing?: string; new?: string } }[] };
    };
    expect(brandPreview.plan.errors).toEqual([]);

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
    const prefix = `brands.v1:${brands.exhibitionSlug}#`;
    const exhibitorOfKey = new Map<string, string>();
    for (const e of mid.exhibitors) for (const k of e.brandKeys ?? []) if (k.startsWith(prefix)) exhibitorOfKey.set(k.slice(prefix.length), e.id);
    for (const b of brandPreview.plan.brands) if (b.target.existing) for (const k of b.keys) exhibitorOfKey.set(k, b.target.existing);
    expect(exhibitorOfKey.size).toBe(brands.brands.length);
    const exhibitorsBefore = mid.exhibitors.length;

    const boothApplied = (await post({ file: booths, apply: true })).data as { applied: { failures: unknown[]; createdBooths: number } };
    expect(boothApplied.applied.failures).toEqual([]);
    expect(boothApplied.applied.createdBooths).toBe(318);

    const after = await repo.loadExhibitorGraph();
    const exhibitorCodes = new Set(booths.booths.filter((b) => b.kind === "exhibitor").map((b) => b.code));
    const created = (await repo.listBoothsFull(ex.id)).filter((b) => exhibitorCodes.has(b.code ?? ""));
    expect(created).toHaveLength(306);
    const participant = new Map(after.participants.map((p) => [p.id, p]));
    const keyOfName = new Map(brands.brands.map((b) => [b.name, b.key]));
    const wrong: string[] = [];
    for (const bt of created) {
      const mine = after.assignments.filter((a) => a.boothId === bt.id);
      const exhibitorIds = new Set(mine.map((a) => participant.get(a.participantId)!.exhibitorId));
      const expected = exhibitorOfKey.get(keyOfName.get(bt.name ?? "")!);
      if (exhibitorIds.size !== 1 || !exhibitorIds.has(expected!)) wrong.push(`${bt.code} ${bt.name}`);
    }
    expect(wrong).toEqual([]);
    expect(after.exhibitors.length).toBe(exhibitorsBefore);
    const mineParticipants = after.participants.filter((p) => p.exhibitionId === ex.id);
    expect(mineParticipants.length).toBe(mid.participants.filter((p) => p.exhibitionId === ex.id).length);
    console.log(
      `[craft-trend-fair-2026 mock] 부스 ${created.length}, 브랜드 ${new Set(exhibitorOfKey.values()).size}, 참가 ${mineParticipants.length}, 부스 단계 새 브랜드 ${after.exhibitors.length - exhibitorsBefore}`,
    );
  }, 120_000);
});
