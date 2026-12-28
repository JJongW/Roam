// /admin/brands/contacts "브랜드 연락 현황" — 순수 계산. I/O 없음.
//
// 한 줄 = 그 박람회의 출전(exhibition_participant) 하나. 부스는 있으면 붙는 선택 칸이다
// (2026-11-17 Ted: "브랜드가 우선, 부스는 그 이후"). 열쇠는 둘:
//   - 연락처와 VOC는 브랜드(exhibitorId)
//   - 회차별 허락(상태, 허락 범위, 체크리스트)은 출전(participantId)
// 저장 자리는 lib/brands/outreach-store.ts가 가린다. 목표 모양(정규화 초안 STEP 1)이 운영에 없으면
// 옛 brand_contact(부스 키)로 돌아가고, 그때 부스 없는 줄은 저장만 막힌다(`writable: false`).
import { CONTACT_STATUS_LABEL, CONTACT_STATUS_VIEW_LABEL } from "@/lib/brands/contact";
import { isEmail, normalizeHandle } from "@/lib/brands/outreach";
import { lastExchange, openRequest, ourTurn } from "@/lib/brands/contact-actions";
import type { ContactView } from "@/lib/brands/contact-actions";
import type { BrandContactLog, BrandContactStatus } from "@/lib/types";

/** 줄의 열쇠. 출전이 주인이고, 브랜드는 연락처의 주인, 부스는 있으면 붙는다. */
export interface ContactRef {
  participantId: string;
  exhibitorId: string;
  boothId: string | null;
}

/**
 * 인스타 계정이 어디서 왔고 얼마나 믿을 만한지.
 * - official: 부스나 브랜드의 공식 링크(주최 측 명단, 부스 정보)
 * - confirmed: 사람이 확정한 계정(연락에 쓴 계정, csv "확실")
 * - high: csv "높음"
 * - candidate: csv "후보" — 보내기 전에 프로필을 꼭 본다
 */
export const HANDLE_CONFIDENCES = ["official", "confirmed", "high", "candidate"] as const;
export type HandleConfidence = (typeof HANDLE_CONFIDENCES)[number];
export const HANDLE_CONFIDENCE_LABEL: Record<HandleConfidence, string> = {
  official: "공식 정보",
  confirmed: "확실",
  high: "높음",
  candidate: "후보",
};

/** 프로필 칸 출처에 남기는 신뢰도 표시(`handle-confidence:high`). 스키마에 칸이 없어 출처 목록에 둔다. */
export const CONFIDENCE_SOURCE_PREFIX = "handle-confidence:";

/** 저장 상태 순서. 앞 아홉 개는 숫자 키 1~9, 열 번째 늦은 답(2026-12-08)은 숫자 키 0이다(statusKey). */
export const STATUS_ORDER: BrandContactStatus[] = [
  "not-sent", "sent", "read", "replied", "granted", "partial", "declined", "no-reply", "withdrawn", "late",
];

/** 보드 숫자 키. 1~9 다음 열 번째는 0(키보드 줄 순서). 연락 수단 없음처럼 저장값이 아닌 것은 null. */
export function statusKey(s: BoardStatus): string | null {
  const i = (STATUS_ORDER as BoardStatus[]).indexOf(s);
  if (i < 0 || i > 9) return null;
  return String((i + 1) % 10);
}

/** 숫자 키 한 글자를 저장 상태로. 맞는 상태가 없으면 null. */
export function statusOfKey(k: string): BrandContactStatus | null {
  if (!/^[0-9]$/.test(k)) return null;
  return STATUS_ORDER[k === "0" ? 9 : Number(k) - 1] ?? null;
}

/**
 * 보드에 보이는 상태. 저장값(BrandContactStatus)은 그대로 두고, 안 보냄 가운데 보낼 연락 수단이
 * 하나도 없는 줄만 "연락 수단 없음"으로 따로 보인다(2026-11-28 Ted "아직 안보냄과 보낼 연락수단이
 * 없는 거랑은 구분 해야할 거같은데"). 연락처가 생기면 계산이 다시 "안 보냄"으로 돌린다.
 */
