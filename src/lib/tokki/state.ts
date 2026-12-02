// 달력토끼 확인 기록(스레드 답장 읽기와 새 박람회). 맥 파일 하나에 둔다 — 점검비버와 같은 이유
// (보내는 쪽이 맥 한 곳뿐, 운영 DB 쓰기를 늘리지 않음). 시각별 알림 기록(slots.ts의 SlotState)은 다른 파일이다:
// 두 launchd 잡이 같은 파일을 동시에 읽고 쓰면 한쪽 기록이 지워진다.
import { daysBetween } from "./dates";
import type { Exhibition } from "@/lib/types";

export interface WatchedThread {
  exhibitionId: string | null;
  /** 추천안을 올린 채널 id(postMessage가 돌려준 값). */
  channel: string;
  /** 추천안을 보낸 날(KST). 오래된 스레드는 더 읽지 않는다. */
  postedOn: string;
  /** 마지막으로 처리한 답장 ts. 이보다 뒤 답장만 본다. */
  lastReplyTs: string;
  /** 마감이 지나 뺀 추천 단계 이름. 고친 뒤 다시 그릴 때 같은 줄을 남긴다. */
  skipped?: string[];
  /** 메시지를 마지막으로 그린 때의 제안 updatedAt(0081). 제안이 이보다 뒤에 바뀌면 다시 그린다. */
  renderedAt?: string;
}

export interface TokkiPollState {
  version: 1;
  /** 이미 알린(또는 끝나서 조용히 넘긴) 박람회 id. */
  fairIds: string[];
  /** 추천안 메시지 ts → 스레드 정보. */
  threads: Record<string, WatchedThread>;
}

export const EMPTY_POLL_STATE: TokkiPollState = { version: 1, fairIds: [], threads: {} };

/** 스레드 답장을 며칠 동안 읽나. 박람회 D-30에 보낸 추천안이 D+2 회고까지 고쳐질 수 있으니 그보다 길게. */
export const THREAD_WATCH_DAYS = 60;

export function parsePollState(raw: unknown): TokkiPollState {
  const r = raw as Partial<TokkiPollState> | null;
  if (!r || r.version !== 1 || !Array.isArray(r.fairIds) || typeof r.threads !== "object" || !r.threads) {
    return { ...EMPTY_POLL_STATE, fairIds: [], threads: {} };
  }
  const threads: Record<string, WatchedThread> = {};
  for (const [ts, t] of Object.entries(r.threads)) {
    if (!t || typeof t.channel !== "string" || typeof t.postedOn !== "string" || typeof t.lastReplyTs !== "string") continue;
    threads[ts] = {
      exhibitionId: typeof t.exhibitionId === "string" ? t.exhibitionId : null,
      channel: t.channel,
      postedOn: t.postedOn,
      lastReplyTs: t.lastReplyTs,
      ...(Array.isArray(t.skipped) ? { skipped: t.skipped.filter((x): x is string => typeof x === "string") } : {}),
      ...(typeof t.renderedAt === "string" ? { renderedAt: t.renderedAt } : {}),
    };
  }
  return { version: 1, fairIds: r.fairIds.filter((x): x is string => typeof x === "string"), threads };
}

/**
 * 아직 안 본 박람회를 가른다.
 * - announce: 마지막 날이 오늘 이후라 추천안을 보낼 것(시작 순).
 * - quiet: 이미 끝난 박람회. 알리지 않고 본 것으로만 적는다(처음 돌 때 지난 박람회가 쏟아지지 않게).
 */
export function pickNewFairs(
  fairs: Pick<Exhibition, "id" | "startDate" | "endDate">[],
  state: TokkiPollState,
  today: string,
): { announce: string[]; quiet: string[] } {
  const seen = new Set(state.fairIds);
  const announce: { id: string; start: string }[] = [];
  const quiet: string[] = [];
  for (const f of fairs) {
    if (seen.has(f.id)) continue;
    const end = (f.endDate || f.startDate).slice(0, 10);
    if (end < today) quiet.push(f.id);
    else announce.push({ id: f.id, start: f.startDate });
  }
  announce.sort((a, b) => a.start.localeCompare(b.start));
  return { announce: announce.map((a) => a.id), quiet };
}

/** 지금 읽을 스레드. THREAD_WATCH_DAYS보다 오래된 스레드는 뺀다(기록에서도 지운다). */
export function threadsToWatch(state: TokkiPollState, today: string): { watch: [string, WatchedThread][]; keep: Record<string, WatchedThread> } {
  const keep: Record<string, WatchedThread> = {};
  for (const [ts, t] of Object.entries(state.threads)) {
    if (daysBetween(t.postedOn, today) <= THREAD_WATCH_DAYS) keep[ts] = t;
  }
  return { watch: Object.entries(keep), keep };
}

/** 슬랙 ts 비교("1733123456.000200"). 초와 소수부를 따로 본다(16자리라 Number로 바꾸면 끝자리가 뭉개질 수 있다). */
export function tsAfter(a: string, b: string): boolean {
  const [as, af = ""] = a.split(".");
  const [bs, bf = ""] = b.split(".");
  if (Number(as) !== Number(bs)) return Number(as) > Number(bs);
  return af.padEnd(6, "0") > bf.padEnd(6, "0");
}
