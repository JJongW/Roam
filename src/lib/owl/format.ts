// 지표부엉이(#지표) 메시지 틀. 순수 — 틀에 숫자만 채운다(LLM, 인사말, 감탄 없음, 2026-12-02 Ted).
//
//   *12월 2일 지표: 새 사용자 웹 12 iOS 3*
//   오늘 시작: 새해 준비상점
//   *전체*
//   - 지도 연 사람 웹 40(전날 35) iOS 8(전날 9)
//   ...
//   - 인스타 팔로워 12(전날 10, +2), 도달 가장 큰 게시물 "새해 준비상점 6편" 도달 140(게시 29시간)   (기록 있을 때만)
//   *새해 준비상점(12/4~12/6, 2일 남음)*
//   - 지도 연 사람 웹 25(전날 20) iOS 4(전날 3)
//   *측정 점검*
//   - 어제 0건 웹: 없음
//   - 어제 0건 iOS: heart_add, search_submit
//   할 일: (있을 때만 하나)
//
// 회차 요약(박람회가 끝난 다음 날 아침)은 formatFairSummary가 따로 한 통.
import { slackEscape } from "@/lib/articles/slack";
import { addDays, periodLabel } from "@/lib/tokki/dates";
import type { AppEventStat, NewAccount } from "@/lib/types";
import { PLATFORM_LABEL, type OwlPlatform } from "./events";
import { openFairs, phaseLabel, startingToday, type FairLite } from "./fairs";
import {
  countAccounts,
  countDay,
  countEvents,
  countNewDevices,
  mapReturn,
  retention,
  zeroCheck,
  type DayCounts,
  type PerPlatform,
  type Ratio,
  type RankedBooth,
} from "./metrics";

