// 소식참새 대신 기록(헤더 결정 2026-12-07 반복 2). 순수 — 파일은 worker/chamsae-proxy.ts가 읽어 넘긴다.
//
// 참새 프로세스에는 DB 비밀값을 넣지 않는다(참새 설계: .env에서 참새가 쓰는 이름만 꺼낸다). 그래서 참새는 bot_heartbeat에 직접 쓰지 않고,
// Supabase를 이미 쓰는 상시 워커(kr.roam.worker)가 참새의 상태 파일과 로그를 읽어 대신 남긴다.
// - 성공: 상태 파일(chamsae-state.json)의 lastSlot. 참새는 회차를 끝냈을 때만(보낼 게 없어 안 보낸 회차 포함) 이 파일을 고친다.
//   고친 시각(mtime)을 끝난 시각으로 쓴다.
// - 실패: 로그(~/Library/Logs/roam-chamsae.log)의 JSON 줄 가운데 msg가 "실패"인 줄. 참새가 죽기 직전에 남긴다(worker/chamsae.ts).
// 상시 워커를 고른 이유: 계속 돌아서 21시 회차 직후에 읽는다. 아침 보고(sweep)는 하루 한 번 9시 30분이라 실패가 반나절 늦게 보인다.
import type { BotHeartbeat, NewBotHeartbeat } from "@/lib/types";
import { parseStateBuilds } from "@/lib/chamsae/state";
import type { TestflightBuild } from "@/lib/chamsae/format";

export const CHAMSAE_BOT = "chamsae";
/** 참새가 실패할 때 로그에 남기는 msg. */
export const CHAMSAE_FAIL_MSG = "실패";
/** 카드에 작게 보이는 대신 기록한 쪽. */
export const CHAMSAE_RECORDED_BY = "상시 워커";
/** 이만큼 지난 것은 다시 보지 않는다(기록 표도 이 구간만 읽어 겹침을 거른다). */
export const CHAMSAE_LOOKBACK_DAYS = 3;
/** 상시 워커가 참새 파일을 읽는 간격. */
export const CHAMSAE_PROXY_EVERY_MS = 10 * 60_000;

export interface ChamsaeObservation {
  ok: boolean;
  finishedAt: string;
  summary: string | null;
  error: string | null;
}

export function chamsaeObservations(input: { stateJson: string | null; stateMtimeIso: string | null; logTail: string; sinceIso: string }): ChamsaeObservation[] {
  const out: ChamsaeObservation[] = [];
  if (input.stateJson && input.stateMtimeIso && input.stateMtimeIso >= input.sinceIso) {
    try {
      const slot = (JSON.parse(input.stateJson) as { lastSlot?: unknown }).lastSlot;
      if (typeof slot === "string") out.push({ ok: true, finishedAt: input.stateMtimeIso, summary: `${slot.slice(5)} 회차 끝냄`, error: null });
    } catch {
      // 깨진 상태 파일은 참새가 다음에 깨어 실패로 남긴다. 여기서는 건너뛴다.
    }
  }
  for (const line of input.logTail.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const o = JSON.parse(line) as { t?: unknown; msg?: unknown; error?: unknown };
      if (o.msg !== CHAMSAE_FAIL_MSG || typeof o.t !== "string" || o.t < input.sinceIso) continue;
      out.push({ ok: false, finishedAt: o.t, summary: null, error: typeof o.error === "string" ? o.error : "이유 기록 없음" });
    } catch {
      // JSON이 아닌 줄(스택 등)은 건너뛴다.
    }
  }
  return out;
}

/** 이미 남긴 것은 거른다. 성공은 같은 회차 문장, 실패는 같은 시각으로 본다. */
export function unrecorded(obs: ChamsaeObservation[], existing: BotHeartbeat[]): ChamsaeObservation[] {
  const mine = existing.filter((r) => r.bot === CHAMSAE_BOT);
  return obs.filter((o) =>
    o.ok
      ? !mine.some((r) => r.ok && r.summary === o.summary)
      : !mine.some((r) => !r.ok && Date.parse(r.finishedAt) === Date.parse(o.finishedAt)),
  );
}

export function toHeartbeat(o: ChamsaeObservation, host: string): NewBotHeartbeat {
  return { bot: CHAMSAE_BOT, kind: "run", ok: o.ok, summary: o.summary, error: o.error, host, startedAt: null, finishedAt: o.finishedAt };
}

/**
 * 참새 상태 파일의 TestFlight 빌드(0093, 2026-12-08 PRD 인터뷰 15). 상시 워커가 testflight_build에 대신 넣는다.
 * 이미 넣은 id(seen)는 뺀다. 파일이 없거나 깨졌으면 빈 배열.
 */
export function stateBuildsToRecord(stateJson: string | null, seen: ReadonlySet<string>): TestflightBuild[] {
  if (!stateJson) return [];
  try {
    return parseStateBuilds((JSON.parse(stateJson) as { builds?: unknown }).builds).filter((b) => !seen.has(b.id));
  } catch {
    return [];
  }
}
