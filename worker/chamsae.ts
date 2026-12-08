/**
 * 소식참새 — 세 레포(Roam, Roam-design, Roam-ios)의 하루 소식을 새 워크스페이스 #소식에 한 번 묶어 보낸다(2026-12-02 Ted).
 * 설계: docs/decisions/2026-12-02_소식참새-하루-소식.md
 *
 *   npm run chamsae -- --dry-run                       보낼 메시지를 콘솔에만 찍는다(슬랙, 상태 파일 안 고침)
 *   npm run chamsae -- --dry-run --since 2026-12-01    그날 0시(KST)부터 읽어 본다(회차와 상관없이 돈다)
 *   npm run chamsae                                    SLACK_CHAMSAE_BOT_TOKEN으로 보낸다(launchd kr.roam.chamsae, 21시)
 *
 * 허용한 출처만 읽는다: gh로 머지된 PR과 새 결정 문서, Roam-design 인계 현황판, App Store Connect TestFlight 빌드.
 * DB, 대화 기록, 메모리, docs/outreach는 읽지 않는다. 그래서 dotenv도 .env에서 이 봇이 쓰는 이름만 꺼낸다.
 *
 * 상태 파일(CHAMSAE_STATE_FILE, 기본 ~/Library/Application Support/Roam/chamsae-state.json): 끝낸 회차, 읽기 시작 시각,
 * 지난 소식 ts, 이미 실은 것. 보내기가 성공한 뒤에만 고친다 — 실패하면 다음에 깼을 때 다시.
 */
import { config as loadEnv } from "dotenv";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createSlackClient } from "@/lib/slack/client";
import { missingAscEnv, readTestflightBuilds } from "@/lib/chamsae/asc";
import { formatChamsae, newsTimes, type Section, type TestflightBuild } from "@/lib/chamsae/format";
import { decisionKey, handoffKey, prKey, readGithubNews, type GhRun } from "@/lib/chamsae/github";
import {
  ackLine,
  dueSlot,
  parseChamsaeState,
  readSince,
  rememberSent,
  rememberBuilds,
  newsDateLabel,
  wasAcknowledged,
  EMPTY_CHAMSAE_STATE,
  type ChamsaeState,
} from "@/lib/chamsae/state";
import { REPO_KEYS } from "@/lib/chamsae/format";
import { kstToday } from "@/lib/tokki/dates";
import { CHAMSAE_FAIL_MSG } from "@/lib/ops/chamsae-proxy";

// .env를 process.env에 통째로 풀지 않고 이 봇이 쓰는 이름만 옮긴다. 다른 비밀값(DB 등)은 이 프로세스에 들어오지 않는다.
const USED_ENV = [
  "SLACK_CHAMSAE_BOT_TOKEN",
  "SLACK_CHAMSAE_CHANNEL",
  "SLACK_CHAMSAE_PARTNER_USER_IDS",
  "CHAMSAE_STATE_FILE",
  "ASC_KEY_ID",
  "ASC_ISSUER_ID",
  "ASC_KEY_PATH",
  "ASC_APP_ID",
  "ASC_BUNDLE_ID",
];
{
  const parsed = loadEnv({ processEnv: {}, quiet: true }).parsed ?? {};
  for (const k of USED_ENV) if (process.env[k] === undefined && parsed[k] !== undefined) process.env[k] = parsed[k];
}

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const sinceArg = args.includes("--since") ? args[args.indexOf("--since") + 1] : null;
const nowArg = args.includes("--now") ? args[args.indexOf("--now") + 1] : null;
const NOW_MS = nowArg ? Date.parse(nowArg) : Date.now();
const STATE_FILE = process.env.CHAMSAE_STATE_FILE || join(homedir(), "Library", "Application Support", "Roam", "chamsae-state.json");

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

function readState(): ChamsaeState {
  if (!existsSync(STATE_FILE)) return { ...EMPTY_CHAMSAE_STATE, sent: [] };
  try {
    return parseChamsaeState(JSON.parse(readFileSync(STATE_FILE, "utf8")));
  } catch (e) {
    // 깨진 파일을 빈 상태로 덮으면 지난 소식을 다시 보낸다. 멈추고 사람이 보게 한다.
    throw new Error(`상태 파일을 읽지 못했어요: ${STATE_FILE} (${e instanceof Error ? e.message : e})`);
  }
}

function writeState(s: ChamsaeState) {
  if (DRY) return;
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, STATE_FILE);
}

/** gh 읽기. 읽기 명령(pr list, api GET)만 부른다. */
const gh: GhRun = (ghArgs) =>
  new Promise((resolve, reject) => {
    if (ghArgs[0] === "api" && ghArgs.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a))) {
      reject(new Error("gh api는 읽기만 해요"));
      return;
    }
    execFile("gh", ghArgs, { maxBuffer: 20 * 1024 * 1024, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`gh ${ghArgs.slice(0, 2).join(" ")} 실패: ${(stderr || err.message).trim().slice(0, 200)}`));
      else resolve(stdout);
    });
  });

