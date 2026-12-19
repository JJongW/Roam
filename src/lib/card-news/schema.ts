// 카드뉴스 편(0084) 입력 검사. 헤더가 고치는 파일(card-news.v1)과 어드민 API가 같이 쓴다.
// 부분 수정 스키마엔 default()를 쓰지 않는다 — 안 보낸 칸이 빈 값으로 생기면 안 된다(CLAUDE.md).
import { z } from "zod";
import { CARD_NEWS_CONFIRMS, CARD_NEWS_STATUSES } from "@/lib/types";

/** 시각은 시간대가 붙은 ISO(예: 2026-12-04T10:00:00+09:00). 시간대 없는 글자는 받지 않는다(UTC로 잘못 읽힌다). */
const instant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, "시각은 2026-12-04T10:00:00+09:00처럼 시간대까지 적어 주세요")
  .refine((s) => !Number.isNaN(Date.parse(s)), "시각을 읽지 못했어요");

const status = z.enum(CARD_NEWS_STATUSES);
const confirm = z.enum(CARD_NEWS_CONFIRMS);
const title = z.string().trim().min(1, "제목을 적어 주세요").max(80);
const note = z.string().trim().max(500);
const slide = z.number().int().min(1).max(20);

/**
 * 파일 속 브랜드 한 줄. participantId를 모르면 null로 두고 name만 적는다 —
 * `--apply` 때 그 박람회 출전 표기 이름으로 찾고, 못 찾으면 쓰지 않고 알린다.
 */
export const cardNewsFileBrandSchema = z.object({
  participantId: z.string().min(1).nullable(),
  name: z.string().trim().min(1),
  slideNo: slide.nullable().optional(),
  confirm,
  note: z.string().trim().max(300).nullable().optional(),
});
export type CardNewsFileBrand = z.infer<typeof cardNewsFileBrandSchema>;

/** 파일 속 편 하나. 적지 않은 칸은 DB 값을 그대로 둔다. null은 비운다. */
export const cardNewsFileEpisodeSchema = z.object({
  no: z.number().int().min(1),
  title,
  status,
  slideCount: slide.nullable().optional(),
  plannedAt: instant.nullable().optional(),
  /** 올릴 시각이 달력 자리용 임시값(0100). card-news:runs가 편성표 제안에만 적는다. */
  plannedTentative: z.boolean().optional(),
  postedAt: instant.nullable().optional(),
  permalink: z.string().url().nullable().optional(),
  mediaId: z.string().regex(/^\d+$/, "media id는 숫자예요").nullable().optional(),
  exportDir: z.string().min(1).nullable().optional(),
  note: note.nullable().optional(),
  brands: z.array(cardNewsFileBrandSchema).optional(),
});
export type CardNewsFileEpisode = z.infer<typeof cardNewsFileEpisodeSchema>;

/** data/card-news/<박람회 slug>.json. */
export const cardNewsFileSchema = z
  .object({
    version: z.literal("card-news.v1"),
    exhibitionId: z.string().min(1),
    slug: z.string().regex(/^[a-z0-9-]+$/),
    episodes: z.array(cardNewsFileEpisodeSchema),
  })
  .superRefine((f, ctx) => {
    const seen = new Set<number>();
    for (const [i, e] of f.episodes.entries()) {
      if (seen.has(e.no)) ctx.addIssue({ code: "custom", path: ["episodes", i, "no"], message: `${e.no}편이 두 번 있어요` });
      seen.add(e.no);
      const ids = new Set<string>();
      for (const [j, b] of (e.brands ?? []).entries()) {
        const k = b.participantId ?? `name:${b.name}`;
        if (ids.has(k)) ctx.addIssue({ code: "custom", path: ["episodes", i, "brands", j], message: `${e.no}편에 ${b.name}이 두 번 있어요` });
        ids.add(k);
      }
    }
  });
export type CardNewsFile = z.infer<typeof cardNewsFileSchema>;

/** 어드민에서 편 하나 고치기. 누르는 것만 받는다(상태, 올릴 시각, 올림 표시, 메모). */
export const cardNewsEpisodeActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status"), status }),
  z.object({ action: z.literal("plan"), plannedAt: instant.nullable() }),
  z.object({
    action: z.literal("posted"),
    postedAt: instant,
    permalink: z.string().url().nullable().optional(),
  }),
  z.object({ action: z.literal("note"), note: note.nullable() }),
  z.object({ action: z.literal("brand"), participantId: z.string().min(1), confirm }),
  // 편에 브랜드 넣기와 빼기(2026-12-16). 출전 id나 그 박람회 출전 표기 이름 하나로 고른다. 넣을 때 확답은 고른 값, 기본은 답 기다림.
  z
    .object({
      action: z.literal("addBrand"),
      participantId: z.string().trim().min(1).optional(),
      name: z.string().trim().min(1).max(120).optional(),
      confirm: confirm.default("sent"),
    })
    .refine((v) => Boolean(v.participantId) !== Boolean(v.name), { message: "출전 id나 이름 중 하나만 보내 주세요" }),
  z.object({ action: z.literal("removeBrand"), participantId: z.string().min(1) }),
  // 이미 올린 게시물을 편에 잇는다(0088, 콘텐츠 > 인스타 게시물 잇기). null이면 잇기를 푼다.
  z.object({ action: z.literal("media"), mediaId: z.string().regex(/^\d{5,40}$/, "media id는 숫자예요").nullable() }),
  // 목록에 아직 없는 게시물을 주소(https://www.instagram.com/p/…)나 media id로 잇는다. 읽기는 서버(lib/instagram/media-lookup.ts).
  z.object({ action: z.literal("mediaRef"), ref: z.string().trim().min(1, "게시물 주소나 media id를 넣어 주세요").max(300) }),
]);
export type CardNewsEpisodeAction = z.infer<typeof cardNewsEpisodeActionSchema>;

/** ig:publish --episode <박람회 slug>:<번호>. 틀리면 null. */
export function parseEpisodeRef(ref: string): { slug: string; no: number } | null {
  const m = /^([a-z0-9-]+):(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const no = Number(m[2]);
  return no >= 1 ? { slug: m[1], no } : null;
}

/**
 * 게시 승인(0086, 관리자 > 콘텐츠). 화면이 본 것을 같이 보낸다: 승인할 올릴 시각, 미리보기를 만든 시각,
 * 본 장 수, 캡션을 끝까지 읽었는지. 서버가 지금 기록과 다시 맞춰 본다(그사이 바뀌었으면 거절).
 */
export const cardNewsApprovalSchema = z.object({
  episodeId: z.string().min(1),
  plannedAt: instant,
  previewPreparedAt: z.string().min(1),
  seenSlides: z.number().int().min(0).max(20),
  captionRead: z.boolean(),
});
export type CardNewsApprovalInput = z.infer<typeof cardNewsApprovalSchema>;
