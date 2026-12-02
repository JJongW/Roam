// 어드민 할 일 입력 검사(0079). 화면과 API가 같은 스키마를 쓴다.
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
