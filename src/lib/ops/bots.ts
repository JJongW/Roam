import type { BotHeartbeat } from "@/lib/types";
import { CHAMSAE_RECORDED_BY } from "./chamsae-proxy";

/**
 * 자동화 화면의 봇과 워커 목록(2026-12-07 Ted, PRD 인터뷰 7, 시안 자동화 A 봇별 카드).
 * 이름, 채널, 도는 시각은 worker/launchd/*.plist, vercel.json, src/lib/slack/bots.ts 그대로다. 바뀌면 여기도 고친다.
 *
 * 권한(Ted 12-07): 승인 없이 하는 일은 읽기와 보고, 빈칸 채우기, 보드 상태 바꾸기뿐이다. 나머지는 승인을 받는다.
 * auto는 승인 없이 하는 일, approval은 승인을 받는 일이다. 화면은 초록과 주황 꼬리표로 나눠 보인다.
 *
 * 상태는 bot_heartbeat(0085)에서 센다. 열쇠(key)마다 staleAfterMin 안에 기록이 없으면 늦음이다.
 * 맥이 잠들었거나 꺼졌으면 늦음으로 보인다. 그 자체로 알 수 있는 건 "기록이 없다"까지다.
 */

export interface BotKey {
  key: string;
  label: string;
  /** 이 시간(분)보다 오래 기록이 없으면 늦음. 도는 간격에 여유를 더한 값. */
  staleAfterMin: number;
}

export interface BotDef {
  id: string;
  name: string;
  kind: "slack" | "mac" | "server";
  /** 채널이나 맥 launchd 이름, 서버. */
  where: string;
  schedule: string;
  keys: BotKey[];
  auto: string[];
  approval: string[];
  /** 이 봇 대신 기록을 남기는 쪽. 참새는 DB 비밀값을 받지 않아 상시 워커가 참새 파일을 읽어 남긴다(chamsae-proxy.ts). */
  recordedBy?: string;
  /** 맥 launchd 잡. 재시작은 버튼 없이 명령 복사만(PRD 인터뷰 7). */
  launchd?: string[];
}

const DAY = 24 * 60;