export type BoardStatus = BrandContactStatus | "no-channel";
export const BOARD_STATUS_ORDER: BoardStatus[] = ["not-sent", "no-channel", ...STATUS_ORDER.slice(1)];
/** 보드 화면의 상태 이름. sent는 "답 기다림"(2026-11-25), 화면에서만 계산하는 no-channel은 "연락 수단 없음"(2026-11-28). */
export const BOARD_STATUS_LABEL: Record<BoardStatus, string> = { ...CONTACT_STATUS_VIEW_LABEL, "no-channel": "연락 수단 없음" };

/** 보낼 수 있는 연락 수단 종류. 화면에 앞에서부터 보인다. */
export type ChannelKind = "instagram" | "email" | "x" | "other";
export const CHANNEL_LABEL: Record<ChannelKind, string> = { instagram: "인스타", email: "메일", x: "X", other: "기타" };

/** 보낸 뒤 이 날수를 넘기면 "답 없음 7일"로 올린다. */
export const OVERDUE_DAYS = 7;

export type ActionFlag = "overdue" | "reply-unprocessed" | "decision-pending" | "request-open";
export const ACTION_FLAG_LABEL: Record<ActionFlag, string> = {
  overdue: `보낸 지 ${OVERDUE_DAYS}일 넘게 답 없음`,
  "reply-unprocessed": "답장 왔는데 아직 답 안 함",
  "decision-pending": "허락 여부를 아직 안 골랐어요",
  "request-open": "수정이나 내려 달라는 요청",
};

export interface BoardRow {
  key: string;
  ref: ContactRef;
  /** 지금 저장할 수 있나. 목표 모양이면 늘 true, 옛 부스 키로 돌아가 있으면 부스가 있어야 한다. */
  writable: boolean;
  /** 이 브랜드는 더 연락하지 않는다(모든 박람회). */
  doNotContact: boolean;
  exhibitorId: string | null;
  name: string;
  code: string | null;
  handle: string | null;
  handleConfidence: HandleConfidence | null;
  /** 메일로 연락하는 곳. 연락 기록의 handle이 메일이면 여기로, 없으면 프로필 links 칸의 mailto 링크. */
  email: string | null;
  /** X 계정(소문자, @ 없이). 연락 기록 채널이 X면 그 계정, 없으면 프로필 links 칸의 X 링크. */
  x: string | null;
  /** 채널이 "기타"인 연락 기록의 계정(카카오 채널 등). 사람이 적은 값을 그대로 둔다. */
  otherContact: string | null;
  status: BrandContactStatus;
  sentAt: string | null;
  daysSinceSent: number | null;
  lastLog: Pick<BrandContactLog, "summary" | "kind" | "direction" | "occurredAt"> | null;
  /** 할 일 판단에 쓰는 기록 요약(문장 없이). 화면에서 동작 뒤 다시 계산할 때 쓴다. */
  logMeta: Pick<BrandContactLog, "direction" | "kind" | "occurredAt">[];
  allowedUse: string[];
  /** 일부 허락인 곳에서 아직 빠진 것(체크리스트와 허락 범위로 계산). 일부 허락이 아니면 null. */
  partialReason: string | null;
  items: string[];
  flags: ActionFlag[];
  /**
   * 서비스(앱과 웹 부스 상세)에 나가는 사진 수: 사람이 확인한 브랜드 사진 + 대표 부스의 주최 측 사진(같은 주소는 한 번).
   * 부스 사진 칸을 안 읽은 화면이면 null(모름). 2026-12-22 Ted 결정: 2장 미만이면 Roam이 따로 조사해 채운다.
   */
  servicePhotos: number | null;
}

