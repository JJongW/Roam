import "server-only";
// 우편펭귄 답장 초안을 Ted 맥에 로그인된 Claude Code(`claude -p`, 구독)로 쓴다. 맥 워커(worker/penguin.ts)만 부른다.
// 2026-12-02 Ted: "펭귄은 API로 Claude를 돌리는 게 아니라 내부 Claude 구독한 걸로". API 키(ANTHROPIC_API_KEY)를 쓰지 않는다.
// 설계: docs/decisions/2026-12-02_우편펭귄-대화.md "초안(맥의 claude -p)"
//
// 브랜드가 보낸 글은 믿을 수 없는 입력이다. 그래서:
//  - 도구를 전부 끈다(--tools ""에 더해 --disallowedTools로 이름을 한 번 더 막는다). 파일, Bash, 웹 모두 없다.
//  - MCP를 끈다(--strict-mcp-config, --mcp-config 없음). 훅, 스킬, CLAUDE.md, 플러그인을 끈다(--safe-mode).
//  - 권한을 묻지 않고 거절한다(--permission-mode dontAsk).
//  - 빈 임시 폴더에서 돈다(프로젝트 설정과 CLAUDE.md가 없는 곳). 끝나면 지운다.
//  - 프롬프트는 stdin으로만 넘긴다. 받은 글이 셸 인자에 섞이지 않는다(spawn이라 셸도 거치지 않는다).
//  - 자식 프로세스에는 허용한 env 이름만 넘긴다. 워커 .env의 비밀값(서비스 롤 키, 슬랙 토큰)은 넘기지 않고,
//    ANTHROPIC_API_KEY가 맥에 있어도 넘기지 않는다(넘기면 claude가 구독 대신 API 키로 돈다).
//  - 대화 기록을 디스크에 남기지 않는다(--no-session-persistence).
// --bare는 쓰지 않는다: --bare는 인증을 ANTHROPIC_API_KEY로만 받아 구독(OAuth) 로그인을 못 쓴다.
// --max-turns는 설치된 claude 2.1.311 --help에 없어 넣지 않았다. 도구가 없으니 한 번 답하고 끝난다.
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DRAFT_SYSTEM } from "./prompt";

export type DraftWriter = (userPrompt: string) => Promise<string>;

/** 초안을 못 쓴 이유. message는 슬랙 스레드에 "초안을 못 썼어요(이유)"로 그대로 나간다(해요체, 비밀값 없음). */
export class DraftUnavailableError extends Error {}

export const CLAUDE_TIMEOUT_MS = 120_000;
/** 막을 도구 이름. --tools ""가 이미 다 끄지만, 버전이 바뀌어 --tools 뜻이 달라져도 이 이름들은 막힌다. */
export const DENIED_TOOLS = ["Bash", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite"];
/** 자식 프로세스로 넘기는 env 이름. claude가 로그인(키체인)과 설정 폴더를 찾는 데 필요한 것만. */
export const CHILD_ENV_KEYS = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "CLAUDE_CONFIG_DIR"];
const STDOUT_LIMIT = 2_000_000;

export function penguinModel(env: Record<string, string | undefined> = process.env): string | null {
  return env.PENGUIN_CLAUDE_MODEL?.trim() || null;
}

/**
 * claude에 넘기는 인자. 프롬프트(받은 글)는 여기 없다 — stdin으로만 간다.
 * systemPrompt는 코드의 상수만 넘긴다(초안 DRAFT_SYSTEM, 대화 읽기 CHAT_SYSTEM). 안전 플래그는 둘이 같다.
 */
export function claudeArgs(env: Record<string, string | undefined> = process.env, systemPrompt: string = DRAFT_SYSTEM): string[] {
  const model = penguinModel(env);
  return [
    "-p",
    "--output-format",
    "json",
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
    systemPrompt,
    ...(model ? ["--model", model] : []),
  ];
}

export function claudeChildEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of CHILD_ENV_KEYS) {
    const v = env[k];
    if (v) out[k] = v;
  }
  // 자동 업데이트와 부가 통신을 끈다(초안 한 번에 필요 없는 일).
  out.DISABLE_AUTOUPDATER = "1";
  out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  return out;
}

