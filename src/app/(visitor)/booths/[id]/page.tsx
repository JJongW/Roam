import { notFound } from "next/navigation";
import { getBoothDetailCached, listExhibitionsCached } from "@/lib/repositories/cached";
import { FairNotOpen } from "@/components/exhibition/fair-not-open";
import { isExhibitionOpenCached, isExhibitionPublishedCached } from "@/lib/exhibition/open-gate";
import { getRepository } from "@/lib/repositories";
import { AnalyticsTracker } from "@/components/common/analytics-tracker";
import { BoothExhibitionContextBridge } from "@/components/companion/booth-exhibition-context-bridge";
import { BoothDetailV2 } from "@/components/booth-v2/booth-detail";
import { BoothDetailEnter } from "@/components/booth-v2/booth-detail-enter";
import { boothAbout } from "@/lib/booth/about";
import { brandIntroForBooth, pickBoothIntro } from "@/lib/brands/intro";
import { boothPhotoSource, withBrandPhotos } from "@/lib/brands/booth-photos";
import { FLOORPLANS } from "@/lib/floorplans";
import { boothHallLabel } from "@/lib/floorplan/hall-of";
import { devSkeletonDelay } from "@/lib/dev/skeleton-delay";
import { withBrandIds } from "@/lib/booth/brand-ids";
import { coExhibitorNames } from "@/lib/booth/co-exhibitors";
import { exhibitionStatus } from "@/lib/exhibition/status";
import { todayISO } from "@/lib/exhibition/current";
import { publicRead } from "@/lib/supabase/public-read";

// 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md): 부스마다 처음 열 때 그려 1분 들고 있고,
// 관리자가 부스나 행사를 고치면 그 자리에서 지운다(lib/exhibition/public-pages.ts). 이 화면은 관리자 쿠키로 달라지지 않는다.
// 하트, 다녀왔어요, 로그인은 처음부터 브라우저가 그린다(BoothDetailV2).
export const revalidate = 60;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ skeletonDelay?: string }> };

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  return publicRead(() => boothMetadata(id));
}

async function boothMetadata(id: string) {
  const detail = await getBoothDetailCached(id);
  if (!detail) return { title: "부스" };
  const [published, open] = await gates(detail.booth.exhibitionId);
  if (!published || !open) return { title: "부스" };
  return {
    title: `${detail.booth.name} | ${detail.booth.company}`,
    description: detail.booth.description,
  };
}

/**
 * 부스 상세(UI 4-02). 디자인 시스템 v2(docs/decisions/2026-11-18_웹-디자인-v2-이전-계획.md).
 * 소개 우선순위: 브랜드가 보내 준 소개 > Roam이 다시 쓴 브랜드 소개 > 부스 저작 요약 > 부스 원문(lib/brands/intro.ts).
 * 사진 순서: 브랜드가 보내 준 허락 사진 > 주최 측 사진(lib/brands/booth-photos.ts). 둘 다 2026-12-04 Ted 결정.
 */
export default async function BoothDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  // 뼈대 확인용 지연은 개발에서만 읽는다. 배포본에서 searchParams를 읽으면 화면이 요청마다 렌더된다.
  if (process.env.NODE_ENV !== "production") await devSkeletonDelay((await searchParams).skeletonDelay);
  return publicRead(() => renderBoothDetail(id));
}

/** 올렸는지와 열렸는지는 행사 id만 보고 서로 기다리지 않는다(2026-12-25). 요청 단위 캐시라 메타데이터와 본문이 한 번만 묻는다. */
function gates(exhibitionId: string) {
  return Promise.all([isExhibitionPublishedCached(exhibitionId), isExhibitionOpenCached(exhibitionId)]);
}