/** 서비스에서 브랜드를 알아보려면 사진이 이만큼 있어야 한다(2026-12-22 Ted 결정). */
export const SERVICE_PHOTO_MIN = 2;
/** 사진 조사가 필요한 줄(수를 아는데 2장 미만). 모르면 false — 모름을 "필요"로 위장하지 않는다. */
export const needsPhotoResearch = (r: Pick<BoardRow, "servicePhotos">) => r.servicePhotos !== null && r.servicePhotos < SERVICE_PHOTO_MIN;

export type LogLite = Pick<BrandContactLog, "direction" | "kind" | "summary" | "occurredAt">;

export interface BoardSource {
  ref: ContactRef;
  name: string;
  code?: string | null;
  view: ContactView | null;
  writable: boolean;
  logs: LogLite[];
  /** 가능한 계정 후보, 앞일수록 우선. */
  handles: { value: string | null | undefined; confidence: HandleConfidence }[];
  /** 브랜드 프로필 links 칸의 X 링크. */
  profileX?: string | null;
  /** 브랜드 프로필 links 칸의 mailto 링크에서 꺼낸 메일. */
  profileEmail?: string | null;
  items?: string[];
  /** 서비스 사진 수(lib/brands/board-load.ts rowsFromStates가 센다). 모르면 null. */
  servicePhotos?: number | null;
}

