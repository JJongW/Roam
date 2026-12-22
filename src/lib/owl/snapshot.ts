// 지표부엉이 하루 스냅샷(0112 report_snapshot, bot = owl). 순수 — 슬랙 보고(format.ts)와 같은 입력, 같은 계산이다.
// 2026-12-22 Ted 결정(공통 기반). 페이지 /reports/owl/<날짜>가 이것만 읽는다. 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
//
// 모양이 바뀌면 version을 올리고 옛 모양 읽기를 남긴다(과거 스냅샷은 고치지 않는다).
// 기획서(03 §5.1)의 전일, 전주 대비 표와 열린 박람회별 상세, 측정 점검을 싣는다. 인스타 상세와 주간, 회차는 다음 PR.
import { z } from "zod";
import { addDays, periodLabel } from "@/lib/tokki/dates";
import type { DailyInput, DailyReport } from "./format";
import { openFairs, phaseLabel } from "./fairs";
import { countAccounts, countDay, countNewDevices, retention, zeroCheck, type DayCounts, type PerPlatform } from "./metrics";

export const OWL_SNAPSHOT_VERSION = 1;

const pair = z.object({ web: z.number(), ios: z.number() });
const row = z.object({
  label: z.string(),
  cur: pair,
  /** 전날. */
  prev: pair,
  /** 전주 같은 요일. 계정 수처럼 그날 것을 읽지 않은 줄은 null. */
  week: pair.nullable(),
});
const ratio = z.object({ num: z.number(), den: z.number() });

export const owlSnapshotSchema = z.object({
  v: z.literal(1),
  day: z.string(),
  overall: z.array(row),
  retention: z.array(z.object({ label: z.string(), web: ratio, ios: ratio })),
  instagramLine: z.string().nullable(),
  fairs: z.array(z.object({ id: z.string(), name: z.string(), period: z.string(), phase: z.string(), rows: z.array(row) })),
  checks: z.array(
    z.object({
      platform: z.enum(["web", "ios"]),
      allZero: z.boolean(),
      zero: z.array(z.string()),
      unknown: z.array(z.object({ name: z.string(), count: z.number() })),
    }),
  ),
  todo: z.string().nullable(),
  /** 그날 슬랙에 보낸 글 그대로. */
  slackText: z.string(),
});

export type OwlSnapshot = z.infer<typeof owlSnapshotSchema>;
export type OwlSnapshotRow = z.infer<typeof row>;

type Key = keyof Omit<DayCounts, "byName" | "total">;
const pick = (c: PerPlatform<DayCounts>, k: Key) => ({ web: c.web[k], ios: c.ios[k] });

const METRIC_ROWS: [string, Key][] = [
  ["지도 연 사람", "mapOpen"],
  ["하트", "heart"],
  ["다녀왔어요", "visit"],
  ["검색 사용", "search"],
  ["로그인", "loginDone"],
  ["로그인 제안", "loginPrompt"],
];

export function buildOwlSnapshot(input: DailyInput, report: DailyReport): OwlSnapshot {
  const { day, events } = input;
  const prevDay = addDays(day, -1);
  const weekDay = addDays(day, -7);
  const cur = countDay(events, day);
  const prev = countDay(events, prevDay);
  const week = countDay(events, weekDay);
  const acc = countAccounts(input.accounts, day);
  const accPrev = countAccounts(input.accounts, prevDay);
  const only = (a: { web: number; ios: number }) => ({ web: a.web, ios: a.ios });

  const overall: OwlSnapshotRow[] = [
    { label: "새 사용자", cur: only(acc), prev: only(accPrev), week: null },
    { label: "새 기기", cur: countNewDevices(events, day), prev: countNewDevices(events, prevDay), week: countNewDevices(events, weekDay) },
    ...METRIC_ROWS.map(([label, k]) => ({ label, cur: pick(cur, k), prev: pick(prev, k), week: pick(week, k) })),
  ];

  const fairs = openFairs(input.fairs, day).map(({ fair, phase }) => {
    const c = countDay(events, day, fair.id);
    const p = countDay(events, prevDay, fair.id);
    const w = countDay(events, weekDay, fair.id);
    return {
      id: fair.id,
      name: fair.name,
      period: periodLabel(fair.startDate.slice(0, 10), fair.endDate.slice(0, 10)),
      phase: phaseLabel(phase),
      rows: METRIC_ROWS.slice(0, 4).map(([label, k]) => ({ label, cur: pick(c, k), prev: pick(p, k), week: pick(w, k) })),
    };
  });

  const check = zeroCheck(cur);
  const r1 = retention(events, day, 1);
  const r7 = retention(events, day, 7);
  return {
    v: 1,
    day,
    overall,
    retention: [
      { label: "다시 온 비율 1일", web: r1.web, ios: r1.ios },
      { label: "다시 온 비율 7일", web: r7.web, ios: r7.ios },
    ],
    instagramLine: input.instagramLine ?? null,
    fairs,
    checks: (["web", "ios"] as const).map((platform) => ({ platform, ...check[platform] })),
    todo: report.todo,
    slackText: report.text,
  };
}

/** 저장된 스냅샷 읽기. 모양이 다르면 null(페이지가 "읽을 수 없는 모양"을 보인다). */
export function parseOwlSnapshot(version: number, data: unknown): OwlSnapshot | null {
  if (version !== OWL_SNAPSHOT_VERSION) return null;
  const r = owlSnapshotSchema.safeParse(data);
  return r.success ? r.data : null;
}
