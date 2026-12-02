import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { DRAFT_SYSTEM } from "./prompt";

/**
 * 우편펭귄 답장 초안을 Claude API로 쓴다. 문장이 필요한 자리 하나뿐이다(2026-12-02 Ted 결정 1-A).
 * 명령 읽기와 상태 바꾸기는 LLM 없이 commands.ts, handle.ts가 한다.
 *
 * env: ANTHROPIC_API_KEY(없으면 초안을 쓰지 않고 그렇게 알린다), PENGUIN_CLAUDE_MODEL(없으면 claude-sonnet-5-5).
 * 레포에 다른 Anthropic 클라이언트는 없다(LLM은 Gemini 래퍼 lib/ai/gemini.ts뿐). 그래서 SDK를 새로 들였다.
 *
 * Vercel 함수 안에서 after()로 돈다(maxDuration 60초). 타임아웃 40초, 재시도 1번으로 그 안에 끝낸다.
 * 거절(refusal)되면 서버 쪽 fallbacks("default")가 다른 모델로 다시 돌린다. 그래도 거절이면 초안 없이 알린다.
 */
export const DEFAULT_PENGUIN_MODEL = "claude-sonnet-5-5";

export type DraftWriter = (userPrompt: string) => Promise<string>;

export class DraftUnavailableError extends Error {}

export function penguinModel(env: Record<string, string | undefined> = process.env): string {
  return env.PENGUIN_CLAUDE_MODEL?.trim() || DEFAULT_PENGUIN_MODEL;
}

export function createClaudeDraftWriter(env: Record<string, string | undefined> = process.env): DraftWriter | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 40_000, maxRetries: 1 });
  const model = penguinModel(env);
  return async (userPrompt) => {
    const res = await client.beta.messages.create({
      model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: DRAFT_SYSTEM,
      messages: [{ role: "user", content: userPrompt }],
    });
    if (res.stop_reason === "refusal") throw new DraftUnavailableError("모델이 초안을 거절했어요");
    const text = res.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim();
    if (!text) throw new DraftUnavailableError("빈 초안이 왔어요");
    if (res.stop_reason === "max_tokens") throw new DraftUnavailableError("초안이 너무 길어 끝까지 못 썼어요");
    return text;
  };
}
