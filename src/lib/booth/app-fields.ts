// 앱이 받는 부스 응답(목록, 상세)에 붙이는 칸 셋을 한 번에 붙인다(2026-12-25).
//
// 브랜드 id와 이름(brand-ids.ts), 브랜드 사진(booth-photos.ts), 짧은 설명 한 줄(short-lines.ts)은 모두 부스 id만 보고
// 서로의 결과를 읽지 않는다. 예전엔 셋을 차례로 기다려 DB 왕복이 줄을 섰고, 그동안 함수가 메모리를 잡고 있었다
// (Vercel은 I/O를 기다리는 시간도 메모리로 센다). 셋을 같이 부르고 각자 붙이는 칸만 모은다.
// 결과는 차례로 부를 때와 같다(app-fields.test.ts).
import { withBrandIds, type BoothBrandIds } from "@/lib/booth/brand-ids";
import { withBrandPhotos, type WithBrandPhotos } from "@/lib/brands/booth-photos";
import { withShortLines } from "@/lib/booth/short-lines";
import type { Repository } from "@/lib/repositories/types";
import type { BoothShortLine, Category } from "@/lib/types";

type BoothLike = { id: string; exhibitionId: string; categoryId: string; kind?: string; images: string[] };

export async function withAppBoothFields<T extends BoothLike>(
  repo: Repository,
  booths: T[],
  opts: { categories?: Category[] } = {},
): Promise<(T & BoothBrandIds & WithBrandPhotos & { shortLine?: BoothShortLine })[]> {
  const [withIds, withPhotos, withLines] = await Promise.all([
    withBrandIds(repo, booths),
    withBrandPhotos(repo, booths),
    withShortLines(repo, booths, opts),
  ]);
  return withIds.map((b, i) => {
    const photo = withPhotos[i];
    const line = withLines[i].shortLine;
    return {
      ...b,
      images: photo.images,
      ...(photo.brandPhotoCount !== undefined ? { brandPhotoCount: photo.brandPhotoCount } : {}),
      ...(line ? { shortLine: line } : {}),
    };
  });
}
