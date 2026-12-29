// Aside와 우편펭귄이 #연락에서 주고받는 두 형식. 순수.
//
// Aside(따로 도는 프로그램)가 메일(roam.ai.kr@gmail.com)과 인스타 DM을 읽고 보낸다. 펭귄은 Gmail과 인스타를 읽지 않는다
// (2026-12-02 Ted). 둘은 슬랙 글로만 만난다. 형식을 바꾸면 docs/slack/aside-penguin.md도 같이 고친다.
//
// Aside는 Ted 슬랙 계정으로 쓰고 글마다 맨 앞에 [Aside]를 붙인다(2026-12-22 Ted 결정). 아래 형식은 머리말을 뗀 본문이다.
// 1) 새 연락 올리기(Aside → #연락, 채널에 새 글):
//      [새 연락]
//      종류: 메일                  (메일 | 인스타)
//      보낸 곳: hello@brand.kr     (메일 주소, 인스타는 @계정)
//      브랜드: 일미터               (선택. 알면 적는다)
//      제목: 사진 사용 문의         (선택. 메일만)
//      답: 필요 없음                (선택. 감사 인사, 하트, "잘 봤습니다", 카드 확인처럼 답할 게 없는 말일 때만)
//      ---
//      받은 글 원문
//
// 2) 보내 달라고 넘기기(펭귄 → Aside, 초안 스레드): handoffText()가 만든다. 첫 줄이 "[보내 주세요] <@Aside>".
//
// 3) 보낸 뒤 답(Aside → 같은 스레드): `보냄` 한 단어. 못 보냈으면 `못 보냄: 이유`.

export type AsideKind = "email" | "instagram";

export const ASIDE_KIND_LABEL: Record<AsideKind, string> = { email: "메일", instagram: "인스타" };

export interface AsideInbound {
  kind: AsideKind;
  /** 메일 주소나 인스타 계정(@ 없이 소문자). */
  from: string;
  brand: string | null;
  subject: string | null;
  body: string;
  /** `답: 필요 없음`. 답할 필요 없는 말(상태를 바꾸지 않고 아침 목록에 넣지 않는다). */
  noReply: boolean;
}

/** `답:` 칸에서 답할 필요 없다는 뜻으로 읽는 값. */
const NO_REPLY_VALUE = /^(필요\s*없음|없음|안\s*해도\s*됨)$/;

export const NEW_CONTACT_HEAD = "[새 연락]";
/**
 * Aside 글 머리말(2026-12-22 Ted 결정). Aside는 Ted 슬랙 계정으로 쓰고 글 맨 앞에 이것을 붙인다.
 * Ted 계정 글 가운데 이것으로 시작하는 글만 Aside 글이다. 나머지 Ted 글은 사람 말이다.
 */
export const ASIDE_HEAD = "[Aside]";

/** 머리말 [Aside](대소문자 상관없음)를 뗀 본문. 머리말이 없으면 null. 머리말 뒤 같은 줄 빈칸이나 줄바꿈 하나까지 뗀다. */
export function stripAsideHead(text: string): string | null {
  const m = /^\s*\[aside\][ \t]*(\r?\n)?/i.exec(text);
  return m ? text.slice(m[0].length) : null;
}

