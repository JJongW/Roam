import { notFound, ok, publicReadInit } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * 관람 안내만 가볍게(0102, 2026-12-10). iOS 로미가 "몇 시까지 해요?"에 답할 때 읽는다.
 * 같은 값이 박람회 상세(`GET /api/exhibitions/{slug}`)의 `exhibition.visitorInfo`에도 있다.
 *
 * 지도가 아직 없는 박람회(진행 예정)도 운영 시간은 알려 줄 수 있어서 열림 문(open-gate)은 걸지 않는다.
 * 안 올린 행사(0101)는 다른 공개 API처럼 404.
 *
 * 계약(lib/exhibition/visitor-info.ts): visitorInfo null = 확인한 게 없음, days에 없는 날 = 모름(휴관 아님),
 * 칸이 null = 그 칸을 확인 못 함. 로미는 비어 있는 것을 지어내지 않는다.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  const repo = await getRepository();
  const detail = await repo.getExhibition(slug);
  if (!detail) return notFound("행사를 찾을 수 없어요");
  const e = detail.exhibition;
  // 누가 묻든 같은 답이라 CDN이 1분 들고 있는다(관리자 분기 없음, lib/api/http.ts PUBLIC_READ_CACHE).
  return ok(
    {
      slug: e.slug,
      startDate: e.startDate,
      endDate: e.endDate,
      visitorInfo: e.visitorInfo ?? null,
    },
    publicReadInit(false),
  );
}
