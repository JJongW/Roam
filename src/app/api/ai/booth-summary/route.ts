import { gateFairById } from "@/lib/exhibition/open-gate";
import { z } from "zod";
import { getRepository } from "@/lib/repositories";
import {
  ok,
  fail,
  notFound,
  parseBody,
  withErrorBoundary,
} from "@/lib/api/http";
import { hasGemini, generateJSON, generateText } from "@/lib/ai/gemini";
import { hasRealBlurb } from "@/lib/booth/blurb";
import { prebuiltSummary, type BoothExtract } from "@/lib/booth/summary-cache";
import { normalizeSummaryVoice } from "@/lib/booth/summary-voice";

const bodySchema = z.object({ boothId: z.string().min(1) });

const extractSchema = z.object({
  summary: z.string(),
  newReleases: z.array(z.string()).max(6).default([]),
  goods: z.array(z.string()).max(6).default([]),
});
type Extract = BoothExtract;

/**
 * Per-booth AI extract cache (요약 + 신간 + 굿즈). A booth's facts are fixed for
 * the fair, so the same booth always yields the same extract — re-asking Gemini
 * per page view is waste. Keyed by boothId, reused until stale.
 */
const cache = new Map<string, { data: Extract; at: number }>();
const TTL_MS = 60 * 60 * 1000;

/**
 * One Gemini call pulls a booth's one-line summary + structured 신간(new books)
 * and 굿즈(goods) lists from its blurb. The detail page lazy-loads it (summary
 * above the intro, lists as sections in 소개); falls back to nothing when AI is
 * off or fails (the full intro still covers it).
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const parsed = await parseBody(req, bodySchema);
    if (!parsed.ok) return parsed.res;
    const { boothId } = parsed.data;

    const repo = await getRepository();
    const detail = await repo.getBoothDetail(boothId);
    if (!detail) return notFound("부스를 찾을 수 없어요");
    // 안 올린 행사(0101)나 지도가 없는 행사의 부스는 요약도 내주지 않는다. 캐시보다 먼저 본다 —
    // 올렸을 때 만든 요약이 내린 뒤에도 캐시에서 나가지 않게(캐시는 Gemini 호출만 아낀다).
    const gated = await gateFairById(detail.booth.exhibitionId);
    if (gated) return gated;

    const hit = cache.get(boothId);
    if (hit && Date.now() - hit.at < TTL_MS)
      return ok({ ...hit.data, cached: true });
    const { booth, category } = detail;

    // 소개가 없으면 부르지 않는다 — 이름과 분야만 주면 모델이 그럴듯한 한 줄을
    // 지어낸다. 정보가 없는 부스는 화면이 "자료를 못 찾았다"고 말한다(2026-10-02).
    //
    // 비어 있지 않아도 **시드가 합성한 소개**면 같다(`booth/blurb.ts`). 측정하니
    // 소개가 있는 1,812곳 중 1,285곳(71%)이 그랬다 — SIF 914곳과 SIBF 255곳은
    // "〈이름〉의 부스입니다. 부스 번호 〈코드〉. … 참가 〈분류〉입니다."가 전부다.
    // 그걸 모델에 주면 이름을 40자로 바꿔 쓴 한 줄에 돈을 내게 된다.
    const blurb = (booth.longDescription || booth.description || "").trim();
    if (!hasRealBlurb(blurb, { name: booth.name, code: booth.code, company: booth.company })) {
      const empty: Extract = { summary: "", newReleases: [], goods: [] };
      cache.set(boothId, { data: empty, at: Date.now() });
      return ok(empty);
    }

    // 미리 만들어 둔 요약이 있으면 그걸 쓴다(`booth/summaries.json`). 요약은
    // 보는 사람과 무관하게 소개글만으로 정해지므로, 조회할 때마다 다시 만들
    // 이유가 없다. 지금 들어 있는 전시는 전부 채워져 있어서 런타임 호출이 0이다.
    // 새 전시를 붙이면 그 부스만 아래 경로로 내려가고, 배치를 한 번 돌리면
    // 다시 0이 된다(`scripts/booth-summary-dump.ts`).
    const prebuilt = prebuiltSummary(booth.name, blurb);
    if (prebuilt) {
      cache.set(boothId, { data: prebuilt, at: Date.now() });
      return ok(prebuilt);
    }

    if (!hasGemini) return fail("INTERNAL", "AI가 설정되지 않았어요");

    try {
      const data = await generateJSON<Extract>({
        system:
          "너는 박람회와 페어의 부스 정보를 정리하는 도우미야. 부스 소개를 보고 아래 JSON으로만 답해. summary: 무엇을 보여주는 곳인지 한국어 해요체 한 문장(40자 내외, 예: '~를 빚는 양조장이에요'). 합니다체와 반말, 과장, 이모지, 따옴표, 가운뎃점(·)을 쓰지 말고 '전시'라는 말도 쓰지 마(행사명 같은 고유명사는 그대로). newReleases: 소개에 등장하는 신간이나 소개 도서, 작가명(없으면 빈 배열). goods: 굿즈나 기념품 종류(없으면 빈 배열). 추측해서 지어내지 말고, 소개에 근거가 있을 때만 넣어. 소개로 무엇을 하는 곳인지 알 수 없으면 summary는 빈 문자열.",
        prompt: [
          `부스명: ${booth.name}`,
          `출판사/브랜드: ${booth.company}`,
          `분야: ${category.name}`,
          `소개: ${blurb}`,
        ].join("\n"),
        schema: extractSchema,
        temperature: 0.2,
      });
      const clean: Extract = {
        // 모델이 프롬프트를 어겨도 합니다체나 가운뎃점이 화면에 나가지 않게 한다.
        summary: normalizeSummaryVoice(
          data.summary
            .trim()
            .replace(/^["'"']|["'"']$/g, "")
            .slice(0, 120),
        ),
        newReleases: (data.newReleases ?? []).filter(Boolean).slice(0, 6),
        goods: (data.goods ?? []).filter(Boolean).slice(0, 6),
      };
      cache.set(boothId, { data: clean, at: Date.now() });
      return ok(clean);
    } catch {
      // Structured extract failed (model/JSON variance) — fall back to a plain
      // one-line summary so the booth still gets its 한 줄 요약 (no 500, no blank).
      try {
        const summary = normalizeSummaryVoice((
          await generateText({
            system:
              "너는 박람회 부스를 한 문장으로 요약하는 도우미야. 이 부스가 무엇을 보여주는 곳인지 한국어 해요체 한 문장(40자 내외)으로만 답해. 합니다체와 반말, 과장, 이모지, 따옴표, 가운뎃점(·), '전시'라는 말 없이 담백하게.",
            prompt: [
              `부스명: ${booth.name}`,
              `출판사/브랜드: ${booth.company}`,
              `분야: ${category.name}`,
              `소개: ${booth.longDescription || booth.description}`,
            ].join("\n"),
            temperature: 0.2,
          })
        )
          .trim()
          .replace(/^["'"']|["'"']$/g, "")
          .slice(0, 120));
        const data: Extract = { summary, newReleases: [], goods: [] };
        if (summary) cache.set(boothId, { data, at: Date.now() });
        return ok(data);
      } catch {
        return ok({ summary: "", newReleases: [], goods: [] });
      }
    }
  });
}