async function renderBoothDetail(id: string) {
  const detail = await getBoothDetailCached(id);
  if (!detail) notFound();
  const [published, open] = await gates(detail.booth.exhibitionId);
  // 서비스에 안 올린 행사(0101)의 부스는 없는 부스다.
  if (!published) notFound();
  // 그 부스의 박람회가 아직 열리지 않았으면(지도에 놓인 부스 0곳) 부스도 보여 주지 않는다.
  if (!open) return <FairNotOpen />;
  const { booth, category, events, welcomeKit } = detail;
  const repo = await getRepository();
  const [brandIntro, exhibitions, halls, appearances, [brandIds], [photoBooth]] = await Promise.all([
    brandIntroForBooth(repo, booth.id),
    listExhibitionsCached("visitor").catch(() => null),
    repo.listHalls(booth.exhibitionId).catch(() => []),
    // 같은 브랜드의 다른 행사 출전(참가사 연결). 실패해도 페이지는 뜬다.
    repo.boothAppearances(booth.id).catch(() => []),
    // 대표 브랜드 id와 이름(UI 19 브랜드 줄, #191). 실패하면 id 없이 와서 브랜드 줄만 안 그린다.
    withBrandIds(repo, [{ id: booth.id }], { brandNames: true }),
    // 사진 순서(2026-12-04 Ted): 브랜드가 보내 준 허락 사진 먼저, 주최 측 사진 뒤(lib/brands/booth-photos.ts).
    withBrandPhotos(repo, [{ id: booth.id, images: booth.images }]),
  ]);
  const exhibition = exhibitions?.data.find((e) => e.id === booth.exhibitionId);
  const exhibitionSlug = exhibition?.slug;
  // 끝난 박람회(한국 날짜 기준, 다른 화면과 같은 판정)에서만 평가를 묻는다(6-09).
  const status = exhibition ? exhibitionStatus(exhibition, todayISO()) : undefined;
  const fairEnded = status === "ended";
  // 4-02 아래 바 "길 안내": 지도 화면과 같은 조건(여는 날이고 배치도와 부스 번호가 있을 때)만 둔다.
  const canRoute =
    status === "ongoing" && !!exhibitionSlug && !!FLOORPLANS[exhibitionSlug] && !!booth.code;
  // 홀 칸은 지도 카드와 같은 짧은 이름("A홀", iOS BoothPageScreen hallName과 같음).
  const hallName = boothHallLabel(
    exhibitionSlug ? FLOORPLANS[exhibitionSlug] : undefined,
    booth.code,
    halls.find((h) => h.id === booth.hallId)?.name,
  );

  // 소개(2026-12-04 Ted): 브랜드가 보내 준 소개(쓴 그대로) > Roam이 다시 쓴 소개 > 저작 요약 > 원문(lib/brands/intro.ts pickBoothIntro).
  const { text: intro, source: introSource } = pickBoothIntro(brandIntro, boothAbout(booth));
  const images = photoBooth?.images ?? booth.images;
  const photoSource = boothPhotoSource(photoBooth?.brandPhotoCount ?? 0, images.length);

  return (
    <>
      <AnalyticsTracker type="view" boothId={booth.id} x={booth.x} y={booth.y} />
      <BoothExhibitionContextBridge exhibitionId={booth.exhibitionId} />
      <BoothDetailEnter boothId={booth.id}>
      <BoothDetailV2
        booth={{
          id: booth.id,
          name: booth.name,
          code: booth.code,
          images,
          instagramUrl: booth.instagramUrl,
          websiteUrl: booth.websiteUrl,
          goods: booth.enrichment?.goodsKeywords ?? [],
        }}
        category={category ? { name: category.name } : undefined}
        hallName={hallName}
        exhibitionSlug={exhibitionSlug}
        intro={intro}
        introSource={introSource}
        photoSource={photoSource}
        events={events}
        welcomeKit={welcomeKit}
        appearances={appearances.map((a) => ({
          boothId: a.boothId,
          exhibitionName: a.exhibitionName,
          displayName: a.displayName,
          boothCode: a.boothCode,
        }))}
        // aliases는 검색용 다른 이름이라 같은 브랜드의 영문 이름, 표기 변형이 많다. 함께 나온 브랜드는 그걸 뺀 것만(lib/booth/co-exhibitors.ts).
        aliases={coExhibitorNames(booth.aliases, {
          name: booth.name,
          company: booth.company,
          brandNames: [brandIds?.exhibitorName, ...(brandIds?.brandNames ?? [])],
        })}
        fairEnded={fairEnded}
        canRoute={canRoute}
        brand={
          brandIds?.exhibitorId
            ? { exhibitorId: brandIds.exhibitorId, name: brandIds.exhibitorName || booth.name }
            : undefined
        }
      />
      </BoothDetailEnter>
    </>
  );
}
