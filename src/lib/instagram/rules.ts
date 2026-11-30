import generated from "./dm-rules.generated.json";

/**
 * 인스타 댓글 → 자동 DM 규칙. 댓글에 키워드가 들어 있으면 그 규칙의 메시지를
 * 댓글 단 사람에게 DM(Private Reply)으로 한 번 보낸다.
 *
 * 규칙 원천은 Roam-design `docs/content/instagram/comment-dm-rules.json`이다(2026-11-30 Ted).
 * 여기 `dm-rules.generated.json`은 고정 커밋의 사본이라 손으로 고치지 않는다.
 * 바꾸려면 Roam-design PR → `npm run dm-rules:sync -- --commit <sha>` → 배포.
 *
 * **mediaIds가 빈 규칙은 꺼진 규칙이다.** 모든 게시물에 반응하는 규칙은 두지 않는다
 * (2026-11-30, `ddp-map`이 모든 게시물의 "지도" 댓글을 잡던 충돌).
 * publicReply에 어떤 규칙의 키워드도 넣지 않는 것은 Roam-design 검사가 막는다.
 */
export interface DmRule {
  id: string;
  /** 정규화(공백·문장부호 제거, 소문자) 후 부분 일치. */
  keywords: string[];
  /** 이 게시물들의 댓글에만 반응한다. 비면 꺼진 규칙. */
  mediaIds: string[];
  /** DM 본문. Private Reply는 댓글당 한 번만 보낼 수 있다. */
  message: string;
  /** 댓글에 공개로 다는 답글(선택). DM이 메시지 요청함에 숨는 경우를 안내한다. */
  publicReply?: string;
}

export const DM_RULES_VERSION = "comment-dm-rules.v1";

const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * comment-dm-rules.v1 문서를 읽어 **켜진 규칙만** 돌려준다. 버전이 다르면 전부 끈다.
 * 모양이 틀린 규칙과 mediaIds가 빈 규칙은 건너뛴다(조용히 넓게 반응하는 것보다 안 보내는 게 낫다).
 */
export function loadDmRules(doc: unknown): DmRule[] {
  const d = doc as { version?: unknown; rules?: unknown };
  if (d?.version !== DM_RULES_VERSION || !Array.isArray(d.rules)) return [];
  const out: DmRule[] = [];
  for (const raw of d.rules as Array<Record<string, unknown>>) {
    if (typeof raw?.id !== "string" || typeof raw.message !== "string" || !raw.message.trim()) continue;
    if (!isStrList(raw.keywords) || raw.keywords.length === 0) continue;
    if (!isStrList(raw.mediaIds) || raw.mediaIds.length === 0) continue;
    out.push({
      id: raw.id,
      keywords: raw.keywords,
      mediaIds: raw.mediaIds,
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

export function matchRule(
  text: string,
  mediaId: string | undefined,
  rules: DmRule[] = DM_RULES,
): DmRule | null {
  const t = normalizeForMatch(text);
  if (!t) return null;
  return (
    rules.find(
      (r) =>
        mediaId !== undefined &&
        r.mediaIds.includes(mediaId) &&
        r.keywords.some((k) => t.includes(normalizeForMatch(k))),
    ) ?? null
  );
}
