import { describe, expect, it } from "vitest";
import {
  SLACK_MAX_BLOCKS,
  TOKKI_CONFIRM,
  TOKKI_DUE,
  TOKKI_MAX_PLAN_ROWS,
  TOKKI_MAX_TEMPLATE_OPTIONS,
  TOKKI_PICK,
  TOKKI_TEMPLATE,
  formatProposal,
  parsePlanBlockId,
  planBlockId,
  stepBlockId,
} from "./plan-format";
import { TOKKI_SEED_TEMPLATES, TPL_BIG } from "./templates";
import type { OpsTask, OpsTemplate } from "@/lib/types";

const FAIR = { id: "fair-1", name: "문구전", startDate: "2026-12-09", endDate: "2026-12-12", venue: "코엑스" };
const TEMPLATES: OpsTemplate[] = TOKKI_SEED_TEMPLATES.map((t) => ({ ...t, steps: [...t.steps], createdAt: "", updatedAt: "" }));

function row(no: number, over: Partial<OpsTask> = {}): OpsTask {
  return {
    id: `t${no}`,
    title: `할 일 ${no}`,
    dueOn: "2026-12-05",
    exhibitionId: FAIR.id,
    assignee: null,
    status: "proposed",
    picked: true,
    source: "manual",
    recipeKey: null,
    slackTs: null,
    slackNo: no,
    doneAt: null,
    doneBy: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

type Block = { type: string; block_id?: string; elements?: Record<string, unknown>[]; text?: { text: string } };

describe("추천안 제안 블록", () => {
  it("맨 위 틀 고르기, 줄마다 체크박스와 날짜, 끝에 고른 것 확정", () => {
    const tasks = [
      row(1, { source: "auto", recipeKey: "D-7", title: "배치도 확인과 부스 올리기", dueOn: "2026-12-02" }),
      row(2, { source: "auto", recipeKey: "D-3", title: "카드뉴스 게시", dueOn: "2026-12-06", picked: false }),
      row(3, { source: "slack", title: "굿즈 사진 받기", dueOn: "2026-12-07" }),
    ];
    const msg = formatProposal({ fair: FAIR, plan: { templateId: TPL_BIG, skipped: ["참가 브랜드 인입"] }, templates: TEMPLATES, tasks });
    const blocks = msg.blocks as Block[];
    expect(msg.text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 3건(고른 것 2건)");
    expect(msg.text).toContain("문구전(12/9~12/12, 코엑스)");
    expect(msg.text).toContain("틀: 큰 박람회");
    expect(msg.text).toContain("마감이 이미 지난 단계 1건은 뺐어요(참가 브랜드 인입).");

    const select = blocks[1];
    expect(select.block_id).toBe(planBlockId(FAIR.id));
    expect(select.elements![0]).toMatchObject({ type: "static_select", action_id: TOKKI_TEMPLATE, initial_option: { value: TPL_BIG } });
    expect((select.elements![0].options as unknown[]).length).toBe(3);

    const steps = blocks.filter((b) => b.block_id?.startsWith("tokki_step:"));
    expect(steps.map((b) => b.block_id)).toEqual([stepBlockId("t1"), stepBlockId("t2"), stepBlockId("t3")]);
    const [box, date] = steps[0].elements!;
    expect(box).toMatchObject({ type: "checkboxes", action_id: TOKKI_PICK, initial_options: [{ value: "t1" }] });
    expect((box.options as { description: { text: string } }[])[0].description.text).toBe("D-7");
    expect(date).toMatchObject({ type: "datepicker", action_id: TOKKI_DUE, initial_date: "2026-12-02" });
    // 뺀 줄엔 initial_options를 아예 싣지 않는다(빈 배열은 슬랙이 받지 않는다).
    expect("initial_options" in steps[1].elements![0]).toBe(false);
    expect((steps[2].elements![0].options as { description: { text: string } }[])[0].description.text).toBe("스레드로 더함");

    const last = blocks.at(-1)!;
    expect(last.elements![0]).toMatchObject({ type: "button", action_id: TOKKI_CONFIRM, value: FAIR.id, style: "primary" });
    expect(JSON.stringify(last)).toContain("고른 2건을 할 일로 올려요");
    // 가운뎃점을 쓰지 않는다.
    expect(JSON.stringify(msg)).not.toContain("·");
  });

  it("줄이 많아도 블록 50개를 넘지 않는다: 40줄까지 고르기, 나머지는 글로", () => {
    const tasks = Array.from({ length: 55 }, (_, i) => row(i + 1));
    const msg = formatProposal({ fair: FAIR, plan: { templateId: TPL_BIG, skipped: [] }, templates: TEMPLATES, tasks });
    const blocks = msg.blocks as Block[];
    expect(blocks.length).toBeLessThanOrEqual(SLACK_MAX_BLOCKS);
    expect(blocks.filter((b) => b.block_id?.startsWith("tokki_step:"))).toHaveLength(TOKKI_MAX_PLAN_ROWS);
    const overflow = blocks.find((b) => b.type === "section" && b.text?.text.includes("41. 할 일 41"));
    expect(overflow?.text?.text).toContain("고르기는 위 40줄까지만 달려요");
    // 체크박스 하나에 옵션 하나라 옵션 10개 상한에 걸리지 않는다.
    for (const b of blocks) for (const e of b.elements ?? []) if (e.type === "checkboxes") expect((e.options as unknown[]).length).toBe(1);
  });

  it("긴 이름은 옵션 글자 75자 안으로 줄이고, 틀이 100개를 넘으면 지금 틀을 남기고 100개만 싣는다", () => {
    const long = "가".repeat(120);
    const many: OpsTemplate[] = Array.from({ length: 120 }, (_, i) => ({ ...TEMPLATES[0], id: `tpl-${i}`, name: `틀 ${i}`, isDefault: false }));
    const msg = formatProposal({ fair: FAIR, plan: { templateId: "tpl-110", skipped: [] }, templates: many, tasks: [row(1, { title: long })] });
    const blocks = msg.blocks as Block[];
    const select = blocks[1].elements![0] as { options: { value: string }[]; initial_option: { value: string } };
    expect(select.options).toHaveLength(TOKKI_MAX_TEMPLATE_OPTIONS);
    expect(select.options.some((o) => o.value === "tpl-110")).toBe(true);
    expect(select.initial_option.value).toBe("tpl-110");
    const opt = (blocks[2].elements![0].options as { text: { text: string } }[])[0];
    expect(opt.text.text.length).toBeLessThanOrEqual(75);
  });

  it("고른 틀이 지워졌으면 고르기만 두고 다시 고르라고 알린다", () => {
    const msg = formatProposal({ fair: FAIR, plan: { templateId: null, skipped: [] }, templates: TEMPLATES, tasks: [] });
    expect(msg.text).toContain("틀: 고른 틀이 지워졌어요.");
    expect("initial_option" in (msg.blocks[1] as Block).elements![0]).toBe(false);
    expect(msg.text).toContain("이 틀로 만들 단계가 없어요.");
  });

  it("block_id 읽기", () => {
    expect(parsePlanBlockId("tokki_step:task_1")).toEqual({ kind: "step", id: "task_1" });
    expect(parsePlanBlockId("tokki_plan:fair-1")).toEqual({ kind: "plan", id: "fair-1" });
    expect(parsePlanBlockId("tokki_confirm:fair-1")).toEqual({ kind: "confirm", id: "fair-1" });
    expect(parsePlanBlockId("tokki_line:x")).toBeNull();
    expect(parsePlanBlockId("tokki_step:")).toBeNull();
  });
});