export const BOTS: BotDef[] = [
  {
    id: "tokki",
    name: "달력토끼",
    kind: "slack",
    where: "#일정",
    schedule: "9시 브리핑, 18시 내일 마감 알림, 5분마다 스레드 읽기",
    keys: [
      { key: "tokki", label: "알림", staleAfterMin: 16 * 60 },
      { key: "tokki-poll", label: "스레드 읽기", staleAfterMin: 20 },
    ],
    auto: ["마감 알림", "스레드 읽기"],
    approval: ["할 일 확정"],
    launchd: ["kr.roam.tokki", "kr.roam.tokki-poll"],
  },
  {
    id: "penguin",
    name: "우편펭귄",
    kind: "slack",
    where: "#연락",
    schedule: "계속 돌며 15초마다 초안 대기열 확인",
    keys: [{ key: "penguin", label: "초안 워커", staleAfterMin: 20 }],
    auto: ["답장 초안 쓰기", "보드 상태 바꾸기"],
    approval: ["Aside에게 넘기기", "초안 버리기", "처리함 기록"],
    launchd: ["kr.roam.penguin"],
  },
  {
    id: "owl",
    name: "지표부엉이",
    kind: "slack",
    where: "#지표",
    schedule: "매일 9시 5줄 브리핑과 리포트 링크, 끝난 행사 분석 문장, 3시간마다 수집 끊김과 나빠짐 바로 알림",
    keys: [
      { key: "owl", label: "지표 보고", staleAfterMin: DAY + 60 },
      { key: "owl-watch", label: "수집 끊김과 나빠짐 알림", staleAfterMin: 3 * 60 + 30 },
    ],
    auto: ["지표 보고", "분석 문장 저장", "수집 끊김 알림", "나빠짐 알림"],
    approval: [],
    launchd: ["kr.roam.owl", "kr.roam.owl-watch"],
  },
  {
    id: "beaver",
    name: "점검비버",
    kind: "slack",
    where: "#어드민",
    schedule: "10분마다 처리 대기와 Aside 감시, 항목당 메시지 하나를 고쳐 씀",
    keys: [{ key: "beaver", label: "처리 대기 감시", staleAfterMin: 30 }],
    auto: ["처리 대기 감시", "오류 알림", "Aside 감시"],
    approval: ["아티클 게시"],
    launchd: ["kr.roam.beaver"],
  },
  {
    id: "chamsae",
    name: "소식참새",
    kind: "slack",
    where: "#소식",
    schedule: "21시 세 레포 하루 소식",
    keys: [{ key: "chamsae", label: "소식 보고", staleAfterMin: DAY + 60 }],
    recordedBy: CHAMSAE_RECORDED_BY,
    auto: ["소식 보고"],
    approval: [],
    launchd: ["kr.roam.chamsae"],
  },
  {
    id: "worker",
    name: "상시 워커",
    kind: "mac",
    where: "kr.roam.worker",
    schedule: "계속 돌며 쉴 때 10초마다 작업 표 확인",
    keys: [{ key: "worker", label: "작업 워커", staleAfterMin: 20 }],
    auto: ["빈칸 채우기 초안"],
    approval: ["초안을 운영에 반영"],
    launchd: ["kr.roam.worker"],
  },
  {
    id: "sweep",
    name: "아침 보고",
    kind: "mac",
    where: "kr.roam.sweep",
    schedule: "매일 9시 30분, 옛 워크스페이스",
    keys: [{ key: "sweep", label: "아침 보고", staleAfterMin: DAY + 60 }],
    auto: ["적체 보고", "아티클 초안"],
    approval: ["아티클 게시"],
    launchd: ["kr.roam.sweep"],
  },
  {
    id: "autotag",
    name: "자동 태깅",
    kind: "mac",
    where: "kr.roam.autotag",
    schedule: "계속 돌며 작업이 없으면 1분 쉬기",
    keys: [{ key: "autotag", label: "태깅 워커", staleAfterMin: 20 }],
    auto: ["태그 후보 채우기"],
    approval: ["태그 확정(태그 검토)"],
    launchd: ["kr.roam.autotag"],
  },
  {
    id: "voc",
    name: "VOC 고르기",
    kind: "mac",
    where: "kr.roam.voc",
    schedule: "15분마다 새 인스타 댓글, 브랜드 답장, 메일 읽고 주제 붙이기",
    keys: [{ key: "voc", label: "VOC 고르기", staleAfterMin: 45 }],
    auto: ["질문과 불편 댓글을 VOC로 옮기기", "브랜드 답장의 서비스 얘기 옮기기", "방문객 메일 옮기기", "빈 주제 붙이기"],
    approval: [],
    launchd: ["kr.roam.voc"],
  },
  {
    id: "card-news-autolink",
    name: "카드뉴스 자동 잇기",
    kind: "mac",
    where: "kr.roam.card-news-autolink",
    schedule: "10분마다 인스타 최근 게시물을 편에 잇고 연락 보드 체크 켜기(설치는 Ted 확인 뒤)",
    keys: [{ key: "card-news-autolink", label: "카드뉴스 자동 잇기", staleAfterMin: 40 }],
    auto: ["올라간 편에 게시물 잇기", "빈 올릴 시각을 올린 시각으로", "보드 업로드 완료, 게시 전 공유, 감사 답장 완료 켜기"],
    approval: [],
    launchd: ["kr.roam.card-news-autolink"],
  },
  {
    id: "cron",
    name: "Vercel Cron",
    kind: "server",
    where: "서버",
    schedule: "새벽 3시 30분 카드뉴스 사진 정리, 3시 45분 VOC 아닌 댓글과 메일 지우기, 9시 펭귄 아침 목록, 10시 브랜드 등장 알림, 12시 멈춘 일 다시, 13시 인스타 토큰 갱신, 13시 30분 인스타 성과 수집, 23시 30분 카드뉴스 자동 잇기",
    keys: [
      { key: "cron:penguin-morning", label: "펭귄 아침 목록", staleAfterMin: DAY + 60 },
      { key: "cron:brand-appear", label: "브랜드 등장 알림", staleAfterMin: DAY + 60 },
      { key: "cron:requeue-stale", label: "멈춘 일 다시", staleAfterMin: DAY + 60 },
      { key: "cron:ig-token-refresh", label: "인스타 토큰 갱신", staleAfterMin: DAY + 60 },
      { key: "cron:ig-insights", label: "인스타 성과 수집", staleAfterMin: DAY + 60 },
      { key: "cron:storage-cleanup", label: "카드뉴스 사진 정리", staleAfterMin: DAY + 60 },
      { key: "cron:voc-cleanup", label: "VOC 아닌 댓글과 메일 지우기", staleAfterMin: DAY + 60 },
      { key: "cron:card-news-autolink", label: "카드뉴스 자동 잇기", staleAfterMin: DAY + 60 },
    ],
    auto: ["펭귄 아침 목록", "멈춘 일 다시 줄 세우기", "인스타 토큰 갱신", "인스타 성과 수집", "브랜드 등장 알림", "게시 7일 지난 카드뉴스 사진 지우기", "VOC로 안 간 댓글과 메일 90일 뒤 지우기", "올라간 카드뉴스 편 잇기(하루 한 번 메움)"],
    approval: [],
  },
];