async function readBuilds(since: string): Promise<Section<TestflightBuild> | null> {
  const missing = missingAscEnv(process.env);
  if (missing.length) {
    log("TestFlight 칸 건너뜀(env 없음)", { missing });
    return null;
  }
  try {
    const items = await readTestflightBuilds({ env: process.env, since, readKey: (p) => readFileSync(p.replace(/^~(?=\/)/, homedir()), "utf8") });
    return { ok: true, items };
  } catch (e) {
    log("TestFlight 빌드를 읽지 못했어요", { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    return { ok: false };
  }
}

async function main() {
  if (Number.isNaN(NOW_MS)) throw new Error(`--now를 읽지 못했어요: ${nowArg}`);
  if (sinceArg && !/^\d{4}-\d{2}-\d{2}$/.test(sinceArg)) throw new Error(`--since는 2026-12-01 모양이에요: ${sinceArg}`);
  const state = readState();
  const slot = dueSlot(state, NOW_MS);
  // --since는 손으로 돌려 보는 것이라 회차와 상관없이 돈다.
  const runSlot = slot ?? (sinceArg ? kstToday(NOW_MS) : null);
  if (!runSlot) {
    log("이번 회차는 이미 끝냈어요", { lastSlot: state.lastSlot });
    return;
  }
  const since = readSince(state, NOW_MS, sinceArg);
  const nowIso = new Date(NOW_MS).toISOString();
  const slack = createSlackClient({ bot: "chamsae", dryRun: DRY });
  log("소식참새 시작", { dryRun: DRY, slot: runSlot, since, state: STATE_FILE, firstRun: !state.lastSlot });

  const sent = new Set(state.sent);
  const news = await readGithubNews(gh, since, sent, log);
  const builds = await readBuilds(since);

  let acked: boolean | null = null;
  if (state.last) {
    try {
      const partners = (process.env.SLACK_CHAMSAE_PARTNER_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      acked = wasAcknowledged(await slack.replies(state.last.channel, state.last.ts), state.last.ts, partners);
    } catch (e) {
      log("지난 소식 확인을 읽지 못했어요", { error: e instanceof Error ? e.message : String(e) });
    }
  }

  const text = formatChamsae({
    // 제목 날짜는 실린 항목의 실제 날짜 범위다. 회차(runSlot)는 중복 전송을 막는 열쇠로만 쓴다.
    dateLabel: newsDateLabel(newsTimes({ prs: news.prs, decisions: news.decisions, builds }), NOW_MS),
    ackLine: ackLine(state.last, runSlot, acked),
    prs: news.prs,
    decisions: news.decisions,
    handoff: news.handoff,
    builds,
  });

  const keys = [
    ...REPO_KEYS.flatMap((k) => (news.prs[k].ok ? news.prs[k].items.map(prKey) : [])),
    ...(news.decisions.ok ? news.decisions.items.map((d) => decisionKey(d.repo, d.path)) : []),
    ...(news.handoff.ok ? news.handoff.items.map(handoffKey) : []),
    ...(builds?.ok ? builds.items.map((b) => `build:${b.id}`) : []),
  ];
  // 모든 칸을 읽었을 때만 읽기 구간을 넘긴다. 못 읽은 칸은 다음 회차에 같은 구간을 다시 읽고, 이미 실은 것은 sent로 거른다.
  const complete = news.complete && (builds === null || builds.ok);
  const next: ChamsaeState = {
    ...state,
    lastSlot: slot ?? state.lastSlot,
    since: complete ? nowIso : since,
    sent: rememberSent(state.sent, keys),
    // 관리자 개발 진행의 TestFlight 칸(0093). 상시 워커가 이 칸을 읽어 DB에 대신 넣는다.
    builds: rememberBuilds(state.builds, builds?.ok ? builds.items : []),
  };

  if (text) {
    const posted = await slack.postMessage({ text });
    if (!DRY) next.last = { channel: posted.channel, ts: posted.ts, slot: runSlot };
    log(DRY ? "소식 찍음(dry-run)" : "소식 보냄", { keys: keys.length, complete });
  } else {
    log("소식 없음 — 보내지 않음", { complete });
  }
  if (DRY) {
    log("dry-run — 슬랙과 상태 파일을 고치지 않음");
    return;
  }
  writeState(next);
}

// 참새는 DB 비밀값을 받지 않는다(설계 유지, 헤더 결정 12-07). 관리자 자동화 화면의 기록은 상시 워커가
// 상태 파일(성공)과 이 로그의 "실패" 줄을 읽어 대신 남긴다(worker/chamsae-proxy.ts). 그래서 실패를 JSON 한 줄로 남긴다.
void main().catch((e) => {
  log(CHAMSAE_FAIL_MSG, { error: (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 400) });
  console.error(e);
  process.exit(1);
});
