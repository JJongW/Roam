import "server-only";
import { z } from "zod";
import { generateJSON, hasGemini } from "@/lib/ai/gemini";
import { normalizeSummaryVoice } from "@/lib/booth/summary-voice";
import { SHORT_SUMMARY_MAX_CHARS, generatedSummaryIssues } from "@/lib/booth/short-summary";

/**
 * 부스 짧은 요약을 모델로 쓴다(scripts/booth-short-summary.ts가 드라이런에서만 부른다).
 * 모델과 키는 워커 초안기와 같은 Gemini 래퍼(lib/ai/gemini.ts, thinking 끔, 재시도와 폴백)다. 근거 검색은 쓰지 않는다 —
 * 우리가 준 소개 안에서만 줄인다. 통과 여부는 모델이 아니라 generatedSummaryIssues가 정한다.
 * 첫 글이 검사에 걸리면 걸린 점을 알려 주고 한 번 더 쓴다. 둘 중 걸린 점이 적은 쪽을 낸다.
 */
export const SHORT_SUMMARY_SYSTEM = [
  "너는 박람회 부스 지도의 부스 카드에 들어갈 짧은 설명을 쓰는 도우미야.",
  "주어진 소개만 근거로, 이 브랜드가 무엇을 만들거나 파는 곳인지 한국어 해요체 한두 문장으로 써.",
  `공백을 포함해 ${SHORT_SUMMARY_MAX_CHARS}자 안. 한 문장이 가장 좋아.`,
  "지킬 것:",
  "- 소개에 없는 사실, 숫자, 영문 표기를 더하지 않는다.",
  "- 문장 끝은 해요체(~예요, ~이에요, ~해요). 합니다체, 반말, '~대요' 같은 전하는 말은 쓰지 않는다.",
  "- '전시'라는 말을 쓰지 않는다. 필요하면 박람회, 페어, 행사로 쓴다.",
  "- 가운뎃점(·), 느낌표, 이모지, 따옴표, 해시태그, 인스타 아이디, 링크를 쓰지 않는다.",
  "- 최고, 꼭, 무조건, 반드시 같은 과장과 단정, '~해 보세요' 같은 권유를 쓰지 않는다.",
  "- 방문객을 부르는 말(여러분, 당신)과 브랜드의 1인칭(저희, 제가)을 쓰지 않는다. 말하는 사람은 Roam이다.",
  "- 행사 이름, 부스 번호, 날짜, '이번 행사' 같은 한 회차에만 맞는 말을 쓰지 않는다.",
  "- 부스 이름은 카드 위에 따로 보이니 되풀이하지 않아도 된다.",
  "- 소개로 무엇을 하는 곳인지 알 수 없으면 summary를 빈 문자열로 둔다.",
  'JSON {"summary": string} 하나만 답한다.',
].join("\n");

const schema = z.object({ summary: z.string() });

export interface ShortSummaryDraft {
  text: string;
  issues: string[];
  tries: number;
}

export interface ShortSummaryInput {
  boothName: string;
  brandName?: string | null;
  categoryName?: string | null;
  material: string;
  protectedTerms: string[];
  fairNames: string[];
}

export function hasShortSummaryWriter(): boolean {
  return hasGemini;
}

function clean(s: string): string {
  // 모델이 프롬프트를 어겨도 알려진 합니다체 끝과 가운뎃점은 고친다(summary-voice.ts). 못 고치면 빈 글이 되고 검사가 막는다.
  return normalizeSummaryVoice(s.replace(/\s+/g, " ").trim().replace(/^["'“‘]|["'”’]$/g, ""));
}

export async function writeShortSummary(input: ShortSummaryInput): Promise<ShortSummaryDraft> {
  const base = [
    `부스 이름: ${input.boothName}`,
    ...(input.brandName && input.brandName !== input.boothName ? [`브랜드 이름: ${input.brandName}`] : []),
    ...(input.categoryName ? [`분류: ${input.categoryName}`] : []),
    "",
    "소개:",
    input.material,
  ].join("\n");
  const check = (text: string) =>
    generatedSummaryIssues({ text, original: input.material, protectedTerms: input.protectedTerms, fairNames: input.fairNames });

  const first = clean((await generateJSON({ system: SHORT_SUMMARY_SYSTEM, prompt: base, schema, temperature: 0.2 })).summary);
  if (!first) return { text: "", issues: [], tries: 1 };
  const firstIssues = check(first);
  if (firstIssues.length === 0) return { text: first, issues: [], tries: 1 };

  const retryPrompt = [base, "", "지난번에 쓴 글:", first, "", "고칠 점(전부 고쳐서 다시 쓴다):", ...firstIssues.map((i) => `- ${i}`)].join("\n");
  const second = clean((await generateJSON({ system: SHORT_SUMMARY_SYSTEM, prompt: retryPrompt, schema, temperature: 0.2 })).summary);
  const secondIssues = second ? check(second) : ["요약이 비어 있어요"];
  return secondIssues.length < firstIssues.length
    ? { text: second, issues: secondIssues, tries: 2 }
    : { text: first, issues: firstIssues, tries: 2 };
}
