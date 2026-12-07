/**
 * 맥 워커가 bot_heartbeat(0085)에 "돌았다"를 남긴다(2026-12-07 Ted, 관리자 자동화 화면).
 * 지금까지 봇 상태는 맥의 state JSON과 로그에만 있어 관리자에서 볼 수 없었다.
 *
 * - 한 번 돌고 끝나는 잡(tokki, owl, beaver, chamsae, sweep): main을 runWithHeartbeat로 감싼다. 성공이든 실패든 한 줄.
 * - 계속 도는 워커(worker, penguin, autotag): 잡 하나를 끝낼 때마다 한 줄(jobDone), 그리고 10분마다 살아 있음(alive).
 * - --dry-run이나 손으로 돌려 보는 옵션이면 남기지 않는다(skip).
 * 기록이 실패해도 봇은 멈추지 않는다. 저장소는 .env를 읽은 뒤 열어야 해서(각 워커 맨 위 loadEnv) 여기서는 늦게 import한다.
 */
import os from "node:os";

const HOST = os.hostname();

async function repo() {
  const { getRepository } = await import("@/lib/repositories");
  return getRepository();
}

/** 기록 준비(모듈, 저장소). 못 하면 null — 봇은 기록 없이 그대로 돈다. */
async function prepare() {
  try {
    const [hb, r] = await Promise.all([import("@/lib/ops/heartbeat"), repo()]);
    return { hb, r };
  } catch (e) {
    console.error(`[heartbeat] 기록 준비 실패, 기록 없이 돌아요: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    return null;
  }
}

export async function runWithHeartbeat<T>(bot: string, main: () => Promise<T>, opts: { skip?: boolean } = {}): Promise<T> {
  if (opts.skip) return main();
  const ready = await prepare();
  if (!ready) return main();
  return ready.hb.withHeartbeat(ready.r, bot, HOST, main);
}

type JobDoneInput = { ok: boolean; summary?: string | null; error?: unknown; startedAt: string };

/** 계속 도는 워커용. alive()는 루프마다 불러도 10분에 한 번만 쓴다. jobDone은 잡 하나의 결과. */
export interface WorkerBeat {
  /** 루프 오류면 error를 준다. */
  alive: (error?: unknown) => Promise<void>;
  jobDone: (input: JobDoneInput) => Promise<void>;
}

/** 기록을 건너뛸 때 주는 기록기. 아무것도 쓰지 않는다. */
const NOOP_BEAT: WorkerBeat = { alive: async () => {}, jobDone: async () => {} };

export async function workerHeartbeat(bot: string, opts: { skip?: boolean } = {}): Promise<WorkerBeat> {
  const noop = NOOP_BEAT;
  if (opts.skip) return noop;
  const ready = await prepare();
  if (!ready) return noop;
  const { alivePinger, firstLine } = ready.hb;
  const r = ready.r;
  const ping = alivePinger(r, bot, HOST);
  return {
    /** 루프 오류면 error를 준다. */
    alive: (error?: unknown) => ping(error),
    jobDone: async (input: JobDoneInput) => {
      try {
        await r.recordBotHeartbeat({
          bot,
          kind: "run",
          ok: input.ok,
          summary: input.summary ?? null,
          error: input.ok || input.error === undefined ? null : firstLine(input.error),
          host: HOST,
          startedAt: input.startedAt,
        });
      } catch (e) {
        console.error(`[heartbeat] ${bot} 기록 실패: ${firstLine(e)}`);
      }
    },
  };
}
