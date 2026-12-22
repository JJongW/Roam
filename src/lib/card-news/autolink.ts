// 올라간 편 자동 잇기(2026-12-22, Aside 임시 훅 Roam-design docs/outreach/tools/admin-sync.ts를 서버로 옮김). 순수, I/O 없음.
//
// 하는 일(켜거나 채우기만 한다. 끄거나 지우지 않는다):
//  1. 인스타 최근 게시물 가운데 편의 올릴 시각 -30분 ~ +3시간 안에 올라온 것을 아직 안 이어진 편에 잇는다(올림, 올린 시각, 주소, media id).
//     이미 다른 편에 이어진 게시물은 쓰지 않는다. 여럿이면 올릴 시각에 가장 가까운 것.
//  2. 올림인데 media id만 빈 편은 같은 주소의 게시물로 media id를 채운다.
//  3. 올린 편인데 올릴 시각이 비었거나 시각 미정 자리값이면 올린 시각으로 채운다(12/21 점검의 02편, 10편).
//  4. 보드: 올린 편의 브랜드는 "이미지 업로드 완료", "글 내용 업로드 완료"를 켠다. 칩이 확답인 브랜드는 card-confirm(keep)으로
//     게시 전 공유와 허락 범위를 켠다. 감사 답장 기록이 있으면 "감사 답장 완료"를 켠다(thanksLog).
// 실제 쓰기는 autolink-server.ts가 한다.
import type { ContactAction } from "@/lib/schemas";
import type { LogItem } from "@/lib/brands/outreach-store";
import type { CardNewsEpisode, CardNewsEpisodePatch } from "@/lib/types";
import { isPostedEpisode } from "./approval";

export interface IgMedia {
  id: string;
  permalink: string;
  timestamp: string;
  caption?: string;
}

/** 올릴 시각보다 이만큼 앞서 올라온 게시물까지 잇는다(예약이 몇 분 앞당겨지는 경우). */
export const LINK_BEFORE_MS = 30 * 60_000;
/** 올릴 시각 뒤 이만큼 안에 올라온 게시물까지 잇는다. */
export const LINK_AFTER_MS = 3 * 3_600_000;
/** 올릴 시각이 이만큼 지나도 게시물이 안 보이면 알린다. */
const LATE_NOTICE_MS = 20 * 60_000;
/** 자동 잇기가 보는 박람회: 올리지 않은 편이 있거나, 이 기간 안에 올린 편이 있는 박람회. 끝난 행사의 보드를 10분마다 읽지 않게. */
export const ACTIVE_WINDOW_MS = 14 * 86_400_000;

export { AUTOLINK_SOURCE } from "./admin-edits";
export const AUTOLINK_ACTOR = "카드뉴스 자동 잇기";

const normLink = (u: string) => u.split("?")[0].replace(/\/+$/, "");

export interface EpisodeFix {
  episode: CardNewsEpisode;
  patch: CardNewsEpisodePatch;
  lines: string[];
}

