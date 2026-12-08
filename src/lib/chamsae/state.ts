// 소식참새의 하루 한 번 회차, 읽은 구간, 이미 보낸 것, 지난 소식 확인. 순수 — 시각은 인자로 받는다.
//
// 상태는 맥 파일 하나(CHAMSAE_STATE_FILE)에 둔다. 점검비버, 달력토끼와 같은 이유다(보내는 곳이 맥 하나, 운영 DB에 쓰지 않음).
import { addDays, kstHour, kstToday } from "@/lib/tokki/dates";
import type { SlackMessage } from "@/lib/slack/client";
import type { TestflightBuild } from "./format";

/** 보내는 시각(KST 시). 근거는 결정 문서 "시각". */
export const CHAMSAE_HOUR = 21;

/** 처음 돌 때(상태 파일 없음) 얼마나 뒤로 읽나. 지난 일을 쏟지 않게 하루만. */
export const FIRST_RUN_LOOKBACK_HOURS = 24;

/** 보낸 것 기록을 몇 개까지 남기나. 읽기 구간을 못 넘긴 날 겹침만 막으면 되니 넉넉히. */
export const SENT_KEEP = 300;

export interface ChamsaeState {
  version: 1;
  /** 마지막으로 끝낸 회차(KST 날짜, 그날 21시 회차). 보낼 게 없어서 안 보낸 회차도 끝낸 것이다. */
  lastSlot: string | null;
  /** 다음에 읽기 시작할 시각(ISO). 모든 출처를 읽은 회차에서만 앞으로 간다. */
  since: string | null;
  /** 마지막으로 보낸 소식. 다음 소식 첫 줄 "어제 소식: 확인함"을 여기서 읽는다. */
  last: { channel: string; ts: string; slot: string } | null;
  /** 이미 실은 것. "repo#번호", "repo:경로", "build:id", "handoff:줄". 구간을 못 넘긴 날 다시 싣지 않게. */
  sent: string[];
  /**
   * 최근에 읽은 TestFlight 빌드(올린 순, 최대 TESTFLIGHT_KEEP개). 참새는 DB를 쓰지 않으니 상시 워커가 이걸 읽어
   * testflight_build(0093)에 대신 넣는다(lib/ops/chamsae-proxy.ts). 없으면 빈 배열.
   */
  builds?: TestflightBuild[];
}

export const TESTFLIGHT_KEEP = 5;

export const EMPTY_CHAMSAE_STATE: ChamsaeState = { version: 1, lastSlot: null, since: null, last: null, sent: [] };

/** 새로 읽은 빌드를 지난 것 뒤에 붙이고 최근 TESTFLIGHT_KEEP개만 둔다(같은 id는 하나). */
export function rememberBuilds(prev: TestflightBuild[] | undefined, fresh: TestflightBuild[]): TestflightBuild[] {
  const byId = new Map<string, TestflightBuild>();
  for (const b of [...(prev ?? []), ...fresh]) byId.set(b.id, b);
  return [...byId.values()].sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt)).slice(-TESTFLIGHT_KEEP);
}

/** 상태 파일의 builds 칸 읽기. 모양이 틀린 줄은 버린다. */
export function parseStateBuilds(raw: unknown): TestflightBuild[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (b): b is TestflightBuild =>
      !!b &&
      typeof b.id === "string" &&
      typeof b.build === "string" &&
      typeof b.uploadedAt === "string" &&
      (b.version === null || typeof b.version === "string"),
  );
}

export function parseChamsaeState(raw: unknown): ChamsaeState {
  const r = raw as Partial<ChamsaeState> | null;
  if (!r || r.version !== 1) return { ...EMPTY_CHAMSAE_STATE, sent: [] };
  const last =
    r.last && typeof r.last.channel === "string" && typeof r.last.ts === "string" && typeof r.last.slot === "string"
      ? { channel: r.last.channel, ts: r.last.ts, slot: r.last.slot }
      : null;
  return {
    version: 1,
    lastSlot: typeof r.lastSlot === "string" ? r.lastSlot : null,
    since: typeof r.since === "string" ? r.since : null,
    last,
    sent: Array.isArray(r.sent) ? r.sent.filter((x): x is string => typeof x === "string") : [],
    // 옛 상태 파일(칸 없음)은 칸 없이 둔다.
    ...(Array.isArray(r.builds) ? { builds: parseStateBuilds(r.builds) } : {}),
  };
}

