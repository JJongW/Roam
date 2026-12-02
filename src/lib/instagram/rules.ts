import generated from "./dm-rules.generated.json";

/**
 * 인스타 댓글 → 자동 DM 규칙. 댓글에 키워드가 들어 있으면 그 규칙의 메시지를
 * 댓글 단 사람에게 DM(Private Reply)으로 한 번 보낸다.
 *
 * 규칙 원천은 Roam-design `docs/content/instagram/comment-dm-rules.json`이다(2026-11-30 Ted).
 * 여기 `dm-rules.generated.json`은 고정 커밋의 사본이라 손으로 고치지 않는다.
 * 바꾸려면 Roam-design PR → `npm run dm-rules:sync -- --commit <sha>` → 배포.
 *
 * 규칙이 켜지는 게시물은 두 가지로 고른다.
 * - `mediaIds`: 그 미디어 ID의 게시물.
 * - `captionIncludes`(2026-12-02): 캡션에 이 글이 **모두** 든 게시물. 캡션은 웹훅이 Graph API로 읽는다.
 * **둘 다 빈 규칙은 꺼진 규칙이다.** 모든 게시물에 반응하는 규칙은 두지 않는다
 * (2026-11-30, `ddp-map`이 모든 게시물의 "지도" 댓글을 잡던 충돌).
 * publicReply에 어떤 규칙의 키워드도 넣지 않는 것은 Roam-design 검사가 막는다.
 * 결정: docs/decisions/2026-12-02_댓글-DM-캡션으로-게시물-고르기.md
 */
export interface DmRule {
  id: string;
  /** 정규화(공백·문장부호 제거, 소문자) 후 부분 일치. */
  keywords: string[];
  /** 이 게시물들의 댓글에 반응한다. captionIncludes도 비면 꺼진 규칙. */
  mediaIds: string[];
  /** 캡션에 이 글이 모두 들어 있는 게시물의 댓글에도 반응한다(normalizeCaption 뒤 글자 그대로 부분 일치). */
  captionIncludes?: string[];
  /** DM 본문. Private Reply는 댓글당 한 번만 보낼 수 있다. */
  message: string;
  /** 댓글에 공개로 다는 답글(선택). DM이 메시지 요청함에 숨는 경우를 안내한다. */
  publicReply?: string;
}

export const DM_RULES_VERSION = "comment-dm-rules.v1";

/** captionIncludes는 둘 이상(행사 이름과 키워드 안내). 하나뿐이면 다른 행사 게시물에도 켜진다. */
export const MIN_CAPTION_INCLUDES = 2;

const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * comment-dm-rules.v1 문서를 읽어 **켜진 규칙만** 돌려준다. 버전이 다르면 전부 끈다.
 * 모양이 틀린 규칙과 mediaIds, captionIncludes가 둘 다 빈 규칙은 건너뛴다
 * (조용히 넓게 반응하는 것보다 안 보내는 게 낫다).
 */
export function loadDmRules(doc: unknown): DmRule[] {
  const d = doc as { version?: unknown; rules?: unknown };
  if (d?.version !== DM_RULES_VERSION || !Array.isArray(d.rules)) return [];
  const out: DmRule[] = [];
  for (const raw of d.rules as Array<Record<string, unknown>>) {
    if (typeof raw?.id !== "string" || typeof raw.message !== "string" || !raw.message.trim()) continue;
    if (!isStrList(raw.keywords) || raw.keywords.length === 0) continue;
    const mediaIds = raw.mediaIds === undefined ? [] : raw.mediaIds;
    if (!isStrList(mediaIds)) continue;
    let captionIncludes: string[] | undefined;
    if (raw.captionIncludes !== undefined) {
      const c = raw.captionIncludes;
      if (!isStrList(c) || c.length < MIN_CAPTION_INCLUDES || c.some((s) => !normalizeCaption(s))) continue;
      captionIncludes = c;
    }
    if (mediaIds.length === 0 && !captionIncludes) continue;
    out.push({
      id: raw.id,
      keywords: raw.keywords,
      mediaIds,
      ...(captionIncludes ? { captionIncludes } : {}),
      message: raw.message,
      ...(typeof raw.publicReply === "string" && raw.publicReply.trim() ? { publicReply: raw.publicReply } : {}),
    });
  }
  return out;
}

export const DM_RULES: DmRule[] = loadDmRules(generated);

/** 비교용 정규화 — 공백·문장부호·기호를 지우고 소문자로. "지 도!" → "지도". */
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

/**
 * 캡션 비교용 정규화. 문장부호는 **남긴다**(지우면 `"지도"`가 "지도에서 찾을 수 있어요"에도 맞는다).
 * 둥근 따옴표만 곧은 따옴표로 바꾸고(앱에서 올리면 키보드가 바꿀 수 있다), 줄바꿈과 겹친 빈칸은 빈칸 하나로.
 * Roam-design `tools/comment-dm-rules.mjs`의 normalizeCaption과 같다.
 */
export function normalizeCaption(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[“”„‟″＂]/g, '"')
    .replace(/[‘’‚‛′＇]/g, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

/** 캡션에 needles가 모두 들어 있는가. */
export function captionMatches(caption: string, needles: string[]): boolean {
  const c = normalizeCaption(caption);
  return needles.length > 0 && needles.every((n) => c.includes(normalizeCaption(n)));
}

/** 미디어 ID로 캡션을 읽는다. 실패하면 throw한다(캐시는 caption.ts). */
export type CaptionLookup = (mediaId: string) => Promise<string>;

/** 캡션을 읽지 못해 규칙을 판단할 수 없을 때. 이 댓글에는 보내지 않는다. */
export class CaptionLookupError extends Error {
  constructor(
    readonly mediaId: string,
    readonly reason: string,
  ) {
    super(`캡션 읽기 실패 media=${mediaId}: ${reason}`);
    this.name = "CaptionLookupError";
  }
}

/**
 * 댓글에 맞는 규칙을 찾는다.
 * 1. 키워드가 맞는 규칙만 본다(캡션을 읽기 전에 거른다 — 키워드 없는 댓글은 API를 부르지 않는다).
 * 2. `mediaIds`에 그 게시물이 든 규칙이 먼저다(네트워크 없음).
 * 3. 없으면 `captionIncludes`가 있는 규칙만 남기고, 그때 한 번 캡션을 읽어 모두 들어 있는 첫 규칙.
 * 캡션 읽기가 실패하면 `CaptionLookupError`를 던진다. 부르는 쪽은 보내지 않는다.
 */
export async function matchRule(
  text: string,
  mediaId: string | undefined,
  rules: DmRule[] = DM_RULES,
  getCaption?: CaptionLookup,
): Promise<DmRule | null> {
  const t = normalizeForMatch(text);
  if (!t || mediaId === undefined) return null;
  const byKeyword = rules.filter((r) => r.keywords.some((k) => t.includes(normalizeForMatch(k))));
  const byMedia = byKeyword.find((r) => r.mediaIds.includes(mediaId));
  if (byMedia) return byMedia;
  const byCaption = byKeyword.filter((r) => r.captionIncludes && r.captionIncludes.length > 0);
  if (byCaption.length === 0 || !getCaption) return null;
  let caption: string;
  try {
    caption = await getCaption(mediaId);
  } catch (e) {
    throw new CaptionLookupError(mediaId, e instanceof Error ? e.message : String(e));
  }
  return byCaption.find((r) => captionMatches(caption, r.captionIncludes!)) ?? null;
}
