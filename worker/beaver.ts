/**
 * 점검비버 — 어드민 현황이 바뀌면 새 워크스페이스 #어드민에 알린다. launchd(kr.roam.beaver)가 10분마다 부른다.
 *
 *   npm run beaver -- --dry-run     보낼 메시지를 콘솔에만 찍는다(토큰 없이, 상태 파일도 안 고친다)
 *   npm run beaver                  SLACK_BEAVER_BOT_TOKEN으로 보낸다
 *
 * 무엇을 보내나
 * - 어드민 홈 "오늘 처리할 것"(loadAdminToday)에서 지난번보다 늘어난 칸, 오류 로그(issueGroups)의 새 발생.
 *   계산은 홈과 같은 함수, 고르기와 문장은 lib/admin/beaver.ts. 메시지 끝에 [확인했어요] 버튼.
 * - BEAVER_ARTICLES=1이면 아직 안 올린 승인 대기 아티클을 09:30 보고와 같은 글과 [승인] [반려] 버튼으로.
 *   버튼은 /api/slack/interactions가 점검비버 서명으로 받아 같은 decideArticle을 탄다.
 *
 * 이미 보낸 것은 상태 파일(BEAVER_STATE_FILE, 기본 ~/Library/Application Support/Roam/beaver-state.json)로 거른다.
 * 보내기가 성공한 뒤에만 상태를 고친다 — 실패하면 다음 회차에 다시 보낸다.
 * 상태 파일이 없으면(처음) 지금 쌓인 것을 한 번 다 보낸다. 줄이 많으면 칸마다 15줄에서 접는다.
 * 옛 워크스페이스 보고(sweep.ts, SLACK_WEBHOOK_URL)는 그대로 돈다.
 */
import { config as loadEnv } from "dotenv";
// 맨 Node라 .env를 직접 읽는다. repositories가 env를 읽기 전이어야 한다(sweep.ts와 같은 이유).
loadEnv();
process.env.ROAM_WORKER = "1";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getRepository } from "@/lib/repositories";
import { loadAdminToday } from "@/lib/admin/today-load";
import { issueGroups } from "@/lib/admin/queues";
import { withRunMemo } from "@/lib/repositories/read-memo";
import { todayISO } from "@/lib/exhibition/current";
import {
  articlesToSend,
  diffAdminToday,
  formatBeaverReport,
  parseBeaverState,
  EMPTY_BEAVER_STATE,
  type BeaverState,
} from "@/lib/admin/beaver";
import { formatArticleSection, heroImage, slackPayload } from "@/lib/articles/slack";
import { createSlackClient, SlackApiError } from "@/lib/slack/client";
import { ackBlock } from "@/lib/slack/ack";
import type { Article } from "@/lib/types";
import { runWithHeartbeat } from "./heartbeat";

const DRY = process.argv.includes("--dry-run");
const STATE_FILE =
  process.env.BEAVER_STATE_FILE || join(homedir(), "Library", "Application Support", "Roam", "beaver-state.json");
const APP_URL = process.env.SLACK_LINK_BASE_URL ?? "https://roam.ai.kr";

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

function readState(): BeaverState {
  if (!existsSync(STATE_FILE)) return { ...EMPTY_BEAVER_STATE };
  try {
    return parseBeaverState(JSON.parse(readFileSync(STATE_FILE, "utf8")));
  } catch (e) {
    // 깨진 파일을 빈 상태로 덮으면 30일 치를 다시 보낸다. 멈추고 사람이 보게 한다.
    throw new Error(`상태 파일을 읽지 못했어요: ${STATE_FILE} (${e instanceof Error ? e.message : e})`);
  }
}

function writeState(s: BeaverState) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, STATE_FILE);
}