export type BotState = "ok" | "failed" | "late" | "none";

export const BOT_STATE_LABEL: Record<BotState, string> = { ok: "정상", failed: "실패", late: "늦음", none: "기록 없음" };

export interface BotKeyView extends BotKey {
  state: BotState;
  /** 가장 최근 기록(실행이나 살아 있음). */
  last: BotHeartbeat | null;
  /** 가장 최근 실행(run). 계속 도는 워커는 없을 수 있다. */
  lastRun: BotHeartbeat | null;
}

export interface BotCard extends BotDef {
  state: BotState;
  keyViews: BotKeyView[];
  /** 읽은 구간 안의 실패 수. */
  failures: number;
  /** 최근 기록 몇 줄(최근 것 먼저). */
  recent: BotHeartbeat[];
}

/** 카드 상태는 열쇠 가운데 가장 나쁜 것: 실패 > 늦음 > 기록 없음 > 정상. */
const RANK: Record<BotState, number> = { failed: 3, late: 2, none: 1, ok: 0 };

export function keyState(rows: BotHeartbeat[], staleAfterMin: number, nowMs: number): BotState {
  const last = rows[0];
  if (!last) return "none";
  if (!last.ok) return "failed";
  return nowMs - Date.parse(last.finishedAt) > staleAfterMin * 60_000 ? "late" : "ok";
}

/** rows는 최근 것 먼저(listBotHeartbeats 그대로). */
export function buildBotCards(rows: BotHeartbeat[], nowMs: number, recentPerBot = 5): BotCard[] {
  const byKey = new Map<string, BotHeartbeat[]>();
  for (const r of rows) byKey.set(r.bot, [...(byKey.get(r.bot) ?? []), r]);
  return BOTS.map((def) => {
    const keyViews = def.keys.map((k): BotKeyView => {
      const mine = byKey.get(k.key) ?? [];
      return { ...k, state: keyState(mine, k.staleAfterMin, nowMs), last: mine[0] ?? null, lastRun: mine.find((r) => r.kind === "run") ?? null };
    });
    const mine = def.keys.flatMap((k) => byKey.get(k.key) ?? []).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
    const state = keyViews.reduce<BotState>((worst, v) => (RANK[v.state] > RANK[worst] ? v.state : worst), "ok");
    return {
      ...def,
      state,
      keyViews,
      failures: mine.filter((r) => !r.ok).length,
      // 살아 있음 표시는 최근 기록 줄에서 뺀다(10분마다라 실행 줄을 덮는다). 실패한 표시는 남긴다.
      recent: mine.filter((r) => r.kind === "run" || !r.ok).slice(0, recentPerBot),
    };
  });
}

/** 최근 실패(모든 봇), 최근 것 먼저. */
export function recentFailures(rows: BotHeartbeat[], limit = 20): (BotHeartbeat & { botName: string })[] {
  const nameOf = new Map(BOTS.flatMap((b) => b.keys.map((k) => [k.key, `${b.name}${b.keys.length > 1 ? ` ${k.label}` : ""}`] as const)));
  return rows
    .filter((r) => !r.ok)
    .slice(0, limit)
    .map((r) => ({ ...r, botName: nameOf.get(r.bot) ?? r.bot }));
}

/** 맥 launchd 잡 다시 띄우기 명령. 화면은 복사만 한다(Roam-worker 실행본은 사람이 다룬다). */
export const kickstartCommand = (label: string) => `launchctl kickstart -k gui/$(id -u)/${label}`;
