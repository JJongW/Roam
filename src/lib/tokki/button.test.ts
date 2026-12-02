import { describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { handleTokkiButton } from "./button";
import { TOKKI_DONE, TOKKI_TOMORROW, formatSlotMessage } from "./format";

const NOW = Date.parse("2026-12-02T09:00:00+09:00");

async function setup() {
  const repo = new MockRepository();
  const [t] = await repo.createOpsTasks([{ title: `배치도 확인 ${Math.random()}`, dueOn: "2026-12-02", source: "manual" }]);
  const msg = formatSlotMessage({
    slot: 8,
    sections: { due: [t], tomorrow: [] },
    events: [],
    today: "2026-12-02",
    fairNames: new Map(),
    adminUrl: "",
  })!;
  const actions = msg.blocks.find((b) => b.type === "actions") as { elements: { value: string }[] };
  return { repo, t, msg, value: actions.elements[0].value };
}

describe("달력토끼 버튼", () => {
  it("다 했어요: 할 일을 끝내고 그 줄의 버튼만 걷는다", async () => {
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
    expect(r.blocks.some((b) => b.type === "actions")).toBe(false);
    expect(r.blocks.find((b) => b.block_id === `tokki_line:${t.id}`)?.text?.text).toMatch(/^~- 배치도 확인 .*~ 다 했어요\(<@UTED>\)$/);
    expect(await repo.getOpsTask(t.id)).toMatchObject({ status: "done", doneBy: "slack:UTED" });
  });

  it("내일로: 마감을 내일로 미루고 줄을 다시 쓴다(버튼은 남는다)", async () => {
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
});
