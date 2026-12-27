// 지표부엉이 아침 브리핑(#지표) — 5줄 안팎과 날짜별 리포트 링크. 순수 — 틀에 숫자만 채운다(LLM 없음).
// 2026-12-22 Ted 결정(부엉이 1차, 기획서 03 §5.2). 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md
//
//   *12월 21일 지표* <…/reports/owl/2026-12-21|리포트>
//   새 사용자 웹 0 iOS 0, 지도 연 사람 웹 4(전날 12) iOS 0(전날 1)
//   특이: 새해 준비상점 첫날, K-핸드메이드 전날 끝남                       (있을 때만)
//   점검: iOS 받은 이벤트 0건, 목록에 없는 이름 웹 rate_prompt_a 3건(새로)    (있을 때만)
//   할 일: …                                                          (있을 때만)
//   빠진 날: 12월 19일 지도 연 사람 웹 3 iOS 1                            (잠들어 빠진 날이 있을 때만)
//
// 전체 표(전날, 전주 대비), 행사별 상세, 개별 이벤트 0건, 인스타는 리포트 페이지(report_snapshot)에만 싣는다.
// "특이"는 확인할 수 있는 일(행사 시작과 끝)만 쓴다. 숫자 변동의 원인을 짐작해 쓰지 않는다(기획서 03 §10).
import { slackEscape } from "@/lib/articles/slack";
import { addDays } from "@/lib/tokki/dates";
import type { DailyInput } from "./format";
import { dayLabel } from "./format";
import { PLATFORM_LABEL, OWL_PLATFORMS } from "./events";
import { countAccounts, countDay, zeroCheck } from "./metrics";

const day10 = (s: string) => s.slice(0, 10);

/** 특이 줄: 지표 날에 시작했거나 마지막 날이었던 행사, 전날 끝난 행사(전날 대비 숫자가 바뀐 까닭으로 확인되는 일). */
export function notableLine(fairs: DailyInput["fairs"], day: string): string | null {
  const prevDay = addDays(day, -1);
  const out: string[] = [];
  for (const f of fairs) {
    const start = day10(f.startDate);
    const end = day10(f.endDate || f.startDate);
    const name = slackEscape(f.name);
    if (start === day && end === day) out.push(`${name} 하루 행사`);
    else if (start === day) out.push(`${name} 첫날`);
    else if (end === day) out.push(`${name} 마지막 날`);
    else if (end === prevDay) out.push(`${name} 전날 끝남`);
  }
  return out.length ? `특이: ${out.join(", ")}` : null;
}

/** 측정 점검 한 줄에 실을 목록에 없는 이름. "플랫폼:이름" 열쇠로 지난 브리핑에 실었는지 가른다. */
export const unknownKey = (platform: string, name: string) => `${platform}:${name}`;

export interface BriefingInput extends DailyInput {
  /** 리포트 페이지 전체 주소. */
  reportUrl: string;
  /** 할 일(formatDailyReport의 todo). */
  todo: string | null;
  /** 지난 브리핑들이 이미 실은 목록에 없는 이름(unknownKey). 다시 나와도 "새로"를 붙이지 않는다. */
  knownUnknown?: string[];
}

export interface Briefing {
  text: string;
  /** 이번에 처음 본 목록에 없는 이름(unknownKey). 상태에 더한다. */
  newUnknown: string[];
}

export function formatBriefing(input: BriefingInput): Briefing {
  const { day, events } = input;
  const prevDay = addDays(day, -1);
  const cur = countDay(events, day);
  const prev = countDay(events, prevDay);
  const acc = countAccounts(input.accounts, day);
  const lines: string[] = [];

  lines.push(`*${dayLabel(day)} 지표* <${input.reportUrl}|리포트>`);
  const map = OWL_PLATFORMS.map((p) => `${PLATFORM_LABEL[p]} ${cur[p].mapOpen}(전날 ${prev[p].mapOpen})`).join(" ");
  lines.push(`새 사용자 웹 ${acc.web} iOS ${acc.ios}${acc.other ? ` 기타 ${acc.other}` : ""}, 지도 연 사람 ${map}`);

  const notable = notableLine(input.fairs, day);
  if (notable) lines.push(notable);

  const check = zeroCheck(cur);
  const known = new Set(input.knownUnknown ?? []);
  const newUnknown: string[] = [];
  const parts: string[] = [];
  const dead = OWL_PLATFORMS.filter((p) => check[p].allZero);
  if (dead.length) parts.push(`${dead.map((p) => PLATFORM_LABEL[p]).join(", ")} 받은 이벤트 0건`);
  for (const p of OWL_PLATFORMS) {
    const u = check[p].unknown;
    if (!u.length) continue;
    const names = u.slice(0, 3).map((x) => {
      const k = unknownKey(p, x.name);
      const isNew = !known.has(k);
      if (isNew) newUnknown.push(k);
      return `${x.name} ${x.count}건${isNew ? "(새로)" : ""}`;
    });
    parts.push(`목록에 없는 이름 ${PLATFORM_LABEL[p]} ${names.join(", ")}${u.length > 3 ? ` 외 ${u.length - 3}개` : ""}`);
  }
  if (parts.length) lines.push(`점검: ${parts.join(", ")}`);
  if (input.todo) lines.push(`할 일: ${input.todo}`);

  const missed = (input.missedDays ?? []).filter((d) => d < day);
  if (missed.length) {
    const one = (d: string) => {
      const c = countDay(events, d);
      return `${dayLabel(d)} 지도 연 사람 웹 ${c.web.mapOpen} iOS ${c.ios.mapOpen}`;
    };
    lines.push(`빠진 날: ${missed.map(one).join(", ")}`);
  }
  return { text: lines.join("\n"), newUnknown };
}

/** 집계 실패 보고(기획서 03 §9: 리포트 무소식 금지). */
export function briefingFailedText(day: string | null, error: unknown): string {
  const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 200);
  return `${day ? `${dayLabel(day)} ` : ""}지표 리포트를 만들지 못했어요. 이유: ${reason}`;
}