/** 지금 시각에서 가장 최근에 지난 21시 회차의 날짜. 21시 전이면 어제 회차다. */
export function latestSlot(nowMs: number): string {
  const today = kstToday(nowMs);
  return kstHour(nowMs) >= CHAMSAE_HOUR ? today : addDays(today, -1);
}

/**
 * 이번에 돌 회차. 없으면 null(이미 끝냈다).
 * - 21시에 깨어 있으면 그날 회차.
 * - 잠들어 21시를 놓쳤으면 깨어난 뒤 launchd가 한 번 부르고, 그때 놓친 회차를 지금 보낸다. 며칠을 놓쳤어도 한 번만,
 *   빠진 기간을 묶어서(읽기 구간이 since부터 지금까지라 저절로 묶인다).
 * - 처음 돌 때(lastSlot 없음)는 가장 최근 회차.
 */
export function dueSlot(state: ChamsaeState, nowMs: number): string | null {
  const slot = latestSlot(nowMs);
  if (state.lastSlot && state.lastSlot >= slot) return null;
  return slot;
}

/**
 * 소식 제목의 날짜. 실린 항목의 실제 시각(KST 날짜)의 처음과 끝이다. 하루면 "12월 2일", 여러 날이면 "12월 1일~12월 2일".
 * 회차(slot)는 중복 전송을 막는 열쇠일 뿐이라 제목에 쓰지 않는다. 21시 전에 처음 돌면 회차가 어제라 제목이 내용보다 하루 앞섰다(12-02).
 * 읽기 구간(since부터 지금)도 쓰지 않는다. 21시 회차는 늘 전날 21시부터라 매일 "어제~오늘"이 되어 버린다.
 * 시각이 있는 항목이 없으면(인계 현황 줄만) 지금의 KST 날짜.
 */
export function newsDateLabel(times: string[], nowMs: number): string {
  const days = times
    .map((t) => Date.parse(t))
    .filter((ms) => !Number.isNaN(ms))
    .map(kstToday)
    .sort();
  const first = days[0] ?? kstToday(nowMs);
  const last = days[days.length - 1] ?? first;
  return first < last ? `${dayLabel(first)}~${dayLabel(last)}` : dayLabel(first);
}

function dayLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}월 ${d}일`;
}

/** 읽기 시작 시각. 처음이면 FIRST_RUN_LOOKBACK_HOURS 전부터. --since가 있으면 그 날 0시(KST)부터. */
export function readSince(state: ChamsaeState, nowMs: number, sinceArg?: string | null): string {
  if (sinceArg) return new Date(`${sinceArg}T00:00:00+09:00`).toISOString();
  if (state.since) return state.since;
  return new Date(nowMs - FIRST_RUN_LOOKBACK_HOURS * 3600_000).toISOString();
}

/**
 * 지난 소식을 동업자가 봤나. 소식 메시지에 반응(이모지)이 있거나 스레드에 사람 답장이 있으면 확인한 것이다.
 * partners가 있으면 그 사람들의 반응과 답장만 센다(Ted 자신의 반응을 확인으로 치지 않게). 비면 봇이 아닌 누구든.
 * messages는 conversations.replies 결과(부모가 맨 앞). 비어 있으면 읽지 못한 것이라 null.
 */
export function wasAcknowledged(messages: SlackMessage[], parentTs: string, partners: string[]): boolean | null {
  const parent = messages.find((m) => m.ts === parentTs);
  if (!parent) return null;
  const counts = (user: string | undefined) => !!user && (partners.length === 0 || partners.includes(user));
  if ((parent.reactions ?? []).some((r) => r.users.some(counts))) return true;
  return messages.some((m) => m.ts !== parentTs && !m.bot_id && counts(m.user));
}

/** 첫 줄 "어제 소식: 확인함". 지난 소식이 어제 회차가 아니면 "지난 소식(11/29)". */
export function ackLine(last: ChamsaeState["last"], slot: string, acked: boolean | null): string | null {
  if (!last || acked === null) return null;
  const [, m, d] = last.slot.split("-").map(Number);
  const who = last.slot === addDays(slot, -1) ? "어제 소식" : `지난 소식(${m}/${d})`;
  return `${who}: ${acked ? "확인함" : "아직"}`;
}

/** 보낸 것 기록을 더하고 오래된 것부터 버린다. */
export function rememberSent(sent: string[], keys: string[]): string[] {
  const merged = [...sent.filter((k) => !keys.includes(k)), ...keys];
  return merged.slice(-SENT_KEEP);
}