async function main() {
  const repo = await getRepository();
  const slack = createSlackClient({ bot: "beaver", dryRun: DRY });
  const state = readState();
  const now = new Date().toISOString();
  const beaverArticles = process.env.BEAVER_ARTICLES === "1";
  log("점검비버 시작", { dryRun: DRY, mode: repo.mode, state: STATE_FILE, firstRun: !state.lastCheckedAt, beaverArticles });

  // ① 아티클(켰을 때만). 다른 칸이 실패해도 이것은 따로 간다.
  let articleIds = state.articleIds;
  if (beaverArticles) {
    try {
      const drafts: Article[] = await repo.listArticles({ status: ["draft"], limit: 20 });
      const pick = articlesToSend(
        drafts.map((d) => d.id),
        state,
      );
      if (pick.send) {
        const text = formatArticleSection(
          { drafts, note: null, nextDraftOn: null },
          { appUrl: APP_URL, linkSecret: process.env.ARTICLE_LINK_SECRET || undefined },
        )!;
        const withImage = slackPayload(text, { buttonsFor: drafts[0], image: heroImage(drafts[0], APP_URL) });
        try {
          await slack.postMessage({ text, blocks: withImage.blocks as unknown[] });
        } catch (e) {
          // 슬랙이 대표 사진을 못 받으면 메시지 전체가 거절된다(sweep.ts와 같다). 사진 없이 다시.
          if (!(e instanceof SlackApiError) || !/invalid_blocks|downloading image/i.test(e.code)) throw e;
          log("사진 블록 거절 — 사진 없이 다시", { code: e.code });
          await slack.postMessage({ text, blocks: slackPayload(text, { buttonsFor: drafts[0] }).blocks as unknown[] });
        }
        log("아티클 보냄", { drafts: drafts.length });
      }
      articleIds = pick.articleIds;
    } catch (e) {
      // 0070 전이거나 보내기 실패. 지난 목록을 지켜 다음 회차에 다시 본다.
      log("아티클 건너뜀", { error: e instanceof Error ? e.message : String(e) });
    }
    // 아래 현황 보내기가 실패해도 이미 보낸 아티클을 다시 보내지 않게 먼저 적는다.
    if (!DRY && articleIds !== state.articleIds) writeState({ ...state, articleIds });
  }

  // ② 어드민 홈 칸과 오류. 홈과 같은 함수로 센다.
  const today = todayISO();
  const { data: exhibitions } = await repo.listExhibitions({ limit: 100, includeUnpublished: true });
  // 다가오는 박람회 표(upcoming)는 보내지 않으니 부스 목록과 배치도 목록은 넘기지 않는다.
  // 홈 칸과 오류 묶음이 같은 오류 로그, 브랜드 그래프, 부스 목록을 한 번씩만 읽게 한 회차 겉감을 같이 쓴다(read-memo.ts, 2026-12-13 egress).
  const runRepo = withRunMemo(repo);
  const view = await loadAdminToday(runRepo, { exhibitions, boothsByFair: new Map(), today, floorplanSlugs: new Set() });
  const groups = await issueGroups(runRepo);
  const diff = diffAdminToday({
    items: view.items,
    issues: groups,
    state,
    now,
    skip: beaverArticles ? ["articles"] : [],
  });
  const text = formatBeaverReport(diff, APP_URL);
  if (text) {
    await slack.postMessage({
      text,
      blocks: [{ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } }, ackBlock()],
    });
    log(DRY ? "현황 찍음(dry-run)" : "현황 보냄", { rises: diff.rises.length, issues: diff.issues.length });
  } else {
    log("늘어난 것 없음 — 보내지 않음");
  }

  const next: BeaverState = { ...diff.next, articleIds };
  if (DRY) {
    log("dry-run — 상태 파일을 고치지 않음");
    return;
  }
  writeState(next);
}

// 돌았다는 기록(0085, 관리자 자동화 화면). dry-run과 손으로 돌려 보는 옵션은 남기지 않는다.
void runWithHeartbeat("beaver", main, { skip: DRY }).catch((e) => {
  console.error(e);
  process.exit(1);
});
