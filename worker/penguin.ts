/**
 * 우편펭귄 초안 워커 — Ted 맥에서 계속 돌며 "초안 대기"를 집어 claude -p(구독)로 답장 초안을 쓴다(2026-12-02 Ted).
 * 설계: docs/decisions/2026-12-02_우편펭귄-대화.md "초안(맥의 claude -p)"
 *
 *   npm run penguin              계속 돈다(launchd kr.roam.penguin, KeepAlive)
 *   npm run penguin -- --once    잡 하나만(없으면 바로) 처리하고 끝낸다. 손으로 확인할 때
 *
 * - 대기열은 job 표(0052)의 type "penguin_draft"(초안)와 "penguin_chat"(명령으로 안 읽힌 말, 2026-12-02 Ted)이다.
 *   Vercel /api/slack/events가 넣는다. 대화 잡은 같은 claude -p 안전 플래그에 CHAT_SYSTEM으로 의도 JSON을 받아
 *   lib/penguin/chat.ts가 처리한다. 다시 하지 않고(max_attempts 1), 실패나 60초 초과면 "지금은 못 알아들었어요"를 그 자리에 단다.
 * - "penguin_header"(2026-12-11 Ted)는 Aside가 슬랙에서 헤더에게 한 `[헤더]` 글이다. Claude를 부르지 않고 헤더 받은편지함 파일에
 *   덧붙인다(lib/penguin/header-inbox.ts). 경로는 env HEADER_INBOX_PATH, 없으면 이 레포 기준 ../Roam-design/docs/outreach/header-inbox.md.
 * - 15초마다 본다(PENGUIN_POLL_MS). 잡을 하나 끝내면 쉬지 않고 바로 다음을 본다. 대화 봇이라 빠른 답이 필요하다.
 * - 집기는 claim_job RPC(for update skip locked)라 같은 요청을 두 번 처리하지 않는다.
 * - 실패하면 세 번까지(처음 포함) 다시 하고, 마지막에도 실패하면 스레드에 "초안을 못 썼어요(이유)"를 남긴다.
 * - 맥이 꺼져 있으면 잡은 queued로 남았다가 켜지면 쓴다. 기다리는 동안 Vercel이 단 "초안 쓰는 중이에요"만 보인다.
 * - 슬랙에 쓸 때는 맥 .env의 SLACK_PENGUIN_BOT_TOKEN을 쓴다. claude 자식 프로세스에는 비밀값을 넘기지 않는다(lib/penguin/claude.ts).
 */
import os from "node:os";
import { config as loadEnv } from "dotenv";
// 맨 Node라 .env를 직접 읽는다. repositories가 env를 읽기 전이어야 한다(index.ts, tokki.ts와 같은 이유).
loadEnv();
process.env.ROAM_WORKER = "1";
import { getRepository } from "@/lib/repositories";
import { hasSupabase } from "@/lib/env";
import { todayISO } from "@/lib/exhibition/current";
import { parseApprovers } from "@/lib/articles/slack";
import { runPenguinChatJob, type RecentMessage } from "@/lib/penguin/chat";
import { createClaudeCliWriter, penguinModel } from "@/lib/penguin/claude";
import { CHAT_SYSTEM } from "@/lib/penguin/intent";
import { PENGUIN_CHAT_JOB, PENGUIN_DRAFT_JOB, runPenguinJob } from "@/lib/penguin/job";
import { PENGUIN_HEADER_JOB } from "@/lib/penguin/header";
import { headerInboxPath, runPenguinHeaderJob } from "@/lib/penguin/header-inbox";
import { getPenguinStore } from "@/lib/penguin/store";
import { createSlackClient } from "@/lib/slack/client";
import { createServiceClient } from "@/lib/supabase/server";
import { workerHeartbeat } from "./heartbeat";

const WORKER = `${os.hostname()}:${process.pid}:penguin`;
/** 이 워커가 집는 잡. 초안(penguin_draft), 대화 읽기(penguin_chat, 2026-12-02 Ted), 헤더 받은편지함(penguin_header, 2026-12-11 Ted). */
const JOB_TYPES = [PENGUIN_CHAT_JOB, PENGUIN_HEADER_JOB, PENGUIN_DRAFT_JOB];
/** 헤더 받은편지함 파일. 시작할 때 한 번 정한다. */
const HEADER_INBOX = headerInboxPath();
/** 대화 읽기는 짧은 JSON 하나라 초안보다 짧게 끊는다. 넘으면 "지금은 못 알아들었어요"를 단다. */
const CHAT_TIMEOUT_MS = 60_000;
/** 대화 맥락으로 읽는 앞 글 수. */
const RECENT_FETCH = 8;
const POLL_MS = Number(process.env.PENGUIN_POLL_MS ?? 15_000);
const ONCE = process.argv.includes("--once");
/** 이보다 오래 running인 펭귄 잡은 죽은 워커가 들고 있던 것이다(claude 제한 120초 + 슬랙 올리기). */
const STALE_MS = 5 * 60_000;

