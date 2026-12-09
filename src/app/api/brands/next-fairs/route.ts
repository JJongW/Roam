import { NextResponse } from "next/server";
import { ok, parseQuery, withErrorBoundary } from "@/lib/api/http";
import { clientIp } from "@/lib/api/rate-limit";
import { nextFairView } from "@/lib/brands/next-fair";
import { nextFairLimiter } from "@/lib/brands/next-fair-limiter";
import { getRepository } from "@/lib/repositories";
import { nextFairsQuerySchema } from "@/lib/schemas";

/**
 * 좋았던 브랜드의 다음 참가(iOS UI 12-05 "다음 박람회에도 나와요", Ted 12-08). 로그인 없이 연다.
 * `GET /api/brands/next-fairs?ids=<브랜드 id 쉼표 1~30개>&exclude=<지금 보는 박람회 slug>`
 * → 200 `{ data: { today, brands: [{ brandId, name, fair: { slug, name, startDate, endDate }, booth: { id, code } | null, thumbnailUrl }] } }`
 * - 다음 참가가 없거나 그 박람회가 아직 진행 예정(지도 없음)이면 그 브랜드는 빠진다.
 * - 400 `VALIDATION`(ids 없음, 31개 이상, 이상한 글자) / 429 `RATE_LIMITED`(IP마다 1분 60번)
 * - 같은 질문은 CDN이 1분 들고 있는다(행사를 내리면 2분 안에 빠지게, 0101). 사용자마다 다른 건 질문(ids)뿐이고 쿠키를 읽지 않는다.
 * 계산은 `lib/brands/next-fair.ts`.
 */
export async function GET(req: Request) {
  return withErrorBoundary(req, async () => {
    const ip = clientIp(req.headers);
    if (ip && !nextFairLimiter.take([`ip:${ip}`]))
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "잠시 뒤에 다시 시도해 주세요" } },
        { status: 429, headers: { "Retry-After": "60" } },
      );

    const q = parseQuery(req, nextFairsQuerySchema);
    if (!q.ok) return q.res;

    const repo = await getRepository();
    const view = await nextFairView(repo, q.data.ids, { excludeFair: q.data.exclude });
    return ok(view, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60" },
    });
  });
}
