// 어드민 할 일 입력 검사(0079, 0081). 화면과 API가 같은 스키마를 쓴다.
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "날짜는 YYYY-MM-DD로 적어 주세요");
const title = z.string().trim().min(1, "할 일을 적어 주세요").max(120);
const assignee = z.string().trim().max(60).nullable();

export const opsTaskCreateSchema = z.object({
  title,
  dueOn: date,
  exhibitionId: z.string().min(1).nullable().optional(),
  assignee: assignee.optional(),
});

/** 부분 수정. default()를 쓰지 않는다 — 안 보낸 칸이 빈 값으로 생기면 안 된다(CLAUDE.md). */
export const opsTaskPatchSchema = z
  .object({
    title,
    dueOn: date,
    exhibitionId: z.string().min(1).nullable(),
    assignee,
    status: z.enum(["open", "done"]),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "고칠 칸이 없어요");

// 할 일 틀(0081). 어드민 틀 편집 화면과 API가 같은 스키마를 쓴다.
/** 틀 하나에 단계는 30개까지. 슬랙 추천안은 블록 50개 한도라 고르기를 40줄까지 단다(lib/tokki/plan-format.ts). */
export const TEMPLATE_MAX_STEPS = 30;

const templateStep = z.object({
  /** 이미 있는 단계의 열쇠. 새로 더한 단계는 비워 보내면 서버가 붙인다. */
  key: z
    .string()
    .regex(/^[A-Za-z0-9+_-]{1,40}$/)
    .nullable()
    .optional(),
  title,
  from: z.enum(["start", "end"]),
  offset: z.number().int().min(-365).max(365),
  /** 기본 담당(12-22). 비우면 담당 없이 만든다. */
  assignee: z.string().trim().max(60).nullable().optional(),
});

export const opsTemplateSchema = z.object({
  name: z.string().trim().min(1, "틀 이름을 적어 주세요").max(40),
  steps: z
    .array(templateStep)
    .min(1, "단계를 하나 이상 넣어 주세요")
    .max(TEMPLATE_MAX_STEPS, `단계는 ${TEMPLATE_MAX_STEPS}개까지예요`)
    .refine((steps) => {
      const keys = steps.map((s) => s.key).filter(Boolean);
      return new Set(keys).size === keys.length;
    }, "같은 열쇠의 단계가 둘 있어요"),
  isDefault: z.boolean().optional(),
});

// 박람회 하나의 제안 고치기(어드민). 슬랙 추천안의 틀 고르기, 넣기와 빼기, 마감, 확정과 같은 일이다.
export const opsPlanActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("template"), templateId: z.string().min(1) }),
  z.object({ action: z.literal("pick"), taskId: z.string().min(1), picked: z.boolean() }),
  z.object({ action: z.literal("due"), taskId: z.string().min(1), dueOn: date }),
  z.object({ action: z.literal("add"), title, dueOn: date }),
  z.object({ action: z.literal("confirm") }),
]);
export type OpsPlanAction = z.infer<typeof opsPlanActionSchema>;
