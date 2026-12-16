// 큰 파일 적용이 함수 시간 상한에 끊기던 문제(2026-12-16, 부스 318곳 중 208곳에서 멈춤).
// 적용은 예산이 다 되면 새 묶음을 시작하지 않고 남은 수를 돌려주고, 같은 파일로 다시 부르면 남은 것만 쓴다.
// mock은 저장소 행동을 흉내 내지 않는다(CLAUDE.md). 여기서는 나눠 쓰기와 이어 쓰기의 모양만 고정한다.
import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { applyIntakePlan } from "./apply-booths";
import { applyBrandsPlan, planBrandsFromRepository } from "./brands-apply";
import { APPLY_CHUNK, budgetUntil, INTAKE_MAX_DURATION_S, type ApplyBudget } from "./apply-budget";
import { planIntake } from "./plan";
import type { BrandsFile } from "./brands-schema";
import type { IntakeFile } from "./schema";
import { maxDuration } from "@/app/api/admin/intake/route";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

/** 늘 다 쓴 예산 — 부를 때마다 묶음 하나만 쓴다. */
const SPENT: ApplyBudget = { exhausted: () => true };
const audit = { source: "intake", actor: null, reason: "나눠 쓰기 테스트" };

describe("시간 예산", () => {
  it("정한 때가 지나면 다 썼다고 한다", () => {
    let t = 0;
    const b = budgetUntil(100, () => t);
    expect(b.exhausted()).toBe(false);
    t = 100;
    expect(b.exhausted()).toBe(true);
  });

  it("라우트 maxDuration이 예산 상수와 같다", () => {
    expect(maxDuration).toBe(INTAKE_MAX_DURATION_S);
  });
});

describe("부스 인입 나눠 쓰기", () => {
  const N = APPLY_CHUNK * 2 + 50;

  async function setup() {
    const repo = new MockRepository();
    await repo.createExhibition({
      slug: "chunk-fair",
      name: "나눠 쓰기 박람회",
      venue: "코엑스",
      description: "",
      startDate: "2099-11-05",
      endDate: "2099-11-08",
      mapWidth: 1000,
      mapHeight: 1000,
      tips: {},
    } as Parameters<typeof repo.createExhibition>[0]);
    const exhibitionId = (await repo.getExhibitionIdBySlug("chunk-fair"))!;
    const file = {
      version: 1,
      exhibitionSlug: "chunk-fair",
      booths: Array.from({ length: N }, (_, i) => ({
        code: `C${String(i).padStart(3, "0")}`,
        name: `부스 ${i}`,
        hall: "A홀",
        category: "기타",
        categorySlug: "cf-etc",
        enrichment: { summary: `요약 ${i}` },
      })),
    } as unknown as IntakeFile;
    const replan = async () =>
      planIntake({
        file,
        booths: await repo.listBoothsFull(exhibitionId),
        halls: await repo.listHalls(exhibitionId),
        categories: await repo.listCategories(),
        floorplanBooths: [],
        overwrite: false,
      });
    return { repo, exhibitionId, replan };
  }

  it("예산이 다 되면 묶음 하나만 쓰고 남은 수를 돌려준다. 다시 부르면 남은 것만 써서 끝난다", async () => {
    const { repo, exhibitionId, replan } = await setup();
    const first = await replan();
    expect(first.creates).toHaveLength(N);

    const r1 = await applyIntakePlan(repo, exhibitionId, first, audit, SPENT);
    expect(r1).toMatchObject({ createdBooths: APPLY_CHUNK, remaining: N - APPLY_CHUNK, failures: [] });

    let total = r1.createdBooths;
    let rounds = 1;
    for (;;) {
      const r = await applyIntakePlan(repo, exhibitionId, await replan(), audit, SPENT);
      total += r.createdBooths;
      rounds += 1;
      if (r.remaining === 0) break;
    }
    expect(total).toBe(N);
    expect(rounds).toBe(3);
    expect(await repo.listBoothsFull(exhibitionId)).toHaveLength(N);
    expect((await replan()).creates).toHaveLength(0);

    // 저작 정보와 그 이력은 부스마다 한 번씩(이어 써도 두 번 남지 않는다).
    const changes = await repo.listChanges({ entity: "booth_enrichment", scopeId: exhibitionId, limit: 10_000 });
    expect(changes).toHaveLength(N);
    expect(new Set(changes.map((c) => c.entityId)).size).toBe(N);
    const one = (await repo.listBoothsFull(exhibitionId)).find((b) => b.code === "C007")!;
    expect(one.enrichment?.summary).toBe("요약 7");
  });

  it("예산이 남아 있으면 한 번에 다 쓴다", async () => {
    const { repo, exhibitionId, replan } = await setup();
    const r = await applyIntakePlan(repo, exhibitionId, await replan(), audit);
    expect(r).toMatchObject({ createdBooths: N, remaining: 0, failures: [] });
  });

  it("묶음이 실패하면 한 곳씩 다시 넣어 실패한 부스만 가린다", async () => {
    const { repo, exhibitionId, replan } = await setup();
    const plan = await replan();
    const origOne = repo.createBooth.bind(repo);
    repo.createBooths = async () => {
      throw new Error("묶음 실패");
    };
    repo.createBooth = async (input) => {
      if (input.code === "C003") throw new Error("코드 겹침");
      return origOne(input);
    };
    const r = await applyIntakePlan(repo, exhibitionId, plan, audit);
    expect(r.createdBooths).toBe(N - 1);
    expect(r.failures).toEqual([{ code: "C003", message: "코드 겹침" }]);
  });
});

