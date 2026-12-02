// 박람회 하나의 할 일 제안 → 확정(0081). 슬랙 추천안(Vercel 버튼, 맥 스레드 답장)과 어드민이 같은 함수를 지난다.
//
// 흐름(2026-12-02 Ted "템플릿을 캘린더랑 일정이 다 있고, 이거를 조정하거나 선택할 수 있게"):
//   1) 새 박람회 → 기본 틀로 제안(ops_fair_plan proposed + ops_task proposed 줄). 아직 할 일이 아니다.
//   2) 틀 바꾸기 → 틀 단계 줄을 지우고 새 틀로 다시 만든다. 손으로 더한 줄은 남긴다. 번호는 마감순으로 다시 매긴다.
//   3) 넣기/빼기(picked), 마감 바꾸기, 줄 더하기.
//   4) 확정 → 넣은 줄은 open(시각별 알림에 실림), 뺀 줄은 지운다. 그 뒤로 틀은 못 바꾼다.
// 저장소는 인자로 받는다(테스트는 mock 저장소로 돈다). 슬랙을 부르지 않는다 — 메시지 그리기만 한다(renderPlanMessage).
// 설계: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
import { kstStamp } from "@/lib/slack/ack";
import { kstToday } from "./dates";
import { formatRecommendation, type TokkiMessage } from "./format";
import { formatProposal } from "./plan-format";
import { recommendTasks } from "./recipe";
import { defaultTemplate } from "./templates";
import type { Repository } from "@/lib/repositories/types";
import type { Exhibition, OpsFairPlan, OpsTask } from "@/lib/types";

export type PlanFair = Pick<Exhibition, "id" | "name" | "startDate" | "endDate" | "venue">;

export type PlanFailReason = "no-plan" | "confirmed" | "no-template" | "no-task";
export type PlanResult = { ok: true; plan: OpsFairPlan } | { ok: false; reason: PlanFailReason; message: string };

const FAIL: Record<PlanFailReason, string> = {
  "no-plan": "이 박람회엔 아직 할 일 제안이 없어요.",
  confirmed: "이미 확정한 제안이에요. 할 일은 어드민 할 일에서 고쳐 주세요.",
  "no-template": "그 틀을 찾지 못했어요. 어드민 틀 화면에서 확인해 주세요.",
  "no-task": "이 제안에 없는 줄이에요.",
};

const fail = (reason: PlanFailReason): PlanResult => ({ ok: false, reason, message: FAIL[reason] });

/** 메시지에 실리는 줄: 번호(slackNo)가 붙은 이 박람회 할 일. 제안 줄은 늘 번호가 있다. */
export async function planRows(repo: Repository, fairId: string): Promise<OpsTask[]> {
  return (await repo.listOpsTasks({ exhibitionId: fairId })).filter((t) => t.slackNo != null);
}

/** 제안 줄 번호를 마감순으로 1부터 다시 매긴다(틀을 바꾼 뒤). 이미 맞는 줄은 쓰지 않는다. */
async function renumber(repo: Repository, fairId: string, slackTs: string | null): Promise<void> {
  const rows = (await repo.listOpsTasks({ exhibitionId: fairId, status: ["proposed"] })).sort(
    (a, b) => a.dueOn.localeCompare(b.dueOn) || a.createdAt.localeCompare(b.createdAt),
  );
  for (const [i, t] of rows.entries()) {
    const patch = {
      ...(t.slackNo !== i + 1 ? { slackNo: i + 1 } : {}),
      ...(slackTs && t.slackTs !== slackTs ? { slackTs } : {}),
    };
    if (Object.keys(patch).length) await repo.updateOpsTask(t.id, patch);
  }
}

/**
 * 이 틀로 제안을 (다시) 만든다. 확정한 제안은 바꾸지 않는다.
 * 틀 단계 줄(source=auto)만 지우고 새로 만든다. 스레드나 어드민으로 더한 줄은 남는다(틀과 상관없이 Ted가 적은 일이다).
 * 마감이 오늘보다 앞인 단계는 만들지 않고 skipped에 적는다(0079와 같은 규칙).
 */
export async function applyTemplate(repo: Repository, fair: PlanFair, templateId: string, today: string): Promise<PlanResult> {
  const plan = await repo.getOpsFairPlan(fair.id);
  if (plan?.status === "confirmed") return fail("confirmed");
  const tpl = await repo.getOpsTemplate(templateId);
  if (!tpl) return fail("no-template");
  for (const t of await repo.listOpsTasks({ exhibitionId: fair.id, status: ["proposed"] })) {
    if (t.source === "auto") await repo.deleteOpsTask(t.id);
  }
  const rec = recommendTasks(fair, today, tpl.steps);
  await repo.createOpsTasks(
    rec.tasks.map((t) => ({ ...t, status: "proposed" as const, picked: true, slackTs: plan?.slackTs ?? null })),
  );
  await renumber(repo, fair.id, plan?.slackTs ?? null);
  const saved = await repo.saveOpsFairPlan(fair.id, {
    templateId: tpl.id,
    status: "proposed",
    skipped: rec.skipped.map((s) => s.title),
  });
  return { ok: true, plan: saved };
}

/** 제안이 없으면 기본 틀로 만든다. 있으면 그대로 돌려준다(확정한 것도). */
export async function startPlan(repo: Repository, fair: PlanFair, today: string): Promise<PlanResult> {
  const plan = await repo.getOpsFairPlan(fair.id);
  if (plan) return { ok: true, plan };
  const tpl = defaultTemplate(await repo.listOpsTemplates());
  if (!tpl) return fail("no-template");
  return applyTemplate(repo, fair, tpl.id, today);
}

