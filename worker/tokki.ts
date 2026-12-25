/**
 * 달력토끼 — 새 워크스페이스 #일정에 박람회 일정과 할 일을 알린다(2026-12-02 Ted).
 * 설계: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md, 1차(12-22): docs/decisions/2026-12-22_달력토끼-1차.md
 *
 *   npm run tokki -- --slot [--dry-run]     9시 브리핑과 에스컬, 18시 내일 마감(launchd kr.roam.tokki)
 *   npm run tokki -- --poll [--dry-run]     새 박람회 추천안 + 스레드 답장 반영(launchd kr.roam.tokki-poll, 5분마다)
 *
 * 시험용: --now 2026-12-03T09:10:00+09:00 으로 지금 시각을 바꾼다. --slot-at 9|18 로 회차 하나만 돌린다.
 * --dry-run이면 슬랙에 보내지 않고, 운영 DB에 쓰지 않고, 상태 파일도 고치지 않는다(보낼 메시지를 콘솔에만 찍는다).
 *
 * 슬랙은 openBotSlack(lib/slack/records-server.ts)으로 연다: 브리핑, D-1, 에스컬은 같은 대상이면 원래 메시지를 고치고(upsert, 0112),
 * 보낸 것과 실패는 slack_log에 남고 실패는 점검비버 채널로 간다. 운영 DB가 막혀도 슬랙 보내기가 먼저다.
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
import type { SlackClient } from "@/lib/slack/client";
import { mentionsFor } from "@/lib/slack/mentions";
import type { RecordedSlack } from "@/lib/slack/publish";
import { openBotSlack } from "@/lib/slack/records-server";
import { addDays, kstToday } from "@/lib/tokki/dates";
import { TOKKI_RECIPE } from "@/lib/tokki/recipe";
import { runPoll, type PollDeps } from "@/lib/tokki/poll";
import {
  fairEvents,
  markSent,
  parseSlotState,
  pickSlots,
  selectBriefing,
  selectDueSoon,
  selectEscalations,
  sentToday,
  TOKKI_ESCALATE_DAYS,
  TOKKI_SLOTS,
  TOKKI_WEEK_DAYS,
  daysOverdue,
  type SlotState,
  type TokkiSlot,
} from "@/lib/tokki/slots";
import { escalationNote, formatBriefing, formatDueSoon, formatEscalation, type MentionOf } from "@/lib/tokki/format";
import { parsePollState } from "@/lib/tokki/state";
import type { Exhibition } from "@/lib/types";
import { runWithHeartbeat } from "./heartbeat";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const MODE = args.includes("--poll") ? "poll" : args.includes("--slot") ? "slot" : null;
const nowArg = args[args.indexOf("--now") + 1];
const NOW_MS = args.includes("--now") && nowArg ? Date.parse(nowArg) : Date.now();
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

/** 담당 → 멘션. 부르지 못한 사람(슬랙 id가 env에 없음)은 로그에만 남긴다. */
function mentionOf(event: "tokki.task-line" | "tokki.escalation", missing: Set<string>): MentionOf {
  return (assignee) => {
    const m = mentionsFor(event, { env: process.env, owner: assignee });
    for (const name of m.missing) missing.add(name);
    return m.text;
  };
}

// ── 9시와 18시 ─────────────────────────────────────────────────────────────
// 읽기는 회차마다 열린 할 일 한 번(마감이 이번 주 끝까지), 9시만 박람회 목록과 제안 목록 한 번씩. 8, 12, 18시 세 번이던 때보다 적다.

async function runBriefing(repo: Repository, slack: RecordedSlack) {
  const today = kstToday(NOW_MS);
  const missing = new Set<string>();
  const open = await repo.listOpsTasks({ status: ["open"], dueOnOrBefore: addDays(today, TOKKI_WEEK_DAYS) });
  const [fairs, plans] = await Promise.all([listFairs(repo), repo.listOpsFairPlans()]);
  const fairNames = nameMap(fairs);
  const msg = formatBriefing({
    briefing: selectBriefing(open, today),
    events: fairEvents(fairs, plans, today),
    today,
    fairNames,
    mentionOf: mentionOf("tokki.task-line", missing),
  });
  if (msg) {
    // 같은 날 다시 돌면(맥이 깨어나 RunAtLoad) 새로 쌓지 않고 그날 브리핑을 고친다.
    const r = await slack.upsert({ kind: "tokki-briefing", targetKey: today }, { text: msg.text, blocks: msg.blocks });
    log(DRY ? "브리핑 찍음(dry-run)" : "브리핑 보냄", { mode: r.mode });
  } else {
    log("브리핑에 실을 것 없음 — 보내지 않음");
  }

  // 에스컬: 마감 3일 지남, 그 뒤로 3일마다. 할 일마다 메시지 하나를 고쳐 쓰고, 다시 알릴 때는 그 스레드에 두 사람을 부른다.
  const escalate = mentionOf("tokki.escalation", missing);
  for (const task of selectEscalations(open, today)) {
    const mentions = escalate(task.assignee);
    const m = formatEscalation({ task, today, fairNames, mentions });
    const repeat = daysOverdue(task.dueOn, today) > TOKKI_ESCALATE_DAYS;
    const r = await slack.upsert(
      { kind: "tokki-escalation", targetKey: task.id },
      { text: m.text, blocks: m.blocks, ...(repeat ? { threadNote: escalationNote(task, today, mentions) } : {}) },
    );
    log(DRY ? "에스컬 찍음(dry-run)" : "에스컬 보냄", { task: task.id, mode: r.mode });
  }
  if (missing.size) log("슬랙 id가 없어 부르지 못한 담당", { names: [...missing] });
}

