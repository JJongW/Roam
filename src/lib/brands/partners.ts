// 관리자 > 브랜드 파트너(2026-12-07 PRD 인터뷰 11, 시안 A). 순수 계산, I/O 없음(partners-load.ts가 읽어 넘긴다).
//
// 원칙
// - 허락은 출전(브랜드 × 행사)마다 따로다. 지난 행사의 허락을 다음 행사로 넘기지 않는다. 다음 행사에 기록이 없으면 "아직 안 물음"이다.
// - 지난 행사에서 거절했고 다음 행사 명단에 있으면 "다시 연락할 곳"이다. 지난 거절을 옆에 같이 보여 준다.
// - 연락 금지는 브랜드 전체(모든 행사)에 걸린다(brand_outreach.do_not_contact). 연락 금지면 다시 연락할 곳에서 뺀다.
// - 숫자와 글은 기록만 쓴다. 기록이 없으면 "기록 없음"이다.
import { ALLOWED_USE_LABEL, CONTACT_STATUS_VIEW_LABEL } from "@/lib/brands/contact";
import { CARD_NEWS_STATUS_LABEL } from "@/lib/card-news/model";
import { linkBrands, type LinkRow } from "@/lib/brands/links";
import type { BrandContactStatus, CardNewsEpisode, Exhibition, ExhibitorGraph } from "@/lib/types";

export type PartnerTone = "ok" | "warn" | "bad" | "off" | "accent";

/** 출전 하나의 허락 기록(participant_permission, 옛 길이면 brand_contact). 없으면 아직 안 물은 것. */
export interface PermissionRecord {
  status: BrandContactStatus;
  sentAt: string | null;
  reply: string | null;
  allowedUse: string[];
  photoSource: string | null;
}

export interface OutreachRecord {
  handle: string | null;
  doNotContact: boolean;
}

export interface PartnerHistoryRow {
  participantId: string;
  exhibitionId: string;
  fairName: string;
  startDate: string;
  endDate: string;
  ended: boolean;
  /** 이 출전의 이름(행사마다 다를 수 있다). */
  displayName: string;
  status: BrandContactStatus;
  statusLabel: string;
  tone: PartnerTone;
  /** 보낸 날, 받은 답. 기록이 있을 때만. */
  detail: string | null;
  allowedUse: string[];
  photoSource: string | null;
}

export interface PartnerEpisode {
  id: string;
  label: string;
  status: string;
}

export type PartnerRelation = "dnc" | "link" | "granted" | "declined" | "withdrawn" | "late" | "waiting" | "no-reply" | "not-asked";

export const RELATION_LABEL: Record<PartnerRelation, string> = {
  dnc: "연락 금지",
  link: "연결 확인",
  granted: "허락함",
  declined: "이번엔 거절",
  withdrawn: "허락 철회",
  late: "늦은 답",
  waiting: "답 기다림",
  "no-reply": "답 없음",
  "not-asked": "아직 안 물음",
};

export const RELATION_TONE: Record<PartnerRelation, PartnerTone> = {
  dnc: "bad",
  link: "warn",
  granted: "ok",
  declined: "bad",
  withdrawn: "bad",
  late: "off",
  waiting: "off",
  "no-reply": "off",
  "not-asked": "off",
};

export interface Partner {
  exhibitorId: string;
  name: string;
  handle: string | null;
  doNotContact: boolean;
  relation: PartnerRelation;
  /** 관계를 정한 출전의 행사 이름(지난 행사 허락이 다음 행사 허락처럼 읽히지 않게 알약에 붙인다). 기록으로 정하지 않았으면 null. */
  relationFair: string | null;
  /** 최근 행사 먼저. */
  history: PartnerHistoryRow[];
  /** 안 끝난 행사 가운데 가장 먼저 여는 출전. */
  next: PartnerHistoryRow | null;
  /** 다시 연락할 곳이면 그 근거(지난 거절)와 다음 출전. */
  reContact: { past: PartnerHistoryRow; next: PartnerHistoryRow } | null;
  /** 가장 최근에 허락한 출전(허락 범위를 보여 줄 곳). */
  lastGrant: PartnerHistoryRow | null;
  episodes: PartnerEpisode[];
  /** 이 브랜드가 걸린 연결 확인 짝 id. */
  linkIds: string[];
}