export const HANDOFF_HEAD = "[보내 주세요]";

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** 슬랙이 바꿔 보내는 표기(<mailto:a@b|a@b>, <https://..|..>, &amp;)를 되돌린다. */
function unslack(s: string): string {
  return s
    .replace(/<mailto:([^|>]+)(\|[^>]*)?>/g, "$1")
    .replace(/<(https?:\/\/[^|>]+)\|([^>]*)>/g, "$2")
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

export type AsideParse = { ok: true; inbound: AsideInbound } | { ok: false; reason: string } | null;

/**
 * Aside의 새 연락 글. 첫 줄이 [새 연락]이 아니면 null(이 형식이 아님).
 * 첫 줄은 맞는데 칸이 빠졌으면 reason — 펭귄이 그 스레드에 무엇이 빠졌는지 답한다.
 */
export function parseAsideInbound(text: string): AsideParse {
  const lines = unslack(text).split(/\r?\n/);
  if (lines[0]?.trim() !== NEW_CONTACT_HEAD) return null;
  const sep = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (sep < 0) return { ok: false, reason: "`---` 줄이 없어요(그 아래가 받은 글이에요)" };
  const fields = new Map<string, string>();
  for (const l of lines.slice(1, sep)) {
    const m = /^\s*([^:：]+)[:：]\s*(.*)$/.exec(l);
    if (m) fields.set(m[1].trim(), m[2].trim());
  }
  const body = lines.slice(sep + 1).join("\n").trim();
  const kindRaw = fields.get("종류") ?? "";
  const kind: AsideKind | null = kindRaw === "메일" ? "email" : kindRaw === "인스타" ? "instagram" : null;
  if (!kind) return { ok: false, reason: "`종류: 메일`이나 `종류: 인스타`가 없어요" };
  const fromRaw = (fields.get("보낸 곳") ?? "").trim();
  let from: string | null = null;
  if (kind === "email" && EMAIL.test(fromRaw)) from = fromRaw.toLowerCase();
  if (kind === "instagram") {
    const h = fromRaw.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "");
    if (/^[A-Za-z0-9._]{1,30}$/.test(h)) from = h.toLowerCase();
  }
  if (!from) return { ok: false, reason: kind === "email" ? "`보낸 곳`에 메일 주소가 없어요" : "`보낸 곳`에 @인스타계정이 없어요" };
  if (!body) return { ok: false, reason: "`---` 아래 받은 글이 비었어요" };
  return {
    ok: true,
    inbound: {
      kind,
      from,
      brand: fields.get("브랜드") || null,
      subject: kind === "email" ? fields.get("제목") || null : null,
      body,
      noReply: NO_REPLY_VALUE.test((fields.get("답") ?? "").replace(/[.。]+$/, "").trim()),
    },
  };
}

export type AsideSentReply = { kind: "sent" } | { kind: "failed"; reason: string } | null;

/** 초안 스레드에서 Aside의 답. `보냄` 또는 `못 보냄: 이유`. 아니면 null. */
export function parseAsideSent(text: string): AsideSentReply {
  const t = unslack(text).replace(/<@[A-Z0-9]+>/g, " ").replace(/\s+/g, " ").trim().replace(/[.!。]+$/, "");
  if (t === "보냄" || t === "보냈어요") return { kind: "sent" };
  const m = /^못 ?보냄\s*[:：]?\s*(.*)$/.exec(t);
  if (m) return { kind: "failed", reason: m[1].trim() || "이유 없음" };
  return null;
}

export interface HandoffInput {
  asideUserId: string;
  kind: AsideKind;
  to: string;
  brand: string;
  subject: string | null;
  draftId: string;
  body: string;
}

/** 보낼 곳 표기. 메일은 주소, 인스타는 @계정. */
export const recipientLabel = (kind: AsideKind, to: string) => (kind === "email" ? to : `@${to.replace(/^@/, "")}`);

/** 펭귄이 Aside에게 넘기는 글. Aside는 첫 줄 [보내 주세요]와 자기 멘션으로 알아본다. */
export function handoffText(h: HandoffInput): string {
  return [
    `${HANDOFF_HEAD} <@${h.asideUserId}>`,
    `종류: ${ASIDE_KIND_LABEL[h.kind]}`,
    `받는 곳: ${recipientLabel(h.kind, h.to)}`,
    `브랜드: ${h.brand}`,
    ...(h.kind === "email" && h.subject ? [`제목: ${/^re:/i.test(h.subject) ? h.subject : `Re: ${h.subject}`}`] : []),
    `초안: ${h.draftId}`,
    "---",
    h.body.trim(),
    "---",
    "보낸 뒤 이 스레드에 `[Aside] 보냄`이라고 답해 주세요. 못 보냈으면 `[Aside] 못 보냄: 이유`라고 남겨 주세요.",
  ].join("\n");
}
