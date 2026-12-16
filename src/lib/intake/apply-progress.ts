/**
 * 인입 적용을 화면에서 이어 부르는 규칙(순수). 서버는 시간 예산 안에서 쓰고 남은 수를 돌려준다
 * (apply-budget.ts). 화면은 남은 게 0이 될 때까지 같은 파일로 다시 부르고, 결과는 합쳐서 보인다.
 */
import type { BoothsApplyResult } from "./apply-booths";
import type { BrandsApplyResult } from "./brands-apply";

/** 한 번 부른 결과에서 화면이 보는 것. */
export interface ApplyRound {
  /** 아직 안 쓴 수. 부스는 부스 수, 브랜드는 칸 수. */
  left: number;
  /** 이번에 쓰거나 시도한 수(실패 포함). 0이면 다시 불러도 앞으로 가지 않는다. */
  progressed: number;
  /** 부스는 다 들어갔지만 브랜드 잇기와 이월이 다음 호출로 미뤄졌다. */
  followupsPending: boolean;
}

export type ApplyDecision = "done" | "continue" | "stuck";

/** 한 파일을 몇 번까지 이어 부르나. 한 번에 최소 한 묶음(100)은 쓰니 3천 줄까지는 여기 안 닿는다. */
export const MAX_APPLY_ROUNDS = 30;

export function decideNext(round: ApplyRound, rounds: number): ApplyDecision {
  if (round.left === 0 && !round.followupsPending) return "done";
  // 뒤처리만 남은 호출은 쓰는 게 없어도 앞으로 간다(서버가 그때는 미루지 않는다). 쓴 게 없는데 부스가
  // 남았으면 다시 불러도 같은 자리에서 멈춘다 — 사람에게 넘긴다.
  if (round.left > 0 && round.progressed === 0) return "stuck";
  if (rounds >= MAX_APPLY_ROUNDS) return "stuck";
  return "continue";
}

export function boothsRound(applied: BoothsApplyResult, followupsPending: boolean): ApplyRound {
  return {
    left: applied.remaining ?? 0,
    progressed: applied.createdBooths + applied.filledBooths + applied.failures.length,
    followupsPending,
  };
}

export function brandsRound(applied: BrandsApplyResult): ApplyRound {
  return {
    left: applied.remainingFields ?? 0,
    progressed: applied.createdBrands + applied.createdParticipants + applied.filledFields + applied.failures.length,
    followupsPending: false,
  };
}

function mergeFailures<T extends { message: string }>(a: T[], b: T[], key: (f: T) => string): T[] {
  const seen = new Set(a.map((f) => `${key(f)}|${f.message}`));
  return [...a, ...b.filter((f) => !seen.has(`${key(f)}|${f.message}`))];
}

export function mergeBooths(acc: BoothsApplyResult | null, next: BoothsApplyResult): BoothsApplyResult {
  if (!acc) return next;
  return {
    createdBooths: acc.createdBooths + next.createdBooths,
    filledBooths: acc.filledBooths + next.filledBooths,
    createdHalls: acc.createdHalls + next.createdHalls,
    createdCategories: acc.createdCategories + next.createdCategories,
    failures: mergeFailures(acc.failures, next.failures, (f) => f.code),
    remaining: next.remaining,
  };
}

export function mergeBrands(acc: BrandsApplyResult | null, next: BrandsApplyResult): BrandsApplyResult {
  if (!acc) return next;
  return {
    createdBrands: acc.createdBrands + next.createdBrands,
    createdParticipants: acc.createdParticipants + next.createdParticipants,
    createdCandidates: acc.createdCandidates + next.createdCandidates,
    filledFields: acc.filledFields + next.filledFields,
    staled: acc.staled + next.staled,
    enqueued: {
      jobIds: [...acc.enqueued.jobIds, ...next.enqueued.jobIds],
      brands: acc.enqueued.brands + next.enqueued.brands,
    },
    failures: mergeFailures(acc.failures, next.failures, (f) => f.key),
    remainingFields: next.remainingFields,
  };
}