export type PartnerFilter = "all" | "granted" | "recontact" | "dnc" | "link";
export const PARTNER_FILTERS: { key: PartnerFilter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "granted", label: "허락함" },
  { key: "recontact", label: "다시 연락할 곳" },
  { key: "dnc", label: "연락 금지" },
  { key: "link", label: "연결 확인" },
];

const STATUS_TONE: Record<BrandContactStatus, PartnerTone> = {
  "not-sent": "off",
  sent: "off",
  read: "off",
  replied: "accent",
  granted: "ok",
  partial: "ok",
  declined: "bad",
  "no-reply": "off",
  withdrawn: "bad",
  late: "off",
};

const GRANTED: ReadonlySet<BrandContactStatus> = new Set(["granted", "partial"]);
const day10 = (s: string) => s.slice(0, 10);
const md = (s: string) => `${s.slice(5, 7)}-${s.slice(8, 10)}`;

export const allowedUseLabel = (u: string) => ALLOWED_USE_LABEL[u] ?? u;

function relationOf(p: Pick<Partner, "doNotContact" | "linkIds" | "history">): { relation: PartnerRelation; relationFair: string | null } {
  if (p.doNotContact) return { relation: "dnc", relationFair: null };
  if (p.linkIds.length) return { relation: "link", relationFair: null };
  // 기록이 있는 가장 최근 출전으로 본다. 기록이 하나도 없으면 아직 안 물음.
  const latest = p.history.find((h) => h.status !== "not-sent");
  if (!latest) return { relation: "not-asked", relationFair: null };
  const of = (relation: PartnerRelation) => ({ relation, relationFair: latest.fairName });
  switch (latest.status) {
    case "granted":
    case "partial":
      return of("granted");
    case "declined":
      return of("declined");
    case "withdrawn":
      return of("withdrawn");
    case "no-reply":
      return of("no-reply");
    case "late":
      return of("late");
    default:
      return of("waiting");
  }
}

/** 목록 알약 글: "허락함(새해 준비상점)". 행사가 정해지지 않은 관계(연락 금지, 연결 확인, 아직 안 물음)는 이름만. */
export function relationText(p: Pick<Partner, "relation" | "relationFair">): string {
  return p.relationFair ? `${RELATION_LABEL[p.relation]}(${p.relationFair})` : RELATION_LABEL[p.relation];
}

