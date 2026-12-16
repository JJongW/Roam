/**
 * 부스 인입(intake.v1) 적용 — 저장소와 맞닿는 쪽. 계획은 plan.ts(순수)가 세운다.
 *
 * 부스 단위로 진행하고 실패한 것만 모아서 돌려준다. 900부스 중 3개 때문에 전부
 * 막히면 도구로서 쓸모가 없다. 홀과 분류는 부스보다 먼저 — 부스가 그 id를
 * 참조하므로 여기서 실패하면 그 이름을 쓰는 부스는 다 같이 실패한다.
 *
 * 새 부스는 묶음(APPLY_CHUNK)으로 한 번에 넣는다. 예전엔 부스 한 곳마다 쓰기 다섯 번(부스, 저작 정보
 * 읽기 둘, 이력, 저작 정보)을 차례로 기다려 318곳이 함수 시간 상한을 넘었다(2026-12-16, 208곳에서 멈춤).
 * 그래도 시간이 모자라면 예산(apply-budget.ts)이 다 된 뒤 새 묶음을 시작하지 않고 `remaining`을 돌려준다.
 */
import type { Repository } from "@/lib/repositories/types";
import type { AuditContext, ChangeEntry } from "@/lib/audit/diff";
import { diffFields } from "@/lib/audit/diff";
import { AUDIT_SPECS } from "@/lib/audit/entities";
import type { BoothInput } from "@/lib/schemas";
import type { IntakePlan } from "./plan";
import { chunks, NO_BUDGET, type ApplyBudget } from "./apply-budget";

export interface BoothsApplyResult {
  createdBooths: number;
  filledBooths: number;
  createdHalls: number;
  createdCategories: number;
  failures: { code: string; message: string }[];
  /** 시간 예산이 다 돼 이번에 시도하지 않은 부스 수(새로 만들 것 + 채울 것). 0이면 계획을 끝까지 돌았다. */
  remaining: number;
}

