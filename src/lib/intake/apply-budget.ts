/**
 * 인입 적용의 시간 예산.
 *
 * Vercel 함수는 maxDuration(이 라우트는 60초)이 지나면 응답 없이 끊긴다. 끊기면 쓴 만큼만 남고
 * 화면은 무엇이 남았는지 모른다(2026-12-16 부스 318곳 중 208곳에서 멈춤). 그래서 적용은 예산 안에서
 * 묶음 단위로 쓰고, 예산이 다 되면 새 묶음을 시작하지 않고 남은 수를 돌려준다. 화면은 남은 수가 0이
 * 될 때까지 같은 파일로 다시 부른다. 계획은 부를 때마다 저장소에서 다시 세우므로(빈 칸만 채운다)
 * 이어서 적용해도 이미 쓴 것을 두 번 쓰지 않는다.
 *
 * docs/decisions/2026-12-16_인입-적용-나눠-쓰기.md
 */
export interface ApplyBudget {
  /** 새 묶음을 시작하면 안 되면 true. 이미 시작한 묶음은 끝까지 쓴다. */
  exhausted(): boolean;
}

/** 라우트 maxDuration. 다른 라우트(cron, slack)와 같은 60초 — Hobby 플랜에서도 받는 값이다. */
export const INTAKE_MAX_DURATION_S = 60;

/**
 * 요청이 들어온 때부터 새 묶음을 시작해도 되는 시간. 60초에서 20초를 남긴다 — 마지막 묶음 하나
 * (쓰기 몇 번과 이력 적재)와 부스 인입 뒤처리(브랜드 잇기, 이월), 응답 직렬화가 들어갈 자리다.
 */
export const INTAKE_APPLY_BUDGET_MS = 40_000;

export function budgetUntil(deadlineMs: number, now: () => number = Date.now): ApplyBudget {
  return { exhausted: () => now() >= deadlineMs };
}

/** 테스트와 CLI처럼 시간 상한이 없는 곳. */
export const NO_BUDGET: ApplyBudget = { exhausted: () => false };

/** 이 묶음 크기로 한 번에 쓴다. PostgREST 요청 본문 크기와 실패 범위(묶음 하나) 사이에서 고른 값. */
export const APPLY_CHUNK = 100;

export function chunks<T>(items: T[], size = APPLY_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
