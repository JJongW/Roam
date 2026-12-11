// 헤더 받은편지함 파일 쓰기. 맥 펭귄 워커(worker/penguin.ts)가 penguin_header 잡을 집어 부른다.
// 설계: docs/decisions/2026-12-11_우편펭귄-헤더-받은편지함.md
//
// - 경로는 env HEADER_INBOX_PATH, 없으면 워커 레포(cwd) 기준 ../Roam-design/docs/outreach/header-inbox.md.
// - 파일이 없으면 머리말과 같이 만든다. 부모 폴더는 만들지 않는다(경로가 틀리면 엉뚱한 곳에 폴더가 생기지 않게 실패로 둔다).
// - 같은 슬랙 글(ts)은 파일 안 `출처:` 줄로 확인해 두 번 쓰지 않는다.
// - 쓰기 실패는 job의 다시 하기(attempts)에 맡기고, 마지막에도 실패하면 그 스레드에 한 줄 남긴다.
// - 파일에는 슬랙 글 본문, 채널, ts, 받은 시각만 쓴다. 토큰이나 env 값은 쓰지 않는다.
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Repository } from "@/lib/repositories/types";
import type { Job } from "@/lib/types";
import { HEADER_INBOX_PREAMBLE, headerBlock, penguinHeaderJobSchema, sourceLine, type PenguinHeaderJob } from "./header";

export const DEFAULT_HEADER_INBOX_REL = "../Roam-design/docs/outreach/header-inbox.md";
/** 다시 하기 전 쉬는 시간(시도 횟수 × 이 값). */
export const HEADER_RETRY_BASE_MS = 30_000;
/** 마지막에도 못 썼을 때 스레드에 다는 한 줄. */
export const HEADER_FAILED_LINE = "헤더 받은편지함 파일에 쓰지 못했어요. 맥 펭귄 워커 로그를 봐 주세요.";

export function headerInboxPath(env: Record<string, string | undefined> = process.env, cwd = process.cwd()): string {
  const p = env.HEADER_INBOX_PATH?.trim();
  return path.resolve(cwd, p || DEFAULT_HEADER_INBOX_REL);
}

export type AppendResult = "written" | "duplicate";

/** 블록 하나를 덧붙인다. 파일이 없으면 머리말과 같이 만든다. 같은 출처 줄이 있으면 쓰지 않는다. */
export async function appendHeaderInbox(file: string, job: PenguinHeaderJob): Promise<AppendResult> {
  let current: string | null;
  try {
    current = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    current = null;
  }
  const block = headerBlock(job);
  if (current === null) {
    // wx: 그사이 누가 만들었으면 덮지 않고 실패한다(다시 하기에서 덧붙인다).
    await writeFile(file, `${HEADER_INBOX_PREAMBLE}\n${block}`, { encoding: "utf8", flag: "wx" });
    return "written";
  }
  const src = sourceLine(job.channel, job.ts);
  if (current.split(/\r?\n/).some((l) => l.trim() === src)) return "duplicate";
  // 블록 사이는 빈 줄 하나.
  const sep = current.length === 0 ? "" : current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
  await appendFile(file, `${sep}${block}`, "utf8");
  return "written";
}

export interface HeaderJobDeps {
  repo: Pick<Repository, "finishJob">;
  post: (input: { channel: string; threadTs: string; text: string }) => Promise<{ ts: string }>;
  /** 받은편지함 파일 절대 경로. */
  file: string;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type HeaderJobOutcome = "written" | "duplicate" | "retry" | "failed";

/** 집은 penguin_header 잡 하나를 끝까지 처리하고 finishJob까지 부른다. 던지지 않는다. */
export async function runPenguinHeaderJob(job: Job, deps: HeaderJobDeps): Promise<HeaderJobOutcome> {
  const log = deps.log ?? (() => {});
  const parsed = penguinHeaderJobSchema.safeParse(job.payload);
  if (!parsed.success) {
    log("헤더 잡 모양이 틀림", { jobId: job.id });
    await deps.repo.finishJob(job.id, { ok: false, error: "payload 모양이 틀림", retryAfterMs: 0 });
    return "failed";
  }
  const p = parsed.data;
  try {
    const r = await appendHeaderInbox(deps.file, p);
    await deps.repo.finishJob(job.id, { ok: true, result: { inbox: r } });
    return r;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "unknown";
    log("헤더 받은편지함 쓰기 실패", { jobId: job.id, attempt: job.attempts, max: job.maxAttempts, code });
    const last = job.attempts >= job.maxAttempts;
    if (last) {
      await deps.post({ channel: p.channel, threadTs: p.threadTs ?? p.ts, text: HEADER_FAILED_LINE }).catch((err) =>
        log("실패 알림을 못 올림", { jobId: job.id, error: err instanceof Error ? err.message : String(err) }),
      );
    }
    await deps.repo.finishJob(job.id, { ok: false, error: `파일 쓰기 실패(${code})`, retryAfterMs: HEADER_RETRY_BASE_MS * job.attempts });
    return last ? "failed" : "retry";
  }
}