export async function applyIntakePlan(
  repo: Repository,
  exhibitionId: string,
  plan: IntakePlan,
  audit: AuditContext,
  budget: ApplyBudget = NO_BUDGET,
): Promise<BoothsApplyResult> {
  const result: BoothsApplyResult = {
    createdBooths: 0,
    filledBooths: 0,
    createdHalls: 0,
    createdCategories: 0,
    failures: [],
    remaining: 0,
  };

  const [halls, categories] = await Promise.all([repo.listHalls(exhibitionId), repo.listCategories(exhibitionId)]);
  const hallIdByName = new Map(halls.map((h) => [h.name, h.id]));
  // 분류는 slug로만 찾는다. 이름으로 찾으면 다른 박람회의 같은 이름 분류에 붙는다(2026-12-08 버그).
  const categoryIdBySlug = new Map(categories.map((c) => [c.slug, c.id]));

  for (const name of plan.newHalls) {
    try {
      const hall = await repo.createHall(exhibitionId, name);
      hallIdByName.set(name, hall.id);
      result.createdHalls += 1;
    } catch (e) {
      result.failures.push({ code: `hall:${name}`, message: msg(e) });
    }
  }
  for (const { slug, name, color } of plan.newCategories) {
    try {
      const category = await repo.createCategory({ slug, name, color });
      categoryIdBySlug.set(slug, category.id);
      result.createdCategories += 1;
    } catch (e) {
      result.failures.push({ code: `category:${name}`, message: msg(e) });
    }
  }

  type Ready = { create: IntakePlan["creates"][number]; input: BoothInput };
  const ready: Ready[] = [];
  for (const c of plan.creates) {
    const hallId = hallIdByName.get(c.hallName);
    const categoryId = categoryIdBySlug.get(c.categorySlug);
    if (!hallId || !categoryId) {
      result.failures.push({
        code: c.code,
        message: `홀과 카테고리가 준비되지 않았어요 (${c.hallName} / ${c.categoryName}, ${c.categorySlug})`,
      });
      continue;
    }
    ready.push({
      create: c,
      input: {
        exhibitionId,
        hallId,
        categoryId,
        code: c.code,
        kind: c.kind,
        name: c.name,
        company: c.company,
        description: c.description,
        longDescription: c.longDescription,
        images: c.images,
        logoUrl: c.logoUrl,
        instagramUrl: c.instagramUrl,
        websiteUrl: c.websiteUrl,
        tags: c.tags,
        aliases: c.aliases,
        x: c.x,
        y: c.y,
        popularity: 50,
      },
    });
  }

  // 한 번 부를 때 묶음 하나는 반드시 쓴다 — 계획을 세우는 데만 예산을 다 써도 다음 호출이 앞으로 간다.
  let started = false;
  const mayStart = () => {
    if (started && budget.exhausted()) return false;
    started = true;
    return true;
  };

  const createChunks = chunks(ready);
  for (let i = 0; i < createChunks.length; i++) {
    if (!mayStart()) {
      result.remaining += createChunks.slice(i).reduce((n, c) => n + c.length, 0);
      break;
    }
    const chunk = createChunks[i];
    const made = await createChunk(repo, chunk, result);
    const withEnrichment = made.filter((m) => m.create.enrichment);
    if (withEnrichment.length === 0) continue;
    try {
      await repo.insertBoothEnrichments(withEnrichment.map((m) => ({ boothId: m.boothId, input: m.create.enrichment! })));
      const changes: ChangeEntry[] = withEnrichment.map((m) => ({
        entity: "booth_enrichment",
        entityId: m.boothId,
        scopeId: exhibitionId,
        ...audit,
        fieldDiffs: diffFields(
          null,
          m.create.enrichment as unknown as Record<string, unknown>,
          AUDIT_SPECS.booth_enrichment.fields,
        ),
      }));
      await repo.recordChanges(changes);
    } catch (e) {
      // 부스는 이미 들어갔다. 다음 적용에서 이 부스는 "채울 부스"로 잡혀 저작 정보가 다시 들어간다.
      for (const m of withEnrichment) result.failures.push({ code: m.create.code, message: `저작 정보: ${msg(e)}` });
    }
  }

  for (let i = 0; i < plan.fills.length; i++) {
    if (!mayStart()) {
      result.remaining += plan.fills.length - i;
      break;
    }
    const f = plan.fills[i];
    try {
      if (Object.keys(f.boothPatch).length > 0) {
        await repo.updateBooth(f.boothId, f.boothPatch, audit);
      }
      if (f.enrichment) {
        await repo.upsertBoothEnrichment(f.boothId, f.enrichment, audit);
      }
      result.filledBooths += 1;
    } catch (e) {
      result.failures.push({ code: f.code, message: msg(e) });
    }
  }

  return result;
}

/** 묶음을 한 번에 넣고, 묶음이 실패하면(그 묶음은 아무것도 안 들어갔다) 한 곳씩 다시 넣어 실패한 부스만 가린다. */
async function createChunk(
  repo: Repository,
  chunk: { create: IntakePlan["creates"][number]; input: BoothInput }[],
  result: BoothsApplyResult,
): Promise<{ create: IntakePlan["creates"][number]; boothId: string }[]> {
  try {
    const booths = await repo.createBooths(chunk.map((c) => c.input));
    result.createdBooths += booths.length;
    return booths.map((b, i) => ({ create: chunk[i].create, boothId: b.id }));
  } catch {
    const made: { create: IntakePlan["creates"][number]; boothId: string }[] = [];
    for (const c of chunk) {
      try {
        const booth = await repo.createBooth(c.input);
        result.createdBooths += 1;
        made.push({ create: c.create, boothId: booth.id });
      } catch (e) {
        result.failures.push({ code: c.create.code, message: msg(e) });
      }
    }
    return made;
  }
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