async function runDueSoon(repo: Repository, slack: RecordedSlack) {
  const today = kstToday(NOW_MS);
  const missing = new Set<string>();
  const open = await repo.listOpsTasks({ status: ["open"], dueOnOrBefore: addDays(today, 1) });
  const tasks = selectDueSoon(open, today);
  if (!tasks.length) {
    log("내일 마감 없음 — 보내지 않음");
    return;
  }
  const msg = formatDueSoon({ tasks, today, fairNames: nameMap(await listFairs(repo)), mentionOf: mentionOf("tokki.task-line", missing) })!;
  const r = await slack.upsert({ kind: "tokki-due-soon", targetKey: today }, { text: msg.text, blocks: msg.blocks });
  log(DRY ? "내일 마감 찍음(dry-run)" : "내일 마감 보냄", { mode: r.mode, count: tasks.length });
  if (missing.size) log("슬랙 id가 없어 부르지 못한 담당", { names: [...missing] });
}

async function runSlot(repo: Repository, slack: RecordedSlack) {
  let state: SlotState = readJson(SLOT_FILE, parseSlotState, { version: 1 as const, date: null, sent: [] });
  const forced = args.includes("--slot-at") ? Number(args[args.indexOf("--slot-at") + 1]) : null;
  const slots: TokkiSlot[] =
    forced && (TOKKI_SLOTS as readonly number[]).includes(forced) ? [forced as TokkiSlot] : pickSlots(NOW_MS, sentToday(state, NOW_MS));
  if (!slots.length) {
    log("보낼 회차 없음", { sent: sentToday(state, NOW_MS) });
    return;
  }
  for (const slot of slots) {
    if (slot === 9) await runBriefing(repo, slack);
    else await runDueSoon(repo, slack);
    // 보내기가 성공했거나 보낼 게 없었을 때만 적는다. 보내다 실패하면 던져서 여기 오지 않는다 — 다음에 불릴 때 다시.
    state = markSent(state, slot, NOW_MS);
    writeJson(SLOT_FILE, state);
  }
}

// ── 새 박람회 추천안과 스레드 답장(lib/tokki/poll.ts) ─────────────────────

async function runPollOnce(repo: Repository, client: SlackClient, slack: RecordedSlack) {
  const state = readJson(POLL_FILE, parsePollState, { version: 1 as const, fairIds: [], threads: {} });
  // 추천안은 ops_fair_plan.slack_ts로 같은 메시지를 고친다(0081). 새로 보내는 글만 기록되는 길(slack.post)로 보내 실패를 알린다.
  const pollSlack: PollDeps["slack"] = {
    postMessage: (input) => slack.post({ ...input, kind: input.threadTs ? "tokki-thread" : "tokki-plan" }),
    updateMessage: (input) => client.updateMessage(input),
    replies: (channel, ts) => client.replies(channel, ts),
  };
  await runPoll(
    {
      repo,
      slack: pollSlack,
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
  const { client, slack } = openBotSlack("tokki", { dryRun: DRY, log });
  log("달력토끼 시작", { mode: MODE, dryRun: DRY, repo: repo.mode, now: new Date(NOW_MS).toISOString(), recipe: TOKKI_RECIPE.length });
  if (MODE === "slot") await runSlot(repo, slack);
  else await runPollOnce(repo, client, slack);
  if (DRY) log("dry-run — 슬랙, DB, 상태 파일을 고치지 않음");
}

// 돌았다는 기록(0085, 관리자 자동화 화면). dry-run과 손으로 돌려 보는 옵션은 남기지 않는다.
void runWithHeartbeat(MODE === "poll" ? "tokki-poll" : "tokki", main, { skip: DRY || !MODE || args.includes("--now") }).catch((e) => {
  console.error(e);
  process.exit(1);
});
