/**
 * 달력토끼 — 새 워크스페이스 #일정에 박람회 일정과 할 일을 알린다(2026-12-02 Ted).
 * 설계: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
 *
 *   npm run tokki -- --slot [--dry-run]     시각별 알림(launchd kr.roam.tokki, 8시 12시 18시)
 *   npm run tokki -- --poll [--dry-run]     새 박람회 추천안 + 스레드 답장 반영(launchd kr.roam.tokki-poll, 5분마다)
 *
 * 시험용: --now 2026-12-03T09:10:00+09:00 으로 지금 시각을 바꾼다. --dry-run이면 슬랙에 보내지 않고,
 * 운영 DB에 쓰지 않고, 상태 파일도 고치지 않는다(보낼 메시지를 콘솔에만 찍는다).
 *
 * 상태 파일 둘(맥, worktree 밖):
 * - TOKKI_SLOT_STATE_FILE(기본 ~/Library/Application Support/Roam/tokki-slots.json): 오늘 보낸 회차
 * - TOKKI_STATE_FILE(기본 ~/Library/Application Support/Roam/tokki-state.json): 알린 박람회, 읽는 스레드
 * 두 잡이 따로 돌아 같은 파일을 동시에 고치지 않게 나눴다.
 */
import { config as loadEnv } from "dotenv";
// 맨 Node라 .env를 직접 읽는다. repositories가 env를 읽기 전이어야 한다(sweep.ts, beaver.ts와 같은 이유).
loadEnv();
process.env.ROAM_WORKER = "1";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getRepository, type Repository } from "@/lib/repositories";
import { parseApprovers } from "@/lib/articles/slack";
import { createSlackClient, type SlackClient } from "@/lib/slack/client";
import { addDays, kstToday } from "@/lib/tokki/dates";
import { TOKKI_RECIPE } from "@/lib/tokki/recipe";
import { runPoll } from "@/lib/tokki/poll";
import {
  fairEvents,
  markSent,
  parseSlotState,
  pickSlot,
  selectForSlot,
  sentToday,
  TOKKI_AHEAD_DAYS,
  TOKKI_SLOTS,
  type TokkiSlot,
} from "@/lib/tokki/slots";
import { formatSlotMessage } from "@/lib/tokki/format";
import { parsePollState } from "@/lib/tokki/state";
import type { Exhibition } from "@/lib/types";
import { runWithHeartbeat } from "./heartbeat";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const MODE = args.includes("--poll") ? "poll" : args.includes("--slot") ? "slot" : null;
const nowArg = args[args.indexOf("--now") + 1];
const NOW_MS = args.includes("--now") && nowArg ? Date.parse(nowArg) : Date.now();
const APP_URL = (process.env.SLACK_LINK_BASE_URL ?? "https://roam.ai.kr").replace(/\/+$/, "");
const DIR = join(homedir(), "Library", "Application Support", "Roam");
const SLOT_FILE = process.env.TOKKI_SLOT_STATE_FILE || join(DIR, "tokki-slots.json");
const POLL_FILE = process.env.TOKKI_STATE_FILE || join(DIR, "tokki-state.json");

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

function readJson<T>(file: string, parse: (raw: unknown) => T, empty: T): T {
  if (!existsSync(file)) return empty;
  try {
    return parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    // 깨진 파일을 빈 상태로 덮으면 지난 박람회 추천안과 오늘 알림을 다시 보낸다. 멈추고 사람이 보게 한다.
    throw new Error(`상태 파일을 읽지 못했어요: ${file} (${e instanceof Error ? e.message : e})`);
  }
}

function writeJson(file: string, value: unknown) {
  if (DRY) return;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

async function listFairs(repo: Repository): Promise<Exhibition[]> {
  const { data } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });
  return data;
}

const nameMap = (fairs: Exhibition[]) => new Map(fairs.map((f) => [f.id, f.name]));

// ── 시각별 알림 ────────────────────────────────────────────────────────────

async function runSlot(repo: Repository, slack: SlackClient) {
  const state = readJson(SLOT_FILE, parseSlotState, { version: 1 as const, date: null, sent: [] });
  const forced = args.includes("--slot-at") ? Number(args[args.indexOf("--slot-at") + 1]) : null;
  const slot: TokkiSlot | null =
    forced && (TOKKI_SLOTS as readonly number[]).includes(forced) ? (forced as TokkiSlot) : pickSlot(NOW_MS, sentToday(state, NOW_MS));
  if (!slot) {
    log("보낼 회차 없음", { sent: sentToday(state, NOW_MS) });
    return;
  }
  const today = kstToday(NOW_MS);
  const open = await repo.listOpsTasks({ status: ["open"], dueOnOrBefore: addDays(today, TOKKI_AHEAD_DAYS) });
  const fairs = await listFairs(repo);
  const msg = formatSlotMessage({
    slot,
    sections: selectForSlot(slot, open, today),
    events: fairEvents(fairs, today),
    today,
    fairNames: nameMap(fairs),
    adminUrl: `${APP_URL}/admin/tasks`,
  });
  if (msg) {
    await slack.postMessage({ text: msg.text, blocks: msg.blocks });
    log(DRY ? "알림 찍음(dry-run)" : "알림 보냄", { slot });
  } else {
    log("실을 것 없음 — 보내지 않음", { slot });
  }
  // 보내기가 성공했거나 보낼 게 없었을 때만 적는다. 보내다 실패하면 던져서 여기 오지 않는다 — 다음 회차 때 다시.
  writeJson(SLOT_FILE, markSent(state, slot, NOW_MS));
}

// ── 새 박람회 추천안과 스레드 답장(lib/tokki/poll.ts) ─────────────────────

async function runPollOnce(repo: Repository, slack: SlackClient) {
  const state = readJson(POLL_FILE, parsePollState, { version: 1 as const, fairIds: [], threads: {} });
  await runPoll(
    {
      repo,
      slack,
      nowMs: NOW_MS,
      approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
      dryRun: DRY,
      save: (s) => writeJson(POLL_FILE, s),
      log,
    },
    state,
    await listFairs(repo),
  );
}

async function main() {
  if (!MODE) throw new Error("--slot이나 --poll 중 하나를 주세요");
  if (Number.isNaN(NOW_MS)) throw new Error(`--now를 읽지 못했어요: ${nowArg}`);
  const repo = await getRepository();
  const slack = createSlackClient({ bot: "tokki", dryRun: DRY });
  log("달력토끼 시작", { mode: MODE, dryRun: DRY, repo: repo.mode, now: new Date(NOW_MS).toISOString(), recipe: TOKKI_RECIPE.length });
  if (MODE === "slot") await runSlot(repo, slack);
  else await runPollOnce(repo, slack);
  if (DRY) log("dry-run — 슬랙, DB, 상태 파일을 고치지 않음");
}

// 돌았다는 기록(0085, 관리자 자동화 화면). dry-run과 손으로 돌려 보는 옵션은 남기지 않는다.
void runWithHeartbeat(MODE === "poll" ? "tokki-poll" : "tokki", main, { skip: DRY || !MODE || args.includes("--now") }).catch((e) => {
  console.error(e);
  process.exit(1);
});
