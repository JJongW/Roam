import { describe, expect, it, vi } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { handleTokkiPlanAction, type PlanActionPayload } from "./plan-action";
import { TOKKI_CONFIRM, TOKKI_DUE, TOKKI_PICK, TOKKI_TEMPLATE, confirmBlockId, planBlockId, stepBlockId } from "./plan-format";
import { confirmPlan, startPlan } from "./plan";
import { TPL_SMALL } from "./templates";

const NOW = Date.parse("2026-12-02T10:00:00+09:00");

let n = 0;
async function setup() {
  n += 1;
  const repo = new MockRepository();
  const fair = await repo.createExhibition({
    slug: `plan-action-${n}-${Math.random().toString(36).slice(2, 8)}`,
    name: `문구전 ${n}`,
    venue: "코엑스",
    description: "",
    startDate: "2027-01-15",
    endDate: "2027-01-18",
    mapWidth: 0,
    mapHeight: 0,
  } as Parameters<MockRepository["createExhibition"]>[0]);
  await startPlan(repo, fair, "2026-12-02");
  const rows = (await repo.listOpsTasks({ exhibitionId: fair.id })).sort((a, b) => a.slackNo! - b.slackNo!);
  const press = (action: PlanActionPayload, userId = "UTED") =>
    handleTokkiPlanAction({ repo, action, userId, approvers: ["UTED"], nowMs: NOW }) as Promise<Record<string, unknown> & { blocks?: unknown[]; text?: string }>;
  return { repo, fair, rows, press };
}

describe("달력토끼 추천안 고르기(슬랙)", () => {
  it("틀을 고르면 아래 목록이 그 틀로 바뀐다", async () => {
    const { repo, fair, press } = await setup();
    const r = await press({ action_id: TOKKI_TEMPLATE, block_id: planBlockId(fair.id), selected_option: { value: TPL_SMALL } });
    expect(r.replace_original).toBe(true);
    expect(r.text!.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 4건(고른 것 4건)");
    expect(r.text).toContain("틀: 작은 박람회");
    expect((await repo.getOpsFairPlan(fair.id))?.templateId).toBe(TPL_SMALL);
  });

  it("체크박스를 끄면 뺀 줄이 되고, 날짜를 고르면 마감이 바뀐다", async () => {
    const { repo, rows, press } = await setup();
    const off = await press({ action_id: TOKKI_PICK, block_id: stepBlockId(rows[0].id), selected_options: [] });
    expect(off.text!.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 7건(고른 것 6건)");
    expect((await repo.getOpsTask(rows[0].id))?.picked).toBe(false);
    await press({ action_id: TOKKI_PICK, block_id: stepBlockId(rows[0].id), selected_options: [{ value: rows[0].id }] });
    expect((await repo.getOpsTask(rows[0].id))?.picked).toBe(true);
    await press({ action_id: TOKKI_DUE, block_id: stepBlockId(rows[1].id), selected_date: "2026-12-24" });
    expect((await repo.getOpsTask(rows[1].id))?.dueOn).toBe("2026-12-24");
  });

  it("고른 것 확정: 넣은 줄만 할 일이 되고 메시지는 [다 했어요]가 달린 목록으로 바뀐다", async () => {
    const { repo, fair, rows, press } = await setup();
    await press({ action_id: TOKKI_PICK, block_id: stepBlockId(rows[0].id), selected_options: [] });
    const r = await press({ action_id: TOKKI_CONFIRM, block_id: confirmBlockId(fair.id), value: fair.id });
    expect(r.text!.split("\n")[0]).toBe("새 박람회 1건, 할 일 6건 확정(큰 박람회)");
    expect(await repo.listOpsTasks({ exhibitionId: fair.id, status: ["open"] })).toHaveLength(6);
    expect((await repo.getOpsFairPlan(fair.id))).toMatchObject({ status: "confirmed", confirmedBy: "slack:UTED" });
    expect(JSON.stringify(r.blocks)).not.toContain(TOKKI_PICK);
  });

  it("이미 확정한 제안의 고르기를 누르면 바꾸지 않고 확정 목록으로 다시 그린다", async () => {
    const { repo, fair, rows, press } = await setup();
    await confirmPlan(repo, fair.id, "admin@roam");
    const r = await press({ action_id: TOKKI_TEMPLATE, block_id: planBlockId(fair.id), selected_option: { value: TPL_SMALL } });
    expect(r.replace_original).toBe(true);
    expect(r.text!.split("\n")[0]).toBe("새 박람회 1건, 할 일 7건 확정(큰 박람회)");
    expect((await repo.getOpsTask(rows[0].id))?.status).toBe("open");
  });

  it("승인자가 아니면 바꾸지 않고 누른 사람에게만 알린다", async () => {
    const { repo, rows, press } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await press({ action_id: TOKKI_PICK, block_id: stepBlockId(rows[0].id), selected_options: [] }, "UOTHER");
    expect(r).toMatchObject({ response_type: "ephemeral", replace_original: false });
    expect((await repo.getOpsTask(rows[0].id))?.picked).toBe(true);
    warn.mockRestore();
  });

  it("지워진 줄이나 모르는 block_id는 메시지를 바꾸지 않는다", async () => {
    const { press } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await press({ action_id: TOKKI_PICK, block_id: stepBlockId("gone"), selected_options: [] })).toMatchObject({ response_type: "ephemeral" });
    expect(await press({ action_id: TOKKI_PICK, block_id: "tokki_line:x" })).toBeNull();
    warn.mockRestore();
  });
});