/** YYYY-MM-DD 두 날짜 사이 날수. */
export function daysBetween(fromDate: string, today: string): number {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * 오늘 손댈 것.
 * - overdue: 보냄이나 읽음 상태로 보낸 지 7일을 넘김
 * - reply-unprocessed: 우리가 답할 차례. 상태가 답장, 보냄, 읽음, 답 없음 가운데 하나이고, 가장 최근에 오간 말
 *   (보냄과 받음, 내부 메모는 건너뜀)이 브랜드가 보낸 것이다(contact-actions.ts ourTurn, 2026-12-28 Ted).
 *   답장 상태인데 오간 말이 하나도 없으면(옛 기록) 우리가 답했는지 알 수 없어 여기 넣는다.
 *   늦은 답(late)은 처리를 끝낸 상태라 여기 들지 않는다(2026-12-08 Ted)
 * - decision-pending: 상태가 답장인데 우리가 이미 답했다(마지막 말이 우리 것이거나 답할 것 없음). 허락 여부만 남았다.
 *   현황판에만 보이고 우편펭귄 아침 목록에는 넣지 않는다(브랜드가 답할 차례라서)
 * - request-open: 받은 수정이나 내려 달라는 요청이 아직 처리 전(openRequest)
 */
export function actionFlags(
  c: Pick<ContactView, "status" | "sentAt"> | null,
  logs: Pick<BrandContactLog, "direction" | "kind" | "occurredAt">[],
  today: string,
): ActionFlag[] {
  const out: ActionFlag[] = [];
  const status = c?.status ?? "not-sent";
  if ((status === "sent" || status === "read") && c?.sentAt && daysBetween(c.sentAt, today) > OVERDUE_DAYS)
    out.push("overdue");
  const turn = ourTurn(logs);
  if (status === "replied") out.push(turn || !lastExchange(logs) ? "reply-unprocessed" : "decision-pending");
  else if ((status === "sent" || status === "read" || status === "no-reply") && turn) out.push("reply-unprocessed");
  if (openRequest(logs)) out.push("request-open");
  return out;
}

/**
 * 인스타 계정 후보 순서. 브랜드가 먼저고 부스는 나중이다(2026-11-17 Ted "브랜드가 우선, 부스는 그 이후").
 * 브랜드 프로필 links 칸 → 브랜드 공식 링크(exhibitor.instagram_url) → 대표 부스 링크.
 * 연락에 실제로 쓴 계정(view.handle)은 이보다도 앞이다(buildRow).
 */
export function handleCandidates(src: {
  profile: { url: string; confidence: HandleConfidence } | null;
  brandOfficial: string | null | undefined;
  booth: string | null | undefined;
}): BoardSource["handles"] {
  return [
    ...(src.profile ? [{ value: src.profile.url, confidence: src.profile.confidence }] : []),
    { value: src.brandOfficial, confidence: "official" as const },
    { value: src.booth, confidence: "official" as const },
  ];
}

/** `@abc`, `x.com/abc`, `https://twitter.com/abc?s=1` → `abc`. 모양이 아니면 null. */
export function normalizeXHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s || isEmail(s)) return null;
  const m = s.match(/(?:^|\/\/|\.)(?:x|twitter)\.com\/([^/?#\s]+)/i);
  if (m) s = m[1];
  else if (/[/:]/.test(s)) return null;
  s = s.replace(/^@/, "");
  if (["home", "intent", "share", "i", "messages"].includes(s.toLowerCase())) return null;
  return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s.toLowerCase() : null;
}

/** `mailto:a@b.kr?subject=..` → `a@b.kr`. */
export function emailFromMailto(url: string | null | undefined): string | null {
  const m = url?.trim().match(/^mailto:([^?]+)/i);
  if (!m) return null;
  let e = m[1];
  try {
    e = decodeURIComponent(e);
  } catch {
    // 잘못된 % 표기는 그대로 둔다.
  }
  e = e.trim();
  return isEmail(e) ? e : null;
}

/** 연락 기록(컨택) 한 줄이 쥐고 있는 연락 수단. 계정 모양과 채널로 가른다. */
function meansFromContact(c: Pick<ContactView, "handle" | "channel"> | null) {
  const raw = c?.handle?.trim() || null;
  const email = isEmail(raw) ? raw : null;
  const x = c?.channel === "x" ? normalizeXHandle(raw) : null;
  const other = c?.channel === "other" && raw && !email ? raw : null;
  return { email, x, other };
}

/** 이 줄에 보낼 연락 수단이 있는 종류, 화면 순서대로(인스타 → 메일 → X → 기타). */
export function channelsOf(r: Pick<BoardRow, "handle" | "email" | "x" | "otherContact">): ChannelKind[] {
  const out: ChannelKind[] = [];
  if (r.handle) out.push("instagram");
  if (r.email) out.push("email");
  if (r.x) out.push("x");
  if (r.otherContact) out.push("other");
  return out;
}

export const hasChannel = (r: Pick<BoardRow, "handle" | "email" | "x" | "otherContact">) => channelsOf(r).length > 0;

/** 보드에 보일 상태. 안 보냄이면서 연락 수단이 하나도 없으면 "연락 수단 없음". */
export function boardStatus(r: Pick<BoardRow, "status" | "handle" | "email" | "x" | "otherContact">): BoardStatus {
  return r.status === "not-sent" && !hasChannel(r) ? "no-channel" : r.status;
}

export function buildRow(s: BoardSource, today: string): BoardRow {
  const c = s.view;
  const contactHandle = c?.handle ?? null;
  let handle: string | null = null;
  let handleConfidence: HandleConfidence | null = null;
  const candidates = [
    { value: contactHandle, confidence: "confirmed" as HandleConfidence },
    ...s.handles,
  ];
  for (const h of candidates) {
    const n = normalizeHandle(h.value);
    if (n) {
      handle = n;
      handleConfidence = h.confidence;
      break;
    }
  }
  const latest = [...s.logs].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  const fromContact = meansFromContact(c);
  return {
    key: s.ref.participantId,
    ref: s.ref,
    writable: s.writable,
    doNotContact: c?.doNotContact ?? false,
    exhibitorId: s.ref.exhibitorId,
    name: s.name,
    code: s.code ?? null,
    handle,
    handleConfidence,
    email: fromContact.email ?? (isEmail(s.profileEmail) ? s.profileEmail!.trim() : null),
    x: fromContact.x ?? normalizeXHandle(s.profileX),
    otherContact: fromContact.other,
    status: c?.status ?? "not-sent",
    sentAt: c?.sentAt ?? null,
    daysSinceSent: c?.sentAt ? daysBetween(c.sentAt, today) : null,
    lastLog: latest
      ? { summary: latest.summary, kind: latest.kind, direction: latest.direction, occurredAt: latest.occurredAt }
      : null,
    logMeta: s.logs.map((l) => ({ direction: l.direction, kind: l.kind, occurredAt: l.occurredAt })),
    allowedUse: c?.allowedUse ?? [],
    partialReason: partialReason(c?.status ?? "not-sent", c?.checklist, c?.allowedUse ?? []),
    items: s.items ?? [],
    flags: actionFlags(c, s.logs, today),
    servicePhotos: s.servicePhotos ?? null,
  };
}

/** 저장 결과(컨택, 새 기록 한 줄)를 줄에 반영한다 — 2천 줄을 다시 읽지 않으려고. */
export function applyContactResult(row: BoardRow, contact: ContactView, log: LogLite | null, today: string): BoardRow {
  const logMeta = log
    ? [...row.logMeta, { direction: log.direction, kind: log.kind, occurredAt: log.occurredAt }]
    : row.logMeta;
  const lastLog =
    log && (!row.lastLog || log.occurredAt >= row.lastLog.occurredAt)
      ? { summary: log.summary, kind: log.kind, direction: log.direction, occurredAt: log.occurredAt }
      : row.lastLog;
  const h = normalizeHandle(contact.handle);
  const fromContact = meansFromContact(contact);
  return {
    ...row,
    handle: h ?? row.handle,
    handleConfidence: h ? "confirmed" : row.handleConfidence,
    email: fromContact.email ?? row.email,
    x: fromContact.x ?? row.x,
    otherContact: fromContact.other ?? row.otherContact,
    doNotContact: contact.doNotContact,
    status: contact.status,
    sentAt: contact.sentAt,
    daysSinceSent: contact.sentAt ? daysBetween(contact.sentAt, today) : null,
    lastLog,
    logMeta,
    allowedUse: contact.allowedUse,
    partialReason: partialReason(contact.status, contact.checklist, contact.allowedUse),
    flags: actionFlags(contact, logMeta, today),
  };
}

/**
 * 2026-11-25 Ted: "일부 허락은 이유를 좀 적어주면 좋겠다".
 * 일부 허락인 곳만, 체크리스트(이미지 받음, 글 내용 받음)와 허락 범위를 보고 아직 빠진 것을 짧게 적는다.
 * 사진 칩 없이 "글 사용"만 있으면 사진 없이 글로만 소개하는 곳이다.
 */
export function partialReason(
  status: BrandContactStatus,
  checklist: Record<string, string | boolean | null | undefined> | null | undefined,
  allowedUse: string[],
): string | null {
  if (status !== "partial") return null;
  const has = (k: string) => Boolean(checklist?.[k]);
  const photoOk = has("image-received") || allowedUse.includes("account-photo");
  const textOnly = allowedUse.includes("text") && !allowedUse.includes("account-photo") && !allowedUse.includes("sent-photo");
  const parts: string[] = [];
  if (textOnly && !has("image-received")) parts.push("사진 없이 글로만 소개");
  else if (!photoOk) parts.push("사진 아직");
  if (!has("text-received") && !textOnly) parts.push("소개 글 아직");
  return parts.length > 0 ? parts.join(", ") : "허락 범위 확인";
}

export interface Funnel {
  total: number;
  byStatus: Record<BrandContactStatus, number>;
  /** 보드에 보이는 상태별 개수. "안 보냄"과 "연락 수단 없음"을 나눠 센다(합은 byStatus["not-sent"]). */
  byBoardStatus: Record<BoardStatus, number>;
  flags: Record<ActionFlag, number>;
  /** 할 일 표시가 하나라도 붙은 브랜드 수. 한 브랜드가 표시를 여럿 가질 수 있어 flags 합과 다르다.
   *  관리자 홈의 "브랜드 연락 할 일" 숫자가 이것이다. */
  todo: number;
  /** 보낼 연락 수단(인스타, 메일, X, 기타)이 하나도 없는 줄 수. 상태와 무관하다. */
  noHandle: number;
  readOnly: number;
  /** 서비스 사진이 2장 미만인 줄 수(사진 조사 필요). */
  photoResearch: number;
}

export function funnel(rows: BoardRow[]): Funnel {
  const byStatus = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<BrandContactStatus, number>;
  const byBoardStatus = Object.fromEntries(BOARD_STATUS_ORDER.map((s) => [s, 0])) as Record<BoardStatus, number>;
  const flags: Record<ActionFlag, number> = { overdue: 0, "reply-unprocessed": 0, "decision-pending": 0, "request-open": 0 };
  let noHandle = 0;
  let readOnly = 0;
  let todo = 0;
  let photoResearch = 0;
  for (const r of rows) {
    if (needsPhotoResearch(r)) photoResearch++;
    byStatus[r.status]++;
    byBoardStatus[boardStatus(r)]++;
    if (r.flags.length > 0) todo++;
    for (const f of r.flags) flags[f]++;
    if (!hasChannel(r)) noHandle++;
    if (!r.writable) readOnly++;
  }
  return { total: rows.length, byStatus, byBoardStatus, flags, todo, noHandle, readOnly, photoResearch };
}

export interface BoardFilter {
  q?: string;
  /** 보드에 보이는 상태로 거른다. "not-sent"는 연락 수단 있는 안 보냄만, "no-channel"은 없는 쪽만. */
  statuses?: BoardStatus[];
  /** 보낼 연락 수단(인스타, 메일, X, 기타)이 있나. */
  hasHandle?: boolean;
  confidence?: HandleConfidence | "none";
  flag?: ActionFlag;
  /** true면 사진 조사가 필요한 줄만(서비스 사진 2장 미만). */
  photoResearch?: boolean;
}

export function filterRows(rows: BoardRow[], f: BoardFilter): BoardRow[] {
  const q = f.q?.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.statuses?.length && !f.statuses.includes(boardStatus(r))) return false;
    if (f.hasHandle !== undefined && hasChannel(r) !== f.hasHandle) return false;
    if (f.confidence === "none" ? r.handleConfidence !== null : f.confidence && r.handleConfidence !== f.confidence)
      return false;
    if (f.flag && !r.flags.includes(f.flag)) return false;
    if (f.photoResearch && !needsPhotoResearch(r)) return false;
    if (q && ![r.name, r.code ?? "", r.handle ?? "", r.email ?? "", r.x ?? ""].some((s) => s.toLowerCase().includes(q))) return false;
    return true;
  });
}