let stopping = false;
let wake: (() => void) | null = null;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log("종료 신호 — 지금 잡을 마치고 멈춥니다");
    stopping = true;
    wake?.();
  });
}

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), worker: WORKER, msg, ...extra }));
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

/**
 * 이 워커가 죽으며 남긴 펭귄 잡을 큐로 되돌린다. 펭귄 잡만 본다 — requeue_stale_jobs(0052)는 모든 종류를 되돌려서,
 * 상시 워커(kr.roam.worker)가 오래 돌리는 초안 잡까지 건드릴 수 있다.
 */
async function requeueStale(): Promise<number> {
  if (!hasSupabase) return 0;
  const { data, error } = await createServiceClient()
    .from("job")
    .update({ status: "queued", claimed_by: null, last_error: "펭귄 워커가 응답 없이 사라짐(회수됨)" })
    .in("type", JOB_TYPES)
    .eq("status", "running")
    .lt("claimed_at", new Date(Date.now() - STALE_MS).toISOString())
    .select("id");
  if (error) throw new Error(`펭귄 잡 회수 실패: ${error.message}`);
  return data?.length ?? 0;
}

async function main() {
  const repo = await getRepository();
  const slack = createSlackClient({ bot: "penguin" });
  const deps = {
    repo,
    store: getPenguinStore(),
    post: async ({ channel, threadTs, text, blocks }: { channel: string; threadTs: string; text: string; blocks?: unknown[] }) => {
      const r = await slack.postMessage({ channel, threadTs, text, blocks });
      return { ts: r.ts };
    },
    writeDraft: createClaudeCliWriter(),
    log,
  };
  // 대화 읽기(chat.ts). 같은 claude -p 안전 플래그에 시스템 프롬프트만 CHAT_SYSTEM.
  const readIntent = createClaudeCliWriter({ systemPrompt: CHAT_SYSTEM, timeoutMs: CHAT_TIMEOUT_MS });
  const recent = async (channel: string, threadTs: string | null, beforeTs: string): Promise<RecentMessage[]> => {
    const msgs = threadTs ? await slack.replies(channel, threadTs) : await slack.history(channel, { latest: beforeTs, limit: RECENT_FETCH });
    return msgs
      .filter((m) => Number(m.ts) < Number(beforeTs))
      .slice(-RECENT_FETCH)
      .map((m) => ({ ts: m.ts, user: m.user, botId: m.bot_id, text: m.text }));
  };
  const chatDeps = {
    ...deps,
    readIntent,
    recent,
    update: async (input: { channel: string; ts: string; text: string; blocks?: unknown[] }) => slack.updateMessage(input),
    approvers: parseApprovers(process.env.SLACK_APPROVER_USER_IDS),
    asideUserId: process.env.SLACK_ASIDE_USER_ID?.trim() || null,
  };
  log("우편펭귄 초안 워커 시작", { repo: repo.mode, pollMs: POLL_MS, once: ONCE, model: penguinModel() ?? "claude 기본값", headerInbox: HEADER_INBOX });
  try {
    const n = await requeueStale();
    if (n > 0) log("유령 잡 회수", { count: n });
  } catch (e) {
    log("회수 실패(계속 진행)", { error: e instanceof Error ? e.message : String(e) });
  }

  // 돌았다는 기록(0085): 잡마다 한 줄, 10분마다 살아 있음. --once는 남기지 않는다.
  const beat = await workerHeartbeat("penguin", { skip: ONCE });
  while (!stopping) {
    let worked = false;
    try {
      await beat.alive();
      const job = await repo.claimJob(WORKER, JOB_TYPES);
      if (job) {
        worked = true;
        const started = Date.now();
        const startedAt = new Date(started).toISOString();
        log("잡 시작", { jobId: job.id, type: job.type, attempt: job.attempts, max: job.maxAttempts, mode: (job.payload as { mode?: string }).mode });
        const outcome =
          job.type === PENGUIN_CHAT_JOB
            ? await runPenguinChatJob(job, { ...chatDeps, today: todayISO(), nowMs: Date.now() })
            : job.type === PENGUIN_HEADER_JOB
              ? await runPenguinHeaderJob(job, { repo, post: deps.post, file: HEADER_INBOX, log })
              : await runPenguinJob(job, { ...deps, today: todayISO() });
        log("잡 끝", { jobId: job.id, outcome, ms: Date.now() - started });
        await beat.jobDone({ ok: outcome !== "failed", summary: `${job.type} ${outcome}`, startedAt });
      }
    } catch (e) {
      // 큐 자체가 안 되는 상황(네트워크, 인증). 죽지 말고 쉬었다 다시 — 맥은 네트워크가 끊겼다 돌아오는 게 보통이다.
      log("루프 오류", { error: e instanceof Error ? e.message : String(e) });
      await beat.alive(e);
    }
    if (ONCE) break;
    if (!worked) await sleep(POLL_MS);
  }
  log("우편펭귄 초안 워커 종료");
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
