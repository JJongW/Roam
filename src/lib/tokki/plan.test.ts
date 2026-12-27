import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { recommendTasks } from "./recipe";
import { addPlanStep, applyTemplate, confirmPlan, renderPlanMessage, setDue, setPicked, startPlan } from "./plan";
import {
  TOKKI_SEED_TEMPLATES,
  TOKKI_TEMPLATES_1222,
  TPL_BIG,
  TPL_COVER,
  TPL_FULL,
  TPL_MAP,
  TPL_SMALL,
  assignStepKeys,
  defaultTemplate,
  stepDue,
  stepLabel,
} from "./templates";
import type { Exhibition } from "@/lib/types";

const TODAY = "2026-12-02";
const NOW = Date.parse("2026-12-02T10:00:00+09:00");

let n = 0;
function fair(startDate = "2027-01-15", endDate = "2027-01-18"): Exhibition {
  n += 1;
  const id = `plan-${n}`;
  return { id, slug: id, name: `박람회 ${n}`, venue: "코엑스", description: "", startDate, endDate, mapWidth: 0, mapHeight: 0, tips: {} as Exhibition["tips"], createdAt: "" };
}

const seed = (id: string) => TOKKI_SEED_TEMPLATES.find((t) => t.id === id)!;

describe("틀 셋과 날짜 계산", () => {
  it("큰 박람회는 지금 추천 틀 그대로, 작은 박람회는 넷, 지도만은 둘", () => {
    expect(seed(TPL_BIG).steps.map((s) => `${stepLabel(s)} ${s.title}`)).toEqual([
      "D-30 참가 브랜드 인입",
      "D-21 브랜드 연락 시작",
      "D-10 카드뉴스 기획",
      "D-7 배치도 확인과 부스 올리기",
      "D-3 카드뉴스 게시",
      "D-day 현장 점검",
      "끝난 날+2 회고와 지표",
    ]);
    expect(seed(TPL_SMALL).steps.map((s) => `${stepLabel(s)} ${s.title}`)).toEqual([
      "D-30 참가 브랜드 인입",
      "D-7 배치도 확인과 부스 올리기",
      "D-3 소개 카드뉴스 1편 게시",
      "끝난 날+2 회고와 지표",
    ]);
    expect(seed(TPL_MAP).steps.map((s) => s.title)).toEqual(["참가 브랜드 인입", "배치도 확인과 부스 올리기"]);
    expect(defaultTemplate([...TOKKI_SEED_TEMPLATES])?.id).toBe(TPL_BIG);
  });

  it("마이그레이션 0081 seed가 코드의 처음 셋과 같다", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0081_ops_template_plan.sql"), "utf8");
    for (const t of TOKKI_SEED_TEMPLATES) {
      const m = new RegExp(`\\('${t.id}', '${t.name}', '(\\[[\\s\\S]*?\\])'::jsonb, ${t.isDefault}, ${t.position}\\)`).exec(sql);
      expect(m, t.id).not.toBeNull();
      expect(JSON.parse(m![1])).toEqual(t.steps);
    }
  });

  it("12-22 틀 실값: 마이그레이션 0113 seed가 코드와 같고, 12-05 일정(D-21, D-14, D-7)을 지킨다", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0113_tokki_templates_1222.sql"), "utf8");
    for (const t of TOKKI_TEMPLATES_1222) {
      const m = new RegExp(`\\('${t.id}', '${t.name}', '(\\[[\\s\\S]*?\\])'::jsonb, false, ${t.position}\\)`).exec(sql);
      expect(m, t.id).not.toBeNull();
      expect(JSON.parse(m![1])).toEqual(t.steps);
    }
    expect(sql).toMatch(/set is_default = true, updated_at = now\(\)\s+where id = 'tpl-full'/);
    const full = TOKKI_TEMPLATES_1222.find((t) => t.id === TPL_FULL)!;
    const at = (title: string) => stepLabel(full.steps.find((s) => s.title === title)!);
    expect(at("브랜드 연락 시작")).toBe("D-21");
    expect(at("행사 소개 카드뉴스 게시")).toBe("D-14");
    expect(at("배치도 소개 카드뉴스 게시")).toBe("D-7");
    expect(at("배치도 확인과 부스 올리기")).toBe("D-7");
    expect(full.steps.every((s) => s.assignee === "Ted" || s.assignee === "문무")).toBe(true);
    expect(new Set(full.steps.map((s) => s.key)).size).toBe(full.steps.length);
    expect(TOKKI_TEMPLATES_1222.find((t) => t.id === TPL_COVER)!.steps.map((s) => s.key)).toEqual(["intake", "booths", "open", "recap"]);
  });

  it("틀의 기본 담당은 제안 줄의 담당이 된다", async () => {
    const repo = new MockRepository();
    const full = TOKKI_TEMPLATES_1222.find((t) => t.id === TPL_FULL)!;
    const tpl = await repo.createOpsTemplate({ name: full.name, steps: full.steps });
    const f = fair("2027-03-01", "2027-03-04");
    const r = await applyTemplate(repo, f, tpl.id, TODAY);
    expect(r.ok).toBe(true);
    const rows = await repo.listOpsTasks({ exhibitionId: f.id });
    expect(rows.find((t) => t.recipeKey === "contact")).toMatchObject({ assignee: "문무", dueOn: "2027-02-08" });
    expect(rows.find((t) => t.recipeKey === "card-fair")).toMatchObject({ assignee: "Ted", dueOn: "2027-02-15" });
  });

  it("단계 마감: 시작일 기준과 끝난 날 기준, 지난 단계는 뺀다", () => {
    const f = { startDate: "2026-12-09", endDate: "2026-12-12" };
    expect(stepDue({ from: "start", offset: -7 }, f)).toBe("2026-12-02");
    expect(stepDue({ from: "end", offset: 2 }, f)).toBe("2026-12-14");
    const rec = recommendTasks({ id: "x", ...f }, TODAY, seed(TPL_SMALL).steps);
    expect(rec.tasks.map((t) => [t.recipeKey, t.dueOn])).toEqual([
      ["D-7", "2026-12-02"],
      ["D-3", "2026-12-06"],
      ["D+2", "2026-12-14"],
    ]);
    expect(rec.skipped.map((s) => s.title)).toEqual(["참가 브랜드 인입"]);
  });

  it("새 단계엔 겹치지 않는 열쇠를 붙이고, 있던 열쇠는 그대로 둔다", () => {
    const steps = assignStepKeys([
      { key: "D-30", title: "인입", from: "start", offset: -30 },
      { title: "새 일", from: "start", offset: -5 },
      { key: "s1", title: "있던 새 일", from: "end", offset: 1 },
      { key: null, title: "또 새 일", from: "end", offset: 3 },
    ]);
    expect(steps.map((s) => s.key)).toEqual(["D-30", "s2", "s1", "s3"]);
  });
});

