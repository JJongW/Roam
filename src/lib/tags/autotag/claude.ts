import "server-only";
// 자동 태깅을 Ted 맥에 로그인된 Claude Code(`claude -p`, 구독)로 돌린다. 맥 워커(worker/autotag.ts)만 부른다.
// 안전 플래그는 우편펭귄(lib/penguin/claude.ts)과 같다: 도구 0, MCP 0, 안전 모드, 빈 임시 폴더, 비밀값 없는 env,
// 프롬프트는 stdin으로만. 소개 글은 브랜드가 쓴 믿을 수 없는 입력이다.
// 펭귄과 다른 점 하나: 사진을 같이 보내려고 입력을 stream-json(사용자 메시지 한 줄, 이미지 블록 + 글)으로 넘긴다.
// stream-json 출력은 --verbose가 있어야 나오고, 마지막 type=result 줄에서 답과 시간, 비용(정가 환산)을 읽는다.
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeChildEnv, DENIED_TOOLS } from "@/lib/penguin/claude";

export const AUTOTAG_TIMEOUT_MS = 180_000;
const STDOUT_LIMIT = 4_000_000;

export class TaggerUnavailableError extends Error {}

export interface TaggerImage {
  mediaType: "image/webp" | "image/jpeg" | "image/png" | "image/gif";
  base64: string;
}

export interface TaggerCall {
  system: string;
  prompt: string;
  images?: TaggerImage[];
}

export interface TaggerReply {
  text: string;
  durationMs: number | null;
  /** claude가 알려 주는 정가 환산 비용. 구독이라 실제로 청구되지는 않는다. */
  costUsd: number | null;
  model: string | null;
}

export type Tagger = (call: TaggerCall) => Promise<TaggerReply>;

export function autotagModel(env: Record<string, string | undefined> = process.env): string | null {
  return env.AUTOTAG_CLAUDE_MODEL?.trim() || null;
}

export function autotagClaudeArgs(system: string, env: Record<string, string | undefined> = process.env): string[] {
  const model = autotagModel(env);
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    "",
    "--disallowedTools",
    DENIED_TOOLS.join(","),
    "--permission-mode",
    "dontAsk",
    "--strict-mcp-config",
    "--safe-mode",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt",
    system,
    ...(model ? ["--model", model] : []),
  ];
}

/** stdin으로 넘길 사용자 메시지 한 줄(사진이 먼저, 글이 뒤). */
export function userMessageLine(call: TaggerCall): string {
  const content = [
    ...(call.images ?? []).map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.base64 } })),
    { type: "text", text: call.prompt },
  ];
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

const clean = (s: string) => s.replace(/\s*[·ㆍ]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 120);

/** stream-json 출력에서 마지막 result 줄을 읽는다. */
export function parseStreamResult(stdout: string): TaggerReply {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let result: Record<string, unknown> | null = null;
  let model: string | null = null;
  for (const line of lines) {
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    if (r.type === "system" && typeof r.model === "string") model = r.model;
    if (r.type === "result") result = r;
  }
  if (!result) throw new TaggerUnavailableError("claude 결과를 읽지 못했어요");
  if (result.is_error || (typeof result.subtype === "string" && result.subtype !== "success")) {
    const why = typeof result.result === "string" && result.result.trim() ? clean(result.result) : String(result.subtype ?? "오류");
    throw new TaggerUnavailableError(`claude 오류: ${why}`);
  }
  const text = typeof result.result === "string" ? result.result.trim() : "";
  if (!text) throw new TaggerUnavailableError("빈 답이 왔어요");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  let cost = num(result.total_cost_usd);
  if (cost == null && result.modelUsage && typeof result.modelUsage === "object") {
    const usages = Object.values(result.modelUsage as Record<string, { costUSD?: unknown }>);
    const costs = usages.map((u) => num(u?.costUSD)).filter((x): x is number => x != null);
    cost = costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  }
  return { text, durationMs: num(result.duration_ms), costUsd: cost, model };
}

export type SpawnFn = (command: string, args: string[], options: { cwd: string; env: Record<string, string> }) => ChildProcessWithoutNullStreams;

export interface TaggerOptions {
  env?: Record<string, string | undefined>;
  spawn?: SpawnFn;
  timeoutMs?: number;
  makeTempDir?: () => string;
  removeDir?: (dir: string) => void;
}

const defaultSpawn: SpawnFn = (command, args, options) =>
  nodeSpawn(command, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"] });

export function createClaudeTagger(opts: TaggerOptions = {}): Tagger {
  const env = opts.env ?? process.env;
  const spawn = opts.spawn ?? defaultSpawn;
  const timeoutMs = opts.timeoutMs ?? AUTOTAG_TIMEOUT_MS;
  const makeTempDir = opts.makeTempDir ?? (() => mkdtempSync(path.join(tmpdir(), "roam-autotag-")));
  const removeDir = opts.removeDir ?? ((dir: string) => rmSync(dir, { recursive: true, force: true }));
  // 펭귄과 같은 claude를 쓴다(맥 하나에 로그인 하나).
  const bin = env.AUTOTAG_CLAUDE_BIN?.trim() || env.PENGUIN_CLAUDE_BIN?.trim() || "claude";

  return async (call) => {
    const cwd = makeTempDir();
    try {
      const stdout = await new Promise<string>((resolve, reject) => {
        let out = "";
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };
        let child: ChildProcessWithoutNullStreams;
        try {
          child = spawn(bin, autotagClaudeArgs(call.system, env), { cwd, env: claudeChildEnv(env) });
        } catch (e) {
          reject(new TaggerUnavailableError(`claude를 실행하지 못했어요(${e instanceof Error ? clean(e.message) : "알 수 없음"})`));
          return;
        }
        const timer = setTimeout(() => {
          finish(() => reject(new TaggerUnavailableError(`${Math.round(timeoutMs / 1000)}초 안에 답이 없었어요`)));
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 5_000).unref?.();
        }, timeoutMs);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          if (out.length < STDOUT_LIMIT) out += chunk;
        });
        // stderr는 읽어 버린다(소개 글이 섞일 수 있어 로그에 남기지 않는다).
        child.stderr.on("data", () => {});
        child.on("error", (e) => finish(() => reject(new TaggerUnavailableError(`claude를 실행하지 못했어요(${clean(e.message)})`))));
        child.on("close", (code) => {
          if (code === 0) finish(() => resolve(out));
          else
            finish(() => {
              try {
                parseStreamResult(out);
              } catch (e) {
                if (e instanceof TaggerUnavailableError && e.message.startsWith("claude 오류")) return reject(e);
              }
              reject(new TaggerUnavailableError(`claude가 실패했어요(종료 코드 ${code ?? "없음"})`));
            });
        });
        child.stdin.on("error", () => {});
        child.stdin.end(userMessageLine(call), "utf8");
      });
      return parseStreamResult(stdout);
    } finally {
      removeDir(cwd);
    }
  };
}