export function buildPartners(input: {
  graph: Pick<ExhibitorGraph, "exhibitors" | "participants">;
  exhibitions: Pick<Exhibition, "id" | "name" | "startDate" | "endDate">[];
  /** participantId → 허락 기록. */
  permissions: Map<string, PermissionRecord>;
  /** exhibitorId → 연락처와 연락 금지. */
  outreach: Map<string, OutreachRecord>;
  episodes: CardNewsEpisode[];
  links: Pick<LinkRow, "id" | "fromExhibitorId" | "target">[];
  today: string;
}): Partner[] {
  const fairs = new Map(input.exhibitions.map((e) => [e.id, e]));
  const byBrand = new Map<string, ExhibitorGraph["participants"]>();
  for (const p of input.graph.participants) byBrand.set(p.exhibitorId, [...(byBrand.get(p.exhibitorId) ?? []), p]);

  const episodesOf = new Map<string, PartnerEpisode[]>();
  for (const ep of input.episodes) {
    const fair = fairs.get(ep.exhibitionId);
    for (const b of ep.brands) {
      const list = episodesOf.get(b.participantId) ?? [];
      if (!list.some((x) => x.id === ep.id))
        list.push({ id: ep.id, label: `카드뉴스 ${fair?.name ?? "행사"} ${ep.no}편`, status: CARD_NEWS_STATUS_LABEL[ep.status] });
      episodesOf.set(b.participantId, list);
    }
  }
  const linksOf = new Map<string, string[]>();
  for (const r of input.links) for (const id of linkBrands(r)) linksOf.set(id, [...(linksOf.get(id) ?? []), r.id]);

  return input.graph.exhibitors.map((ex): Partner => {
    const out = input.outreach.get(ex.id);
    const history: PartnerHistoryRow[] = (byBrand.get(ex.id) ?? [])
      .map((p): PartnerHistoryRow | null => {
        const fair = fairs.get(p.exhibitionId);
        if (!fair) return null;
        const perm = input.permissions.get(p.id);
        const status = perm?.status ?? "not-sent";
        const detail = [perm?.sentAt ? `${md(perm.sentAt)} 보냄` : null, perm?.reply ? `"${perm.reply}"` : null].filter(Boolean).join(", ");
        return {
          participantId: p.id,
          exhibitionId: p.exhibitionId,
          fairName: fair.name,
          startDate: day10(fair.startDate),
          endDate: day10(fair.endDate || fair.startDate),
          ended: day10(fair.endDate || fair.startDate) < input.today,
          displayName: p.displayName,
          status,
          statusLabel: CONTACT_STATUS_VIEW_LABEL[status],
          tone: STATUS_TONE[status],
          detail: detail || null,
          allowedUse: perm?.allowedUse ?? [],
          photoSource: perm?.photoSource ?? null,
        };
      })
      .filter((h): h is PartnerHistoryRow => h !== null)
      .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.fairName.localeCompare(b.fairName));

    const upcoming = history.filter((h) => !h.ended).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const next = upcoming[0] ?? null;
    const doNotContact = out?.doNotContact ?? false;
    // 다시 연락할 곳(2026-12-07 헤더 결정): 가장 가까운 다음 행사 하나만 보고 거기에 아직 안 물었을 때만.
    // 지난 거절은 끝난 행사 가운데 기록이 있는 가장 최근 출전이 거절일 때만 잡는다(거절 뒤 더 최근에 허락했으면 아님).
    // 연락 금지면 뺀다.
    const lastPast = history.find((h) => h.ended && h.status !== "not-sent");
    const pastDecline = lastPast?.status === "declined" ? lastPast : null;
    const reContact = !doNotContact && pastDecline && next?.status === "not-sent" ? { past: pastDecline, next } : null;
    const linkIds = linksOf.get(ex.id) ?? [];
    const episodes = history.flatMap((h) => episodesOf.get(h.participantId) ?? []);

    const partner = {
      exhibitorId: ex.id,
      name: ex.canonicalName,
      handle: out?.handle ?? null,
      doNotContact,
      history,
      next,
      reContact,
      lastGrant: history.find((h) => GRANTED.has(h.status)) ?? null,
      episodes,
      linkIds,
    };
    return { ...partner, ...relationOf(partner) };
  });
}

export function matchesFilter(p: Partner, f: PartnerFilter): boolean {
  switch (f) {
    case "granted":
      return p.relation === "granted";
    case "recontact":
      return p.reContact !== null;
    case "dnc":
      return p.doNotContact;
    case "link":
      return p.linkIds.length > 0;
    default:
      return true;
  }
}

export function filterCounts(partners: Partner[]): Record<PartnerFilter, number> {
  const c = { all: 0, granted: 0, recontact: 0, dnc: 0, link: 0 } as Record<PartnerFilter, number>;
  for (const p of partners) for (const f of PARTNER_FILTERS) if (matchesFilter(p, f.key)) c[f.key]++;
  return c;
}

const flat = (s: string) => s.toLowerCase().replace(/[\s@._-]/g, "");

/** 이름이나 @계정으로 찾기. */
export function matchesQuery(p: Partner, q: string): boolean {
  const k = flat(q);
  if (!k) return true;
  return [p.name, p.handle ?? "", ...p.history.map((h) => h.displayName)].some((s) => flat(s).includes(k));
}

/**
 * 목록 순서: 출전 많은 순(시안 A), 같으면 다음 행사가 가까운 순, 이름 순.
 * 출전이 하나도 없는 브랜드(지운 행사만 남은 것)는 뒤로.
 */
export function sortPartners(list: Partner[]): Partner[] {
  return [...list].sort(
    (a, b) =>
      b.history.length - a.history.length ||
      (a.next?.startDate ?? "9999").localeCompare(b.next?.startDate ?? "9999") ||
      a.name.localeCompare(b.name),
  );
}

/** 목록 줄 아래 한 줄: @계정과 가장 최근 출전. */
export function partnerSubline(p: Partner): string {
  const latest = p.history[0];
  return [p.handle, latest ? `${latest.fairName} ${latest.statusLabel}` : "출전 기록 없음"].filter(Boolean).join(" ");
}