/** 고칠 수 있는 제안 줄인가. 제안이 확정됐거나 줄이 다른 박람회 것이면 실패. */
async function editable(repo: Repository, fairId: string, taskId: string): Promise<{ ok: true; task: OpsTask } | PlanResult> {
  const plan = await repo.getOpsFairPlan(fairId);
  if (!plan) return fail("no-plan");
  if (plan.status === "confirmed") return fail("confirmed");
  const task = await repo.getOpsTask(taskId);
  if (!task || task.exhibitionId !== fairId || task.status !== "proposed") return fail("no-task");
  return { ok: true, task };
}

/** 넣기/빼기. */
export async function setPicked(repo: Repository, fairId: string, taskId: string, picked: boolean): Promise<PlanResult> {
  const e = await editable(repo, fairId, taskId);
  if (!("task" in e)) return e;
  if (e.task.picked !== picked) await repo.updateOpsTask(taskId, { picked });
  return { ok: true, plan: await repo.saveOpsFairPlan(fairId, {}) };
}

/** 제안 줄 마감 바꾸기. 확정한 줄은 어드민 할 일 PATCH나 [하루 미루기]로 바꾼다. */
export async function setDue(repo: Repository, fairId: string, taskId: string, dueOn: string): Promise<PlanResult> {
  const e = await editable(repo, fairId, taskId);
  if (!("task" in e)) return e;
  if (e.task.dueOn !== dueOn) await repo.updateOpsTask(taskId, { dueOn });
  return { ok: true, plan: await repo.saveOpsFairPlan(fairId, {}) };
}

/** 제안에 줄 하나 더하기(넣은 상태). 번호는 이 박람회에서 쓴 가장 큰 번호 다음(스레드 "+"와 같은 규칙). */
export async function addPlanStep(
  repo: Repository,
  fairId: string,
  input: { title: string; dueOn: string; source: "manual" | "slack" },
): Promise<PlanResult> {
  const plan = await repo.getOpsFairPlan(fairId);
  if (!plan) return fail("no-plan");
  if (plan.status === "confirmed") return fail("confirmed");
  const rows = await planRows(repo, fairId);
  const slackNo = Math.max(0, ...rows.map((t) => t.slackNo ?? 0)) + 1;
  await repo.createOpsTasks([
    { title: input.title, dueOn: input.dueOn, exhibitionId: fairId, source: input.source, status: "proposed", picked: true, slackTs: plan.slackTs, slackNo },
  ]);
  return { ok: true, plan: await repo.saveOpsFairPlan(fairId, {}) };
}

/**
 * [고른 것 확정]. 넣은 줄은 open이 되고 뺀 줄은 지운다. 이미 확정했으면 실패(두 번 눌러도 한 번만).
 * 중간에 실패해 다시 눌러도 같은 결과다: 남은 제안 줄만 다시 처리하고 제안을 확정으로 적는다.
 */
export async function confirmPlan(repo: Repository, fairId: string, actor: string | null): Promise<PlanResult> {
  const plan = await repo.getOpsFairPlan(fairId);
  if (!plan) return fail("no-plan");
  if (plan.status === "confirmed") return fail("confirmed");
  for (const t of await repo.listOpsTasks({ exhibitionId: fairId, status: ["proposed"] })) {
    if (t.picked) await repo.updateOpsTask(t.id, { status: "open" }, actor);
    else await repo.deleteOpsTask(t.id);
  }
  return { ok: true, plan: await repo.saveOpsFairPlan(fairId, { status: "confirmed", confirmedBy: actor }) };
}

/**
 * 추천안 메시지를 지금 DB로 그린다. 제안이면 고르기가 달린 모양, 확정이면 [다 했어요] [하루 미루기]가 달린 목록.
 * 0081 전에 만든 박람회(제안 기록이 마이그레이션으로 옮겨진 것)는 0079 모양 그대로 그린다.
 * skippedFallback: 0079 때 맥 상태 파일에 적어 둔 "지난 단계" 이름(마이그레이션은 이것을 모른다).
 */
export async function renderPlanMessage(
  repo: Repository,
  fair: PlanFair,
  nowMs: number,
  opts: { editedNote?: string; skippedFallback?: string[] } = {},
): Promise<TokkiMessage> {
  const plan = await repo.getOpsFairPlan(fair.id);
  const rows = await planRows(repo, fair.id);
  if (plan?.status === "proposed") {
    return formatProposal({ fair, plan, templates: await repo.listOpsTemplates(), tasks: rows, editedNote: opts.editedNote });
  }
  const skipped = plan?.skipped.length ? plan.skipped : (opts.skippedFallback ?? []);
  const legacy = !plan || plan.confirmedBy === MIGRATION_ACTOR;
  const templateName = plan?.templateId ? ((await repo.getOpsTemplate(plan.templateId))?.name ?? null) : null;
  return formatRecommendation({
    fair,
    tasks: rows,
    skipped: skipped.map((title) => ({ title })),
    today: kstToday(nowMs),
    editedNote: opts.editedNote,
    ...(legacy || !plan?.confirmedAt
      ? {}
      : { confirmed: { templateName, note: `${kstStamp(Date.parse(plan.confirmedAt))}에 확정했어요.` } }),
  });
}

/** 0081이 0079 추천 할 일을 확정된 제안으로 옮길 때 적은 "누가". */
export const MIGRATION_ACTOR = "migration:0081";