export function dayLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}월 ${d}일`;
}

type Num = PerPlatform<number>;

const pick = (c: PerPlatform<DayCounts>, k: keyof Omit<DayCounts, "byName">): Num => ({ web: c.web[k], ios: c.ios[k] });

/** "- 지도 연 사람 웹 40(전날 35) iOS 8(전날 9)". prev가 없으면 괄호 없이. */
export function pairLine(label: string, cur: Num, prev?: Num): string {
  const one = (p: OwlPlatform) => `${PLATFORM_LABEL[p]} ${cur[p]}${prev ? `(전날 ${prev[p]})` : ""}`;
  return `- ${label} ${one("web")} ${one("ios")}`;
}

export function ratioText(r: Ratio): string {
  if (r.den === 0) return "-(0/0)";
  return `${Math.round((r.num / r.den) * 100)}%(${r.num}/${r.den})`;
}

function ratioLine(label: string, r: PerPlatform<Ratio>): string {
  return `- ${label} 웹 ${ratioText(r.web)} iOS ${ratioText(r.ios)}`;
}

function fairTitle(f: FairLite, tail: string): string {
  return `*${slackEscape(f.name)}(${periodLabel(f.startDate.slice(0, 10), f.endDate.slice(0, 10))}, ${tail})*`;
}

export interface DailyInput {
  /** 지표 날(KST). 보고는 그다음 날 아침에 간다. */
  day: string;
  /** 지표 날이 보고 날의 전날인가. 손으로 --date를 준 날이면 false("어제" 대신 날짜를 쓴다). */
  isYesterday: boolean;
  /** day - 37일부터 day까지 받은 앱 이벤트(새 기기와 다시 온 비율이 30일을 거슬러 본다). */
  events: AppEventStat[];
  /** 빠진 날 처음(또는 day - 1)부터 day까지 만든 계정. */
  accounts: NewAccount[];
  fairs: FairLite[];
  /** 잠들어 빠진 앞날(오래된 것부터, day는 빼고). 한 줄씩 싣는다. */
  missedDays?: string[];
  /** 어제 인스타 한 줄(lib/instagram/insights.ts owlInstagramLine). 기록이 없으면 null이고 줄을 뺀다. */
  instagramLine?: string | null;
}

export interface DailyReport {
  text: string;
  /** 할 일 줄(없으면 null). 테스트가 고르는 규칙을 본다. */
  todo: string | null;
}

export function formatDailyReport(input: DailyInput): DailyReport {
  const { day, events } = input;
  const prevDay = addDays(day, -1);
  const cur = countDay(events, day);
  const prev = countDay(events, prevDay);
  const acc = countAccounts(input.accounts, day);
  const accPrev = countAccounts(input.accounts, prevDay);
  const lines: string[] = [];

  lines.push(`*${dayLabel(day)} 지표: 새 사용자 웹 ${acc.web} iOS ${acc.ios}${acc.other ? ` 기타 ${acc.other}` : ""}*`);
  const starting = startingToday(input.fairs, day);
  if (starting.length) lines.push(`오늘 시작: ${starting.map((f) => slackEscape(f.name)).join(", ")}`);

  lines.push("*전체*");
  lines.push(pairLine("새 사용자", acc, accPrev));
  lines.push(pairLine("새 기기", countNewDevices(events, day), countNewDevices(events, prevDay)));
  lines.push(pairLine("지도 연 사람", pick(cur, "mapOpen"), pick(prev, "mapOpen")));
  lines.push(pairLine("하트", pick(cur, "heart"), pick(prev, "heart")));
  lines.push(pairLine("다녀왔어요", pick(cur, "visit"), pick(prev, "visit")));
  lines.push(pairLine("검색 사용", pick(cur, "search"), pick(prev, "search")));
  const login = (p: OwlPlatform) =>
    `${PLATFORM_LABEL[p]} ${cur[p].loginDone}(제안 ${cur[p].loginPrompt}, 전날 ${prev[p].loginDone})`;
  lines.push(`- 로그인 ${login("web")} ${login("ios")}`);
  lines.push(ratioLine("다시 온 비율 1일", retention(events, day, 1)));
  lines.push(ratioLine("다시 온 비율 7일", retention(events, day, 7)));
  if (input.instagramLine) lines.push(input.instagramLine);

  for (const { fair, phase } of openFairs(input.fairs, day)) {
    const c = countDay(events, day, fair.id);
    const p = countDay(events, prevDay, fair.id);
    lines.push(fairTitle(fair, phaseLabel(phase)));
    lines.push(pairLine("지도 연 사람", pick(c, "mapOpen"), pick(p, "mapOpen")));
    lines.push(pairLine("하트", pick(c, "heart"), pick(p, "heart")));
    lines.push(pairLine("다녀왔어요", pick(c, "visit"), pick(p, "visit")));
    lines.push(pairLine("검색 사용", pick(c, "search"), pick(p, "search")));
  }

  const missed = (input.missedDays ?? []).filter((d) => d < day);
  if (missed.length) {
    lines.push("*빠진 날*");
    for (const d of missed) {
      const c = countDay(events, d);
      const a = countAccounts(input.accounts, d);
      const both = (n: Num) => `웹 ${n.web} iOS ${n.ios}`;
      lines.push(
        `- ${dayLabel(d)}: 새 사용자 ${both(a)}, 지도 연 사람 ${both(pick(c, "mapOpen"))}, 하트 ${both(pick(c, "heart"))}, 다녀왔어요 ${both(pick(c, "visit"))}`,
      );
    }
  }

  const check = zeroCheck(cur);
  const when = input.isYesterday ? "어제" : dayLabel(day);
  lines.push("*측정 점검*");
  for (const p of ["web", "ios"] as const) {
    const z = check[p];
    const what = z.allZero ? "전부(받은 이벤트 0건)" : z.zero.length ? z.zero.join(", ") : "없음";
    lines.push(`- ${when} 0건 ${PLATFORM_LABEL[p]}: ${what}`);
    if (z.unknown.length) {
      lines.push(`- 목록에 없는 이름 ${PLATFORM_LABEL[p]}: ${z.unknown.map((u) => `${u.name} ${u.count}건`).join(", ")}`);
    }
  }

  const todo = pickTodo(check);
  if (todo) lines.push(`할 일: ${todo}`);
  return { text: lines.join("\n"), todo };
}

/**
 * 할 일은 하나만. 먼저 고르는 것:
 * 1. 한 플랫폼의 이벤트가 통째로 0건 → 수신 경로 확인(측정이 끊겼을 가능성이 가장 크다).
 * 2. 목록에 없는 이름 → events.ts 목록 고치기(앱이 이름을 바꿨거나 더했다).
 * 지켜보는 이름 몇 개가 0건인 것은 쓰는 사람이 적은 날에도 생겨서 할 일로 올리지 않는다.
 */
export function pickTodo(check: PerPlatform<ReturnType<typeof zeroCheck>["web"]>): string | null {
  const dead = (["ios", "web"] as const).filter((p) => check[p].allZero);
  if (dead.length) return `${dead.map((p) => PLATFORM_LABEL[p]).join(", ")} 이벤트가 서버에 오는지 확인`;
  const unknown = (["web", "ios"] as const).filter((p) => check[p].unknown.length);
  if (unknown.length) {
    const names = unknown.map((p) => `${PLATFORM_LABEL[p]} ${check[p].unknown.map((u) => u.name).join(", ")}`).join(" / ");
    return `src/lib/owl/events.ts 목록에 새 이름 반영(${names})`;
  }
  return null;
}

export interface BoothName {
  name: string;
  code?: string;
}

export interface FairSummaryInput {
  fair: FairLite;
  /** 박람회 기간(시작일 0시부터 끝난 다음 날 0시까지)에 받은 그 박람회의 앱 이벤트. */
  events: AppEventStat[];
  /** 같은 기간에 만든 계정(앱 전체, 박람회로 가르지 못한다). */
  accounts: NewAccount[];
  boothNames: Map<string, BoothName>;
}

function rankLines(rows: RankedBooth[], names: Map<string, BoothName>, unit: string): string[] {
  if (!rows.length) return ["- 없음"];
  return rows.map((r, i) => {
    const b = names.get(r.boothId);
    const label = b ? `${slackEscape(b.name)}${b.code ? `(${slackEscape(b.code)})` : ""}` : r.boothId;
    return `${i + 1}. ${label} ${r.count}${unit}`;
  });
}

/** 박람회가 끝난 다음 날 아침에 따로 보내는 회차 요약. */
export function formatFairSummary(input: FairSummaryInput, top: { opens: RankedBooth[]; hearts: RankedBooth[] }): string {
  const { fair, events } = input;
  const c = countEvents(events);
  const acc = countAccounts(input.accounts);
  const lines = [
    `*${slackEscape(fair.name)} 회차 요약(${periodLabel(fair.startDate.slice(0, 10), fair.endDate.slice(0, 10))})*`,
    pairLine("지도 연 사람", pick(c, "mapOpen")),
    ratioLine("이틀 이상 지도 연 비율", mapReturn(events)),
    pairLine("하트", pick(c, "heart")),
    pairLine("다녀왔어요", pick(c, "visit")),
    pairLine("검색 사용", pick(c, "search")),
    pairLine("기간 중 새 사용자(앱 전체)", acc),
    "*인기 부스(부스 카드 연 사람)*",
    ...rankLines(top.opens, input.boothNames, "명"),
    "*하트 상위*",
    ...rankLines(top.hearts, input.boothNames, "개"),
  ];
  return lines.join("\n");
}