describe("브랜드 인입 나눠 쓰기", () => {
  const N = APPLY_CHUNK + 30;
  const file = {
    version: "brands.v1",
    exhibitionSlug: "house-archive-2026",
    source: { url: "https://fair.example/brands", collectedAt: "2026-12-16" },
    brands: Array.from({ length: N }, (_, i) => ({
      key: `cb${i}`,
      name: `나눠쓰기공방${i}`,
      intro: { text: `소개 ${i}`, status: "collected", source: `https://fair.example/cb${i}` },
    })),
  } as BrandsFile;

  async function planOk(repo: MockRepository) {
    const r = await planBrandsFromRepository(repo, file);
    if (!r.ok) throw new Error(r.message);
    return r.plan;
  }

  it("칸은 예산 안에서 묶음으로 쓰고 남은 칸 수를 돌려준다. 다시 적용하면 남은 칸만 쓴다", async () => {
    const repo = new MockRepository();
    const plan1 = await planOk(repo);
    expect(plan1.summary.fieldsToFill).toBe(N);

    const r1 = await applyBrandsPlan(repo, plan1, audit, SPENT);
    // 브랜드와 참가 사실은 예산과 상관없이 이번에 다 만든다.
    expect(r1).toMatchObject({
      createdBrands: N,
      createdParticipants: N,
      filledFields: APPLY_CHUNK,
      remainingFields: N - APPLY_CHUNK,
    });

    const plan2 = await planOk(repo);
    expect(plan2.summary).toMatchObject({ newBrands: 0, participantsToCreate: 0, fieldsToFill: N - APPLY_CHUNK });
    const r2 = await applyBrandsPlan(repo, plan2, audit, SPENT);
    expect(r2).toMatchObject({ createdBrands: 0, filledFields: N - APPLY_CHUNK, remainingFields: 0, failures: [] });

    expect((await planOk(repo)).summary.fieldsToFill).toBe(0);

    const changes = (await repo.listChanges({ limit: 10_000 })).filter((c) => c.source === "intake");
    const count = (entity: string) => changes.filter((c) => c.entity === entity).length;
    expect(count("exhibitor")).toBe(N);
    expect(count("exhibition_participant")).toBe(N);
    expect(count("brand_profile_field")).toBe(N);
  });

  it("칸 묶음이 실패하면 한 칸씩 다시 써서 실패한 칸만 가린다", async () => {
    const repo = new MockRepository();
    const plan = await planOk(repo);
    const origOne = repo.upsertProfileField.bind(repo);
    repo.upsertProfileFields = async () => {
      throw new Error("묶음 실패");
    };
    let n = 0;
    repo.upsertProfileField = async (input) => {
      if (n++ === 5) throw new Error("칸 실패");
      return origOne(input);
    };
    const r = await applyBrandsPlan(repo, plan, audit);
    expect(r.filledFields).toBe(N - 1);
    expect(r.failures).toEqual([{ key: "cb5", message: "intro: 칸 실패" }]);
    expect(r.remainingFields).toBe(0);
  });
});