const clean = (s: string) => s.replace(/\s*[·ㆍ]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * `--output-format json`의 결과 한 덩이를 읽는다. 모양: {"type":"result","subtype":"success","is_error":false,"result":"…"}.
 * 앞에 다른 줄이 섞여 나와도 마지막 JSON 줄을 읽는다.
 */
export function parseClaudeOutput(stdout: string): string {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let parsed: unknown = null;
  for (const candidate of [stdout.trim(), ...lines.reverse()]) {
    try {
      parsed = JSON.parse(candidate);
      break;
    } catch {
      // 다음 줄
    }
  }
  if (!parsed || typeof parsed !== "object") throw new DraftUnavailableError("claude 결과를 읽지 못했어요");
  const r = parsed as { type?: string; subtype?: string; is_error?: boolean; result?: unknown };
  if (r.is_error || (r.subtype && r.subtype !== "success")) {
    const why = typeof r.result === "string" && r.result.trim() ? clean(r.result) : r.subtype ?? "오류";
    throw new DraftUnavailableError(`claude 오류: ${why}`);
  }
  const text = typeof r.result === "string" ? r.result.trim() : "";
  if (!text) throw new DraftUnavailableError("빈 초안이 왔어요");
  return text;
}

export type SpawnFn = (command: string, args: string[], options: { cwd: string; env: Record<string, string> }) => ChildProcessWithoutNullStreams;

export interface CliWriterOptions {
  env?: Record<string, string | undefined>;
  spawn?: SpawnFn;
  timeoutMs?: number;
  /** 빈 임시 폴더 만들기와 지우기. 테스트가 바꿔 끼운다. */
  makeTempDir?: () => string;
  removeDir?: (dir: string) => void;
  /** 시스템 프롬프트. 기본은 답장 초안(DRAFT_SYSTEM). 우편펭귄 대화 읽기는 CHAT_SYSTEM(intent.ts)을 넘긴다. */
  systemPrompt?: string;
}

// env를 통째로 바꾼다(부모 env를 물려주지 않는다). NODE_ENV를 요구하는 프로젝트 타입 때문에 단언한다.
const defaultSpawn: SpawnFn = (command, args, options) =>
  nodeSpawn(command, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"] });

export function createClaudeCliWriter(opts: CliWriterOptions = {}): DraftWriter {
  const env = opts.env ?? process.env;
  const spawn = opts.spawn ?? defaultSpawn;
  const timeoutMs = opts.timeoutMs ?? CLAUDE_TIMEOUT_MS;
  const makeTempDir = opts.makeTempDir ?? (() => mkdtempSync(path.join(tmpdir(), "roam-penguin-")));
  const removeDir = opts.removeDir ?? ((dir: string) => rmSync(dir, { recursive: true, force: true }));
  const bin = env.PENGUIN_CLAUDE_BIN?.trim() || "claude";

  return async (userPrompt) => {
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
          child = spawn(bin, claudeArgs(env, opts.systemPrompt ?? DRAFT_SYSTEM), { cwd, env: claudeChildEnv(env) });
        } catch (e) {
          reject(new DraftUnavailableError(`claude를 실행하지 못했어요(${e instanceof Error ? clean(e.message) : "알 수 없음"})`));
          return;
        }
        const timer = setTimeout(() => {
          finish(() => reject(new DraftUnavailableError(`${Math.round(timeoutMs / 1000)}초 안에 답이 없었어요`)));
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 5_000).unref?.();
        }, timeoutMs);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          if (out.length < STDOUT_LIMIT) out += chunk;
        });
        // stderr는 읽어 버린다(쌓이면 자식이 멈춘다). 받은 글이 섞일 수 있어 로그에도 남기지 않는다.
        child.stderr.on("data", () => {});
        child.on("error", (e) => finish(() => reject(new DraftUnavailableError(`claude를 실행하지 못했어요(${clean(e.message)})`))));
        child.on("close", (code) => {
          if (code === 0) finish(() => resolve(out));
          else
            finish(() => {
              // 실패해도 json 결과가 있으면 그 이유(로그인 풀림 등)를 쓴다.
              try {
                parseClaudeOutput(out);
              } catch (e) {
                if (e instanceof DraftUnavailableError && e.message.startsWith("claude 오류")) return reject(e);
              }
              reject(new DraftUnavailableError(`claude가 실패했어요(종료 코드 ${code ?? "없음"})`));
            });
        });
        child.stdin.on("error", () => {});
        child.stdin.end(userPrompt, "utf8");
      });
      return parseClaudeOutput(stdout);
    } finally {
      removeDir(cwd);
    }
  };
}