/** 편 쪽 고칠 것(1~3)과 알릴 것. episodes는 전부(다른 박람회 편에 이어진 게시물도 막아야 해서). */
export function planEpisodeFixes(
  episodes: CardNewsEpisode[],
  media: IgMedia[],
  nowMs: number,
): { fixes: EpisodeFix[]; notes: string[] } {
  const usedIds = new Set(episodes.flatMap((e) => (e.mediaId ? [e.mediaId] : [])));
  const usedLinks = new Set(episodes.flatMap((e) => (e.permalink ? [normLink(e.permalink)] : [])));
  const fixes = new Map<string, EpisodeFix>();
  const notes: string[] = [];
  const fix = (ep: CardNewsEpisode, patch: CardNewsEpisodePatch, line: string) => {
    const f = fixes.get(ep.id) ?? { episode: ep, patch: {}, lines: [] };
    Object.assign(f.patch, patch);
    f.lines.push(line);
    fixes.set(ep.id, f);
  };
  const label = (e: CardNewsEpisode) => `${e.no}편`;

  for (const e of [...episodes].sort((a, b) => a.exhibitionId.localeCompare(b.exhibitionId) || a.no - b.no)) {
    let postedAt = e.postedAt;
    if (!e.mediaId) {
      if (e.status === "posted" && e.permalink) {
        // 2. 주소만 적고 media id가 빈 편. 성과와 행사 연결은 media id로 잇는다.
        const m = media.find((x) => normLink(x.permalink) === normLink(e.permalink!));
        if (m && !usedIds.has(m.id)) {
          usedIds.add(m.id);
          fix(e, { mediaId: m.id }, `${label(e)} media id 채움`);
        } else if (!m) notes.push(`${label(e)}: 올림인데 media id가 비었고 같은 주소 게시물을 최근 목록에서 못 찾았어요`);
      } else if (e.plannedAt && !e.plannedTentative && e.status !== "held") {
        // 1. 올릴 시각 둘레의 게시물을 잇는다.
        const planned = Date.parse(e.plannedAt);
        if (nowMs >= planned - LINK_BEFORE_MS) {
          const hit = media
            .filter((m) => !usedIds.has(m.id) && !usedLinks.has(normLink(m.permalink)))
            .filter((m) => {
              const t = Date.parse(m.timestamp);
              return t >= planned - LINK_BEFORE_MS && t <= planned + LINK_AFTER_MS;
            })
            .sort((a, b) => Math.abs(Date.parse(a.timestamp) - planned) - Math.abs(Date.parse(b.timestamp) - planned))[0];
          if (hit) {
            usedIds.add(hit.id);
            usedLinks.add(normLink(hit.permalink));
            postedAt = hit.timestamp;
            fix(e, { status: "posted", postedAt: hit.timestamp, permalink: hit.permalink, mediaId: hit.id }, `${label(e)} 게시물 이음(${hit.timestamp})`);
          } else if (nowMs > planned + LATE_NOTICE_MS && !isPostedEpisode(e)) {
            notes.push(`${label(e)}: 올릴 시각이 지났는데 인스타에서 게시물을 못 찾았어요(아직 안 올렸거나 시각이 달라요)`);
          }
        }
      }
    }
    // 3. 올린 편의 빈 올릴 시각(시각 미정 자리값 포함)을 올린 시각으로.
    if (postedAt && (!e.plannedAt || e.plannedTentative)) {
      fix(e, { plannedAt: postedAt, ...(e.plannedTentative ? { plannedTentative: false } : {}) }, `${label(e)} 올릴 시각을 올린 시각으로 채움`);
    }
  }
  return { fixes: [...fixes.values()], notes };
}

/** 자동 잇기가 볼 박람회(올리지 않은 편이 있거나 최근 14일 안에 올린 편이 있는 곳). */
export function activeExhibitionIds(episodes: CardNewsEpisode[], nowMs: number): Set<string> {
  const out = new Set<string>();
  for (const e of episodes) {
    if (e.status === "held") continue;
    const posted = e.postedAt ? Date.parse(e.postedAt) : null;
    if (!isPostedEpisode(e) || (posted !== null && nowMs - posted <= ACTIVE_WINDOW_MS)) out.add(e.exhibitionId);
  }
  return out;
}

export interface BoardWant {
  action: ContactAction;
  why: string;
}

/** 보드 쪽 켤 것(4, 감사 답장 빼고). 출전 id → 동작들. 편 쪽 고칠 것을 반영한 편 목록을 받는다. */
export function planBoardWants(episodes: CardNewsEpisode[]): Map<string, BoardWant[]> {
  const out = new Map<string, BoardWant[]>();
  const add = (pid: string, w: BoardWant) => out.set(pid, [...(out.get(pid) ?? []), w]);
  for (const e of [...episodes].sort((a, b) => a.no - b.no)) {
    for (const b of e.brands) {
      if (isPostedEpisode(e)) {
        add(b.participantId, { action: { type: "toggle-check", key: "image-uploaded", on: true }, why: `${e.no}편 게시` });
        add(b.participantId, { action: { type: "toggle-check", key: "text-uploaded", on: true }, why: `${e.no}편 게시` });
      }
      if (b.confirm === "confirmed") {
        add(b.participantId, { action: { type: "card-confirm", photo: "keep", ...(b.confirmBasis ? { basis: b.confirmBasis } : {}) }, why: `${e.no}편 확답` });
      }
    }
  }
  return out;
}

/** Aside가 연락 기록에 남기는 감사 답장 문장(admin-sync.ts와 같은 규칙). 게시 알림과 장 미리보기 DM은 뺀다. */
const THANKS_RE = /(답장|DM|메일)[^/]{0,12}보냄[^/]*감사|감사[^/]{0,30}(답장|DM|메일)[^/]{0,12}보냄/;
const NOT_THANKS_RE = /알림|미리보기 DM 보냄|장 미리보기/;

/** 감사 답장을 보낸 기록 한 줄. 연락 보드 "감사 답장 보냄" 버튼(kind thanks, 보냄)도 센다. 없으면 null. */
export function thanksLog(logs: Pick<LogItem, "direction" | "kind" | "summary">[]): Pick<LogItem, "summary"> | null {
  return (
    logs.find(
      (l) =>
        !NOT_THANKS_RE.test(l.summary ?? "") &&
        ((l.kind === "thanks" && l.direction === "outbound") || THANKS_RE.test(l.summary ?? "")),
    ) ?? null
  );
}
