/**
 * 상시 워커(worker/index.ts)가 소식참새 대신 bot_heartbeat에 남긴다(헤더 결정 2026-12-07 반복 2).
 * 참새는 DB 비밀값을 받지 않으니, 참새의 상태 파일(성공)과 로그의 "실패" 줄을 여기서 읽는다. 계산은 src/lib/ops/chamsae-proxy.ts.
 * 10분에 한 번만 읽고, 무엇이 실패해도 워커는 멈추지 않는다.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

const STATE_FILE = () => process.env.CHAMSAE_STATE_FILE || join(homedir(), "Library", "Application Support", "Roam", "chamsae-state.json");
const LOG_FILE = () => process.env.CHAMSAE_LOG_FILE || join(homedir(), "Library", "Logs", "roam-chamsae.log");
/** 로그는 끝에서 이만큼만 읽는다. */
const TAIL_BYTES = 64 * 1024;

function tail(path: string): string {
  if (!existsSync(path)) return "";
  const size = statSync(path).size;
  const len = Math.min(size, TAIL_BYTES);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function chamsaeProxy(now: () => number = Date.now) {
  let last = -Infinity;
  /** 이미 DB에 넣은 TestFlight 빌드 id. 워커가 다시 뜨면 비지만 저장소가 같은 id를 건너뛴다. */
  const recordedBuilds = new Set<string>();
  return async function tick(): Promise<void> {
    const n = now();
    if (n - last < 10 * 60_000) return;
    last = n;
    await recordBuilds(recordedBuilds);
    try {
      const { chamsaeObservations, unrecorded, toHeartbeat, CHAMSAE_LOOKBACK_DAYS } = await import("@/lib/ops/chamsae-proxy");
      const { getRepository } = await import("@/lib/repositories");
      const sinceIso = new Date(n - CHAMSAE_LOOKBACK_DAYS * 24 * 60 * 60_000).toISOString();
      const statePath = STATE_FILE();
      const hasState = existsSync(statePath);
      const obs = chamsaeObservations({
        stateJson: hasState ? readFileSync(statePath, "utf8") : null,
        stateMtimeIso: hasState ? statSync(statePath).mtime.toISOString() : null,
        logTail: tail(LOG_FILE()),
        sinceIso,
      });
      if (obs.length === 0) return;
      const repo = await getRepository();
      const fresh = unrecorded(obs, await repo.listBotHeartbeats({ since: sinceIso, bot: "chamsae" }));
      for (const o of fresh) await repo.recordBotHeartbeat(toHeartbeat(o, hostname()));
    } catch (e) {
      console.error(`[chamsae-proxy] 참새 대신 기록 실패: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  };
}

/** 참새가 상태 파일에 남긴 TestFlight 빌드를 testflight_build(0093)에 넣는다. 실패해도 워커는 멈추지 않는다. */
async function recordBuilds(seen: Set<string>): Promise<void> {
  try {
    const statePath = STATE_FILE();
    if (!existsSync(statePath)) return;
    const { stateBuildsToRecord } = await import("@/lib/ops/chamsae-proxy");
    const fresh = stateBuildsToRecord(readFileSync(statePath, "utf8"), seen);
    if (fresh.length === 0) return;
    const { getRepository } = await import("@/lib/repositories");
    const repo = await getRepository();
    await repo.recordTestflightBuilds(fresh.map((b) => ({ id: b.id, build: b.build, version: b.version, uploadedAt: b.uploadedAt, host: hostname() })));
    for (const b of fresh) seen.add(b.id);
  } catch (e) {
    console.error(`[chamsae-proxy] TestFlight 빌드 기록 실패: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}
