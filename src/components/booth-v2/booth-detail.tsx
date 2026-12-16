"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AtSign,
  ChevronRight,
  Footprints,
  Globe,
  MapPin,
  ShoppingBag,
} from "lucide-react";
import { clsx } from "clsx";
import { BackButton } from "@/components/v2/back-button";
import { hasNavigatedInApp, previousPathname } from "@/components/common/nav-tracker";
import { cameFromMap, openMapWithoutStacking } from "@/lib/nav/open-map";
import { HeartButton } from "@/components/v2/heart-button";
import { PlacedSnackbar } from "@/components/v2/snackbar";
import { useBoothSignals } from "@/components/booth-v2/booth-actions";
import { useBoothBrandLinks } from "@/lib/stores/booth-brands";
import { LeftSection } from "@/components/booth-v2/left-section";
import { VerdictBand } from "@/components/booth-v2/verdict-band";
import { BrandRow } from "@/components/booth-v2/brand-row";
import { PhotoViewer } from "@/components/booth-v2/photo-viewer";
import {
  AliasesSection,
  AppearancesSection,
  EventsSection,
  WelcomeKitSection,
  type Appearance,
} from "@/components/booth-v2/booth-extras";
import { label, system } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import type { Booth, BoothEvent, Category, WelcomeKit } from "@/lib/types";
import type { BoothIntroSource } from "@/lib/brands/intro";
import type { BoothPhotoSource } from "@/lib/brands/booth-photos";

export interface BoothDetailV2Props {
  booth: Pick<
    Booth,
    "id" | "name" | "code" | "images" | "instagramUrl" | "websiteUrl"
  > & {
    goods: string[];
  };
  category?: Pick<Category, "name">;
  hallName?: string;
  exhibitionSlug?: string;
  /** 소개 글. 브랜드가 보내 준 소개 > Roam이 다시 쓴 브랜드 소개 > 부스 저작 요약 > 부스 원문 순서로 서버가 고른다(lib/brands/intro.ts pickBoothIntro). */
  intro?: string;
  introSource?: BoothIntroSource;
  /** 사진 출처(분석용). 브랜드 허락 사진이 앞, 주최 측 사진이 뒤로 이미 합쳐져 booth.images로 온다(lib/brands/booth-photos.ts). */
  photoSource?: BoothPhotoSource;
  events?: BoothEvent[];
  welcomeKit?: WelcomeKit;
  appearances?: Appearance[];
  aliases?: string[];
  /** 박람회가 끝났으면 위에 "어떠셨어요?" 띠(6-09). 여는 날엔 평가를 묻지 않는다. */
  fairEnded?: boolean;
  /** UI 24 Q1 A 브랜드 칸(소개와 알림 문구). 부스에 대표 브랜드가 이어져 있을 때만. 이름은 브랜드 이름, 없으면 부스 이름. */
  brand?: { exhibitorId: string; name: string };
  /** 여는 날이고 배치도가 있으면 아래 바에 "길 안내"(4-02). 누르면 지도로 돌아가 그 부스로 길 안내(UI 9)를 시작한다. */
  canRoute?: boolean;
}

/**
 * UI 4-02 부스 상세(Figma 3015:1288). 위에서 아래로: 뒤로 → 사진 줄 → 이름과 위치 → 분류 배지
 * → 브랜드 칸(UI 24 Q1 A, 이름 밑에 소개와 작은 알림 문구) → 정보 줄(위치, 파는 것, 인스타그램, 브랜드 사이트) → 아래 고정 바(하트, 다녀왔어요).
 *
 * - 하트는 아래 바 왼쪽 하나(UI 23 Q1 C, 11-24). 부스 하트가 브랜드 하트도 남긴다(서버).
 * - 위 내비(UI 23 Q2 A): 내려 읽어 큰 이름이 내비 밑으로 사라지면 가운데에 부스 이름(booth.name, 한 줄 말줄임)과 아래 선이 나타난다.
 *
 * - 정보가 비면 EM-1A: 이름이 1순위, 소개 상자 대신 "지금은 부스 이름과 위치만 나와 있어요."(11-15).
 * - 화살표는 갈 곳이 있는 줄에만(11-15).
 * - 브랜드가 직접 쓴 소개 원문은 고치지 않는다(브랜드 규칙 §1 예외, 11-09).
 * - 사진을 누르면 4-03 사진 크게 보기(옆으로 넘김, 알약 "2 / 5").
 * - 4-07 "지도에서 보기"는 상세를 쌓지 않고 지도로 바꿔 연다(뒤로 가기가 길어지지 않는다, 11-13).
 * - 아래 바 "길 안내"(4-02, 4-04, 4-05, 11-20 Ted): 상세를 닫고 지도로 바꿔 열어 그 부스로 길 안내(UI 9)를 시작한다
 *   (`/map?booth=<id>&route=1`). 지도 카드와 같은 조건(여는 날, 배치도)일 때만 보인다.
 * - W2: 남기신 것(6-05, 6-07, 6-08), 끝난 박람회의 어떠셨어요 띠(6-09), v1에서 옮긴 이벤트, 웰컴 키트,
 *   다른 행사에서도, 함께 입점한 곳. AI 요약과 후기는 옮기지 않았다(docs/decisions/2026-11-18_웹-디자인-v2-이전-계획.md W2).
 */