describe("제안 → 확정", () => {
  it("새 박람회는 기본 틀(큰 박람회)로 제안을 만든다. 할 일(open)은 아직 없다", async () => {
    const repo = new MockRepository();
    const f = fair();
    const r = await startPlan(repo, f, TODAY);
    expect(r).toMatchObject({ ok: true, plan: { templateId: TPL_BIG, status: "proposed", skipped: [] } });
    const rows = await repo.listOpsTasks({ exhibitionId: f.id });
    expect(rows).toHaveLength(7);
    expect(rows.every((t) => t.status === "proposed" && t.picked)).toBe(true);
    expect(rows.map((t) => t.slackNo)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // 다시 불러도 그대로다.
    await startPlan(repo, f, TODAY);
    expect(await repo.listOpsTasks({ exhibitionId: f.id })).toHaveLength(7);
  });

  it("틀을 바꾸면 틀 단계만 새로 만들고 손으로 더한 줄은 남기며 번호를 마감순으로 다시 매긴다", async () => {
    const repo = new MockRepository();
    const f = fair();
    await startPlan(repo, f, TODAY);
    await addPlanStep(repo, f.id, { title: "굿즈 사진 받기", dueOn: "2027-01-10", source: "manual" });
    const r = await applyTemplate(repo, f, TPL_MAP, TODAY);
    expect(r).toMatchObject({ ok: true, plan: { templateId: TPL_MAP } });
    const rows = (await repo.listOpsTasks({ exhibitionId: f.id })).sort((a, b) => a.slackNo! - b.slackNo!);
    expect(rows.map((t) => [t.slackNo, t.title, t.dueOn])).toEqual([
      [1, "참가 브랜드 인입", "2026-12-16"],
      [2, "배치도 확인과 부스 올리기", "2027-01-08"],
      [3, "굿즈 사진 받기", "2027-01-10"],
    ]);
  });

  it("마감이 지난 단계는 빼고 skipped에 적는다", async () => {
    const repo = new MockRepository();
    const f = fair("2026-12-20", "2026-12-21");
    const r = await startPlan(repo, f, TODAY);
    expect(r.ok && r.plan.skipped).toEqual(["참가 브랜드 인입", "브랜드 연락 시작"]);
  });

  it("넣기/빼기와 마감 바꾸기, 확정하면 넣은 줄만 open으로 남는다", async () => {
    const repo = new MockRepository();
    const f = fair();
    await startPlan(repo, f, TODAY);
    const rows = await repo.listOpsTasks({ exhibitionId: f.id });
    expect((await setPicked(repo, f.id, rows[0].id, false)).ok).toBe(true);
    expect((await setDue(repo, f.id, rows[1].id, "2026-12-31")).ok).toBe(true);
    const before = (await repo.getOpsFairPlan(f.id))!;
    const r = await confirmPlan(repo, f.id, "slack:UTED");
    expect(r).toMatchObject({ ok: true, plan: { status: "confirmed", confirmedBy: "slack:UTED" } });
    expect(Date.parse(r.ok ? r.plan.updatedAt : "")).toBeGreaterThan(Date.parse(before.updatedAt));
    const after = await repo.listOpsTasks({ exhibitionId: f.id });
    expect(after).toHaveLength(6);
    expect(after.every((t) => t.status === "open")).toBe(true);
    expect(await repo.getOpsTask(rows[0].id)).toBeNull();
    expect((await repo.getOpsTask(rows[1].id))?.dueOn).toBe("2026-12-31");
  });

  it("확정한 제안은 다시 확정하거나 틀을 바꾸거나 줄을 고칠 수 없다", async () => {
    const repo = new MockRepository();
    const f = fair();
    await startPlan(repo, f, TODAY);
    const [t] = await repo.listOpsTasks({ exhibitionId: f.id });
    await confirmPlan(repo, f.id, null);
    expect(await confirmPlan(repo, f.id, null)).toMatchObject({ ok: false, reason: "confirmed" });
    expect(await applyTemplate(repo, f, TPL_MAP, TODAY)).toMatchObject({ ok: false, reason: "confirmed" });
    expect(await setPicked(repo, f.id, t.id, false)).toMatchObject({ ok: false, reason: "confirmed" });
    expect(await addPlanStep(repo, f.id, { title: "x", dueOn: TODAY, source: "manual" })).toMatchObject({ ok: false, reason: "confirmed" });
  });

  it("다른 박람회 줄이나 없는 틀은 고치지 않는다", async () => {
    const repo = new MockRepository();
    const a = fair();
    const b = fair();
    await startPlan(repo, a, TODAY);
    await startPlan(repo, b, TODAY);
    const [ta] = await repo.listOpsTasks({ exhibitionId: a.id });
    expect(await setPicked(repo, b.id, ta.id, false)).toMatchObject({ ok: false, reason: "no-task" });
    expect(await applyTemplate(repo, a, "tpl-none", TODAY)).toMatchObject({ ok: false, reason: "no-template" });
    expect(await setDue(repo, "no-fair", ta.id, TODAY)).toMatchObject({ ok: false, reason: "no-plan" });
  });

  it("메시지: 제안이면 고르기 모양, 확정이면 [다 했어요]가 달린 목록", async () => {
    const repo = new MockRepository();
    const f = fair();
    await startPlan(repo, f, TODAY);
    const p = await renderPlanMessage(repo, f, NOW);
    expect(p.text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 7건(고른 것 7건)");
    await confirmPlan(repo, f.id, "slack:UTED");
    const c = await renderPlanMessage(repo, f, NOW);
    expect(c.text.split("\n")[0]).toBe("새 박람회 1건, 할 일 7건 확정(큰 박람회)");
    // 확정 시각은 mock 저장소가 지금 시각으로 적는다(날짜에 기대지 않는다).
    expect(c.text).toMatch(/\d+월 \d+일 \d\d:\d\d에 확정했어요\./);
    const actions = c.blocks.filter((b) => b.type === "actions") as { elements: { action_id: string }[] }[];
    expect(actions[0].elements.map((e) => e.action_id)).toEqual(["tokki_done", "tokki_tomorrow"]);
  });
});
