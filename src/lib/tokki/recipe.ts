// 틀 단계 → 할 일 날짜 계산. 순수.
//
// 틀은 0081부터 DB(ops_template)에 여러 벌 두고 어드민에서 고친다(lib/tokki/templates.ts).
// TOKKI_RECIPE는 그중 "큰 박람회" 틀의 원본이다(0081 seed가 이 값을 옮겨 적었다). 운영 틀을 바꾸려면 어드민에서 고친다.
// 설계: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
import { addDays } from "./dates";
import type { Exhibition, OpsTaskInput } from "@/lib/types";

export interface RecipeStep {
  /** 같은 박람회에 같은 추천을 두 번 만들지 않는 열쇠(ops_task.recipe_key). 한 번 정하면 바꾸지 않는다. */
  key: string;
  title: string;
  /** 어느 날 기준인가. start = 박람회 첫날(D-day), end = 마지막 날. */
  from: "start" | "end";
  /** 기준일에서 며칠(음수면 전). */
  offset: number;
  /** 기본 담당(12-22, 틀 단계의 assignee). */
  assignee?: string | null;
}

/**
 * 기본 추천 틀(2026-12-02 Ted). D-day는 박람회 첫날이다.
 * D+2 회고와 지표는 마지막 날 기준으로 잡았다(해석): 나흘짜리 박람회에서 첫날+2는 아직 행사 중이라 회고가 안 된다.
 */
export const TOKKI_RECIPE: readonly RecipeStep[] = [
  { key: "D-30", title: "참가 브랜드 인입", from: "start", offset: -30 },
  { key: "D-21", title: "브랜드 연락 시작", from: "start", offset: -21 },
  { key: "D-10", title: "카드뉴스 기획", from: "start", offset: -10 },
  { key: "D-7", title: "배치도 확인과 부스 올리기", from: "start", offset: -7 },
  { key: "D-3", title: "카드뉴스 게시", from: "start", offset: -3 },
  { key: "D-day", title: "현장 점검", from: "start", offset: 0 },
  { key: "D+2", title: "회고와 지표", from: "end", offset: 2 },
];

export interface Recommendation {
  /** 만들 할 일(마감순). 오늘보다 마감이 앞선 단계는 뺐다. */
  tasks: (OpsTaskInput & { recipeKey: string })[];
  /** 마감이 이미 지나 뺀 단계. 메시지에 "지난 단계 N건은 뺐어요"로 알린다. */
  skipped: RecipeStep[];
}

/**
 * 박람회 날짜로 추천 할 일을 만든다. 마감이 오늘보다 앞이면 만들지 않는다(늦게 등록된 박람회에
 * 이미 지난 마감을 쌓아 두면 첫 알림부터 "지났어요"로 가득 찬다). 오늘 마감은 만든다.
 */
export function recommendTasks(
  fair: Pick<Exhibition, "id" | "startDate" | "endDate">,
  today: string,
  recipe: readonly RecipeStep[] = TOKKI_RECIPE,
): Recommendation {
  const start = fair.startDate.slice(0, 10);
  const end = (fair.endDate || fair.startDate).slice(0, 10);
  const tasks: Recommendation["tasks"] = [];
  const skipped: RecipeStep[] = [];
  for (const step of recipe) {
    const dueOn = addDays(step.from === "start" ? start : end, step.offset);
    if (dueOn < today) {
      skipped.push(step);
      continue;
    }
    tasks.push({ title: step.title, dueOn, exhibitionId: fair.id, source: "auto", recipeKey: step.key, assignee: step.assignee ?? null });
  }
  tasks.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return { tasks, skipped };
}