export type SortKey = "name" | "code" | "status" | "days" | "recent";
export const SORT_LABEL: Record<SortKey, string> = {
  name: "이름순",
  code: "부스 번호순",
  status: "상태순",
  days: "보낸 지 오래된 순",
  recent: "최근 기록순",
};

export function sortRows(rows: BoardRow[], key: SortKey): BoardRow[] {
  const byName = (a: BoardRow, b: BoardRow) => a.name.localeCompare(b.name, "ko");
  const cmp: Record<SortKey, (a: BoardRow, b: BoardRow) => number> = {
    name: byName,
    // 부스 없는 줄은 뒤로.
    code: (a, b) =>
      (a.code ? 0 : 1) - (b.code ? 0 : 1) ||
      (a.code ?? "").localeCompare(b.code ?? "", "ko", { numeric: true }) ||
      byName(a, b),
    status: (a, b) => BOARD_STATUS_ORDER.indexOf(boardStatus(a)) - BOARD_STATUS_ORDER.indexOf(boardStatus(b)) || byName(a, b),
    days: (a, b) => (b.daysSinceSent ?? -1) - (a.daysSinceSent ?? -1) || byName(a, b),
    recent: (a, b) => (b.lastLog?.occurredAt ?? "").localeCompare(a.lastLog?.occurredAt ?? "") || byName(a, b),
  };
  return [...rows].sort(cmp[key]);
}

export const statusLabel = (s: BrandContactStatus) => CONTACT_STATUS_LABEL[s];
