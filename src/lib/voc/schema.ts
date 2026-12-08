import { z } from "zod";

/** 의견 글 길이(앞뒤 공백을 자른 뒤, 글자 수). DB check와 같다(0091 char_length). */
export const FEEDBACK_TEXT_MAX = 2000;

/** 글자 수. 이모지 하나를 둘로 세지 않게 코드 포인트로 센다(Postgres char_length와 같다). */
export function charCount(s: string): number {
  return [...s].length;
}

/**
 * `POST /api/feedback` 본문. **iOS와 같이 쓰는 계약**이라 이름과 모양을 바꾸지 않는다(`docs/api/feedback.md`).
 * 모르는 키는 버린다. 선택 칸은 빈 글이면 없는 것으로 본다.
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const feedbackInputSchema = z.object({
  entry: z.enum(["settings", "romi", "recap"]),
  text: z
    .string()
    .trim()
    .refine((v) => charCount(v) >= 1 && charCount(v) <= FEEDBACK_TEXT_MAX),
  platform: z.enum(["ios", "web"]),
  appVersion: optionalText(40),
  exhibitionSlug: optionalText(120),
  screen: optionalText(60),
  deviceId: optionalText(100),
});

export type FeedbackInput = z.infer<typeof feedbackInputSchema>;

/** 관리자 상태 바꾸기. */
export const vocStatusSchema = z.object({
  status: z.enum(["new", "read", "done"]),
});

/** 받은함 버튼 하나로 도는 순서: 새 의견 → 읽음 → 처리함 → 새 의견. */
export function nextVocStatus(s: "new" | "read" | "done"): "new" | "read" | "done" {
  return s === "new" ? "read" : s === "read" ? "done" : "new";
}

/** VOC 원문 상한(0097 voc_feedback text check). 앱 밖 출처만. */
export const VOC_ITEM_TEXT_MAX = 10_000;

/**
 * 관리자 "인스타 DM 붙여 넣기"(PRD 인터뷰 16). 원문은 앞뒤 공백만 자르고 그대로 넣는다.
 * 보낸 계정은 선택(적으면 목록에서 가린다).
 */
export const vocPasteSchema = z.object({
  text: z
    .string()
    .trim()
    .refine((v) => charCount(v) >= 1 && charCount(v) <= VOC_ITEM_TEXT_MAX, "붙여 넣은 글이 비었거나 너무 길어요"),
  author: optionalText(100),
  exhibitionSlug: optionalText(120),
});

export type VocPasteInput = z.infer<typeof vocPasteSchema>;
