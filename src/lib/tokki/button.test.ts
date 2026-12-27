import { describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { handleTokkiButton } from "./button";
import { TOKKI_DONE, TOKKI_TOMORROW, TOKKI_UNDO, encodeButtonValue, decodeButtonValue, formatBriefing } from "./format";

const NOW = Date.parse("2026-12-02T09:00:00+09:00");

async function setup() {
  const repo = new MockRepository();
  const [t] = await repo.createOpsTasks([{ title: `배치도 확인 ${Math.random()}`, dueOn: "2026-12-02", source: "manual" }]);
  const msg = formatBriefing({
    briefing: { overdue: [], today: [t], week: [] },
    events: [],
    today: "2026-12-02",
    fairNames: new Map(),
  })!;
  const actions = msg.blocks.find((b) => b.type === "actions") as { elements: { value: string }[] };
  return { repo, t, msg, value: actions.elements[0].value };
}

describe("달력토끼 버튼", () => {
  it("완료: 할 일을 끝내고 그 줄의 버튼을 [되돌리기] 하나로 바꾼다", async () => {
    const { repo, t, msg, value } = await setup();
    const r = (await handleTokkiButton({
      repo,
      actionId: TOKKI_DONE,
      value,
      userId: "UTED",
      approvers: ["UTED"],
      message: msg,
      nowMs: NOW,
    })) as { replace_original: boolean; blocks: { type: string; block_id?: string; text?: { text: string } }[] };
    expect(r.replace_original).toBe(true);
    const acts = r.blocks.filter((b) => b.type === "actions") as unknown as { block_id: string; elements: { action_id: string; value: string }[] }[];
    expect(acts).toHaveLength(1);
    expect(acts[0].block_id).toBe(`tokki_act:${t.id}`);
    expect(acts[0].elements.map((e) => e.action_id)).toEqual([TOKKI_UNDO]);
    expect(acts[0].elements[0].value).toBe(value);
    expect(r.blocks).toHaveLength(msg.blocks.length);
    expect(r.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/^~- 배치도 확인 .*~ 완료\(<@UTED>\)$/);
    expect(await repo.getOpsTask(t.id)).toMatchObject({ status: "done", doneBy: "slack:UTED" });
  });

  it("미루기: 오늘 마감을 내일로 미루고 줄을 다시 쓴다(버튼은 남는다)", async () => {
    const { repo, t, msg, value } = await setup();
    const r = (await handleTokkiButton({
      repo,
      actionId: TOKKI_TOMORROW,
      value,
      userId: "UTED",
      approvers: ["UTED"],
      message: msg,
      nowMs: NOW,
    })) as { blocks: { type: string; block_id?: string; text?: { text: string } }[] };
    expect(r.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/, 내일까지$/);
    expect(r.blocks.some((b) => b.type === "actions")).toBe(true);
    expect((await repo.getOpsTask(t.id))?.dueOn).toBe("2026-12-03");
  });

  it("미루기: 마감이 지난 할 일은 오늘부터 하루 미룬다(12-02 Ted)", async () => {
    const { repo, t, msg, value } = await setup();
    await repo.updateOpsTask(t.id, { dueOn: "2026-11-28" });
    const r = (await handleTokkiButton({
      repo,
      actionId: TOKKI_TOMORROW,
      value,
      userId: "UTED",
      approvers: ["UTED"],
      message: msg,
      nowMs: NOW,
    })) as { blocks: { block_id?: string; text?: { text: string } }[] };
    expect((await repo.getOpsTask(t.id))?.dueOn).toBe("2026-12-03");
    expect(r.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/, 내일까지$/);
  });

  it("승인자가 아니면 바꾸지 않고 그 사람에게만 알린다", async () => {
    const { repo, t, msg, value } = await setup();
    const r = await handleTokkiButton({ repo, actionId: TOKKI_DONE, value, userId: "UX", approvers: ["UTED"], message: msg, nowMs: NOW });
    expect(r).toMatchObject({ response_type: "ephemeral", replace_original: false });
    expect((await repo.getOpsTask(t.id))?.status).toBe("open");
  });

  it("지워진 할 일과 엉뚱한 value", async () => {
    const { repo, t, msg, value } = await setup();
    await repo.deleteOpsTask(t.id);
    expect(
      await handleTokkiButton({ repo, actionId: TOKKI_DONE, value, userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW }),
    ).toMatchObject({ text: "지워진 할 일이에요." });
    expect(
      await handleTokkiButton({ repo, actionId: TOKKI_DONE, value: "x", userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW }),
    ).toBeNull();
  });

  type Msg = { text?: string; blocks: { type: string; block_id?: string; text?: { text: string }; elements?: { action_id: string; value: string }[] }[] };

  it("되돌리기: 완료 → 되돌리기 왕복이면 상태, 줄, 버튼이 처음과 같다", async () => {
    const { repo, t, msg, value } = await setup();
    const base = { repo, userId: "UTED", approvers: ["UTED"], nowMs: NOW };
    const done = (await handleTokkiButton({ ...base, actionId: TOKKI_DONE, value, message: msg })) as Msg;
    const undoValue = done.blocks.find((b) => b.type === "actions")!.elements![0].value;
    const back = (await handleTokkiButton({ ...base, actionId: TOKKI_UNDO, value: undoValue, message: done })) as Msg & { replace_original: boolean };
    expect(back.replace_original).toBe(true);
    expect(back.blocks).toEqual(msg.blocks);
    expect(await repo.getOpsTask(t.id)).toMatchObject({ status: "open", doneAt: null, doneBy: null, dueOn: "2026-12-02" });
    // 되살린 [미루기]도 그대로 돈다.
    const later = (await handleTokkiButton({ ...base, actionId: TOKKI_TOMORROW, value: undoValue, message: back })) as Msg;
    expect(later.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/, 내일까지$/);
  });

  it("되돌리기: 승인자가 아니면 끝낸 상태 그대로 두고 그 사람에게만 알린다", async () => {
    const { repo, t, msg, value } = await setup();
    const done = (await handleTokkiButton({ repo, actionId: TOKKI_DONE, value, userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW })) as Msg;
    const r = await handleTokkiButton({ repo, actionId: TOKKI_UNDO, value, userId: "UX", approvers: ["UTED"], message: done, nowMs: NOW });
    expect(r).toMatchObject({ response_type: "ephemeral", replace_original: false });
    expect(await repo.getOpsTask(t.id)).toMatchObject({ status: "done", doneBy: "slack:UTED" });
  });

  it("되돌리기: 지워진 할 일이면 메시지를 바꾸지 않고 알린다", async () => {
    const { repo, t, msg, value } = await setup();
    const done = (await handleTokkiButton({ repo, actionId: TOKKI_DONE, value, userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW })) as Msg;
    await repo.deleteOpsTask(t.id);
    expect(
      await handleTokkiButton({ repo, actionId: TOKKI_UNDO, value, userId: "UTED", approvers: ["UTED"], message: done, nowMs: NOW }),
    ).toMatchObject({ response_type: "ephemeral", text: "지워진 할 일이에요." });
  });

  it("되돌리기: 버튼 줄이 없는 옛 메시지면 줄 아래에 버튼 줄을 넣는다", async () => {
    const { repo, t, msg, value } = await setup();
    await repo.updateOpsTask(t.id, { status: "done" }, "slack:UTED");
    const old = { ...msg, blocks: msg.blocks.filter((b) => b.type !== "actions") };
    const r = (await handleTokkiButton({ repo, actionId: TOKKI_UNDO, value, userId: "UTED", approvers: ["UTED"], message: old, nowMs: NOW })) as Msg;
    expect(r.blocks).toEqual(msg.blocks);
  });

  it("완료: 이미 완료한 할 일이면 메시지를 그대로 두고 누른 사람에게만 알린다(먼저 누른 쪽만)", async () => {
    const { repo, t, msg, value } = await setup();
    await repo.updateOpsTask(t.id, { status: "done" }, "slack:UMUNMU");
    expect(
      await handleTokkiButton({ repo, actionId: TOKKI_DONE, value, userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW }),
    ).toMatchObject({ response_type: "ephemeral", text: "이미 완료한 할 일이에요." });
    expect(await repo.getOpsTask(t.id)).toMatchObject({ doneBy: "slack:UMUNMU" });
  });

  it("미루기와 되돌리기는 담당 멘션(m)을 줄 끝에 다시 붙인다", async () => {
    const { repo, t, msg } = await setup();
    const value = encodeButtonValue({ id: t.id, h: `- ${t.title}`, m: "<@UMUNMU>" });
    const r = (await handleTokkiButton({ repo, actionId: TOKKI_TOMORROW, value, userId: "UTED", approvers: ["UTED"], message: msg, nowMs: NOW })) as {
      blocks: { block_id?: string; text?: { text: string } }[];
    };
    expect(r.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/, 내일까지 <@UMUNMU>$/);
  });

  it("value가 2000자를 넘으면 JSON을 자르지 않고 줄머리를 줄인다", () => {
    const raw = encodeButtonValue({ id: "t1", h: "가".repeat(3000) });
    expect(raw.length).toBeLessThanOrEqual(2000);
    expect(decodeButtonValue(raw)).toMatchObject({ id: "t1" });
  });
});