export function BoothDetailV2({
  booth,
  category,
  hallName,
  exhibitionSlug,
  intro,
  introSource,
  photoSource,
  events = [],
  welcomeKit,
  appearances = [],
  aliases,
  fairEnded,
  brand,
  canRoute,
}: BoothDetailV2Props) {
  // 지난 박람회에서 하트 남긴 브랜드면 이 부스도 같은 하트로 칠한다(2026-12-16, lib/stores/booth-brands.ts).
  useBoothBrandLinks(
    [booth.id],
    brand ? { [booth.id]: { e: brand.exhibitorId, n: brand.name } } : {},
  );
  const s = useBoothSignals({
    boothId: booth.id,
    name: booth.name,
    surface: "detail",
    screen: SCREEN.boothDetail,
    exhibitionSlug,
  });
  useEffect(() => {
    track("screen_view", {
      screen: SCREEN.boothDetail,
      exhibitionSlug,
      boothId: booth.id,
      props: {
        photo_count: booth.images.length,
        intro_source: introSource ?? "none",
        photo_source: photoSource ?? (booth.images.length ? "organizer" : "none"),
      },
    });
  }, [booth.id, booth.images.length, exhibitionSlug, introSource, photoSource]);

  const router = useRouter();
  const [viewer, setViewer] = useState<number | null>(null);
  // UI 23 Q2 A: 큰 이름이 내비 아래로 사라졌는지. 내비 높이만큼 위를 깎아 관찰한다.
  const navRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const title = titleRef.current;
    if (!title || typeof IntersectionObserver === "undefined") return;
    const navH = navRef.current?.getBoundingClientRect().height ?? 0;
    const io = new IntersectionObserver(
      ([e]) => setCompact(!e.isIntersecting && e.boundingClientRect.top < navH),
      { rootMargin: `-${Math.round(navH)}px 0px 0px 0px` },
    );
    io.observe(title);
    return () => io.disconnect();
  }, []);
  const where = label.hallNumber(hallName, booth.code);
  const mapHref = exhibitionSlug
    ? `/exhibitions/${exhibitionSlug}/map?booth=${booth.id}`
    : undefined;
  // 4-07: 지도로 갈 때 화면을 쌓지 않는다. 바로 앞이 그 지도면 뒤로 간 뒤 그 자리를 바꾼다(lib/nav/open-map.ts).
  const goMap = (href: string) =>
    openMapWithoutStacking(router, href, {
      fromMap:
        !!exhibitionSlug &&
        hasNavigatedInApp() &&
        cameFromMap(previousPathname(), exhibitionSlug),
    });
  const sparse =
    !intro &&
    booth.goods.length === 0 &&
    !booth.instagramUrl &&
    !booth.websiteUrl;

  return (
    <div className="min-h-dvh bg-v2-bg-layer-default font-v2-ui text-v2-fg-neutral">
      <div className="mx-auto flex min-h-dvh w-full flex-col pb-v2-x28">
        <div
          ref={navRef}
          className={clsx(
            "sticky top-0 z-10 border-b bg-v2-bg-layer-default pt-safe",
            compact ? "border-v2-stroke-neutral-weak" : "border-v2-bg-transparent",
          )}
        >
          <div className="relative flex items-center px-v2-x1-5">
            <BackButton fallbackHref={mapHref ?? "/"} />
            <p
              aria-hidden={!compact}
              className={clsx(
                "pointer-events-none absolute inset-x-v2-x16 truncate text-center text-v2-t5-5 font-v2-bold text-v2-fg-neutral transition-opacity duration-[var(--roam-v2-duration-d3)]",
                compact ? "opacity-100" : "opacity-0",
              )}
            >
              {booth.name}
            </p>
          </div>
        </div>

        {fairEnded && (
          <VerdictBand
            boothId={booth.id}
            name={booth.name}
            screen={SCREEN.boothDetail}
            exhibitionSlug={exhibitionSlug}
          />
        )}

        {booth.images.length > 0 && (
          <ul
            aria-label={label.photo}
            className="flex gap-v2-x2 overflow-x-auto px-v2-x4 pt-v2-x2"
          >
            {booth.images.map((src, i) => (
              <li key={src + i} className="w-2/5 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewer(i)}
                  className="block w-full rounded-v2-r3 active:opacity-80"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- 브랜드 사진은 외부 주소가 제각각이라 next/image 도메인 목록에 다 넣을 수 없다 */}
                  <img
                    src={src}
                    alt={`${booth.name} ${label.photo} ${i + 1}`}
                    loading={i < 2 ? "eager" : "lazy"}
                    className="aspect-3/4 w-full rounded-v2-r3 bg-v2-bg-neutral-weak object-cover"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-v2-x3 px-v2-x4 pt-v2-x5">
          <div className="flex flex-col gap-v2-x1">
            <h1 ref={titleRef} className="text-v2-t7 font-v2-bold tracking-v2-card-title">
              {booth.name}
            </h1>
            {where && (
              <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                {where}
              </p>
            )}
          </div>
          {category && (
            <div className="flex flex-wrap gap-v2-x1-5">
              <span className="flex min-h-v2-x6 items-center rounded-v2-r1-5 bg-v2-bg-neutral-weak px-v2-x2 py-v2-x1 text-v2-t2 font-v2-medium text-v2-fg-neutral-muted">
                {category.name}
              </span>
            </div>
          )}
        </div>

        {brand || intro ? (
          // UI 24 Q1 A: 소개 상자와 브랜드 칸을 한 칸으로(소개가 없으면 칸 안에 빈 상태 한 줄).
          // 이어진 브랜드가 없는 부스는 같은 칸에 부스 이름과 소개만 두고 알림 문구를 뺀다(iOS brandBox와 같음).
          <div className="px-v2-x4 pt-v2-x4">
            <BrandRow name={brand?.name ?? booth.name} intro={intro} linked={!!brand} />
          </div>
        ) : (
          // 브랜드도 소개도 없으면 칸째 뺀다. 이름과 자리만 있는 부스는 그 사실 한 줄.
          sparse && (
            <div className="px-v2-x4 pt-v2-x6">
              <p className="text-v2-t4 text-v2-fg-neutral-muted">
                {system.nameAndLocationOnly}
              </p>
            </div>
          )
        )}

        {/* 27-11 A(12-12 Ted): 이벤트는 브랜드 소개 바로 아래. 0건이면 칸이 없다. */}
        <EventsSection events={events} />

        <ul className="flex flex-col pb-v2-x2 pt-v2-x4">
          {/* 27-10(12-12 Ted): 홀과 부스 번호는 이름 아래 한 번만. 위치 줄은 번호를 빼고 "지도에서 보기"만 남긴다.
              Figma 위치 줄의 "출입구에서 걸어서 2분쯤"은 웹에 걸음 시간 계산이 없어 비운다.
              웹 아래 바에는 "지도에서 보기"가 없어(하트, 다녀왔어요, 길 안내) 위치 줄의 것이 지도로 가는 하나뿐이다. */}
          {where && mapHref && (
            <InfoRow
              icon={MapPin}
              title={label.location}
              action={label.showOnMap}
              href={mapHref}
              onClick={(e) => {
                track("booth_show_on_map", {
                  screen: SCREEN.boothDetail,
                  exhibitionSlug,
                  boothId: booth.id,
                });
                // 4-07: 상세를 닫고 그 자리에 지도를 연다(화면을 쌓지 않는다). 새 탭으로 여는 누름은 그대로 둔다.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                goMap(mapHref!);
              }}
            />
          )}
          {booth.goods.length > 0 && (
            <InfoRow
              icon={ShoppingBag}
              title={label.goods}
              sub={booth.goods.join(", ")}
            />
          )}
          {booth.instagramUrl && (
            <InfoRow
              icon={AtSign}
              title={label.instagram}
              sub={instagramHandle(booth.instagramUrl)}
              action={label.open}
              href={booth.instagramUrl}
              external
            />
          )}
          {booth.websiteUrl && (
            <InfoRow
              icon={Globe}
              title={label.website}
              sub={hostOf(booth.websiteUrl)}
              action={label.open}
              href={booth.websiteUrl}
              external
            />
          )}
        </ul>

        <LeftSection
          boothId={booth.id}
          name={booth.name}
          screen={SCREEN.boothDetail}
          exhibitionSlug={exhibitionSlug}
          show={s.show}
        />
        <WelcomeKitSection kit={welcomeKit} />
        <AppearancesSection items={appearances} />
        <AliasesSection names={aliases} />
      </div>

      {viewer !== null && (
        <PhotoViewer
          images={booth.images}
          start={viewer}
          name={booth.name}
          boothId={booth.id}
          exhibitionSlug={exhibitionSlug}
          onClose={() => setViewer(null)}
        />
      )}

      {/* 아래 고정 바 */}
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[var(--roam-v2-size-content-max-width)]">
        <div className="mx-auto w-full px-v2-x4 pb-v2-x2">
          <PlacedSnackbar state={s.snack} onClose={s.closeSnack} />
        </div>
        <div className="border-t border-v2-stroke-neutral-muted bg-v2-bg-layer-floating pb-safe">
          <div className="mx-auto flex w-full items-center gap-v2-x2 px-v2-x4 pt-v2-x3">
            <HeartButton on={s.hearted} onToggle={s.toggleHeart} />
            <button
              type="button"
              aria-pressed={s.visited}
              onClick={s.toggleVisited}
              className={clsx(
                "flex min-h-v2-x12 items-center justify-center gap-v2-x1-5 rounded-[var(--roam-v2-trial-radius-control-1)] border text-v2-t4 font-v2-bold",
                // 길 안내가 있으면 다녀왔어요는 글자만큼, 길 안내가 남은 폭을 쓴다(Figma 4-02).
                canRoute && mapHref ? "shrink-0 px-v2-x4" : "flex-1",
                s.visited
                  ? "border-v2-bg-brand-solid bg-v2-bg-brand-solid text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
                  : "border-v2-stroke-neutral-muted bg-v2-bg-layer-floating text-v2-fg-neutral active:bg-v2-bg-layer-floating-pressed",
              )}
            >
              {/* 켜면 채운 발자국(UI 26-I1). 체크 아이콘은 쓰지 않는다(11-27 Ted). */}
              {s.visited && (
                <Footprints
                  aria-hidden
                  data-icon="footprints"
                  fill="currentColor"
                  className="size-[var(--roam-v2-icon-size-sm)]"
                />
              )}
              {label.visited}
            </button>
            {canRoute && mapHref && (
              <button
                type="button"
                onClick={() => goMap(`${mapHref}&route=1`)}
                className="flex min-h-v2-x12 flex-1 items-center justify-center rounded-[var(--roam-v2-trial-radius-control-1)] bg-v2-bg-brand-solid text-v2-t4 font-v2-bold text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
              >
                {label.route}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 정보 줄(위치, 파는 것, 인스타그램, 브랜드 사이트). 불러오는 중 틀(booth-detail-skeleton)도 위치 줄을 이걸로 그린다. */
export function InfoRow({
  icon: Icon,
  title,
  sub,
  action,
  href,
  external,
  onClick,
}: {
  icon: typeof MapPin;
  title: string;
  sub?: string;
  action?: string;
  href?: string;
  external?: boolean;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const body = (
    <>
      <Icon
        aria-hidden
        className="size-[var(--roam-v2-icon-size-md)] shrink-0 text-v2-fg-neutral"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
        <span className="text-v2-t5 font-v2-medium text-v2-fg-neutral">
          {title}
        </span>
        {sub && (
          <span className="break-words text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
            {sub}
          </span>
        )}
      </span>
      {href && (
        <span className="flex shrink-0 items-center text-v2-t4 font-v2-medium text-v2-fg-neutral-muted">
          {action}
          <ChevronRight
            aria-hidden
            className="size-[var(--roam-v2-icon-size-md)]"
          />
        </span>
      )}
    </>
  );
  const row = "flex w-full items-center gap-v2-x3 px-v2-x4 py-v2-x3 text-left";
  if (!href) return <li className={row}>{body}</li>;
  return (
    <li>
      {external ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={clsx(row, "active:bg-v2-bg-layer-default-pressed")}
        >
          {body}
        </a>
      ) : (
        <Link
          href={href}
          onClick={onClick}
          className={clsx(row, "active:bg-v2-bg-layer-default-pressed")}
        >
          {body}
        </Link>
      )}
    </li>
  );
}

function instagramHandle(url: string): string {
  const m = url.match(/instagram\.com\/([^/?#]+)/i);
  return m ? `@${m[1]}` : url;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
