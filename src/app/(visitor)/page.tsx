import { RomiAvatar } from "@/components/v2/romi-avatar";
import { HomeInboxBell, HomeTagline } from "@/components/home/home-account";
import { MyPageLink } from "@/components/me/my-page-link";
import { LegalLinks } from "@/components/common/legal-links";
import { LanguageSwitch } from "@/components/i18n/language-switch";
import { HomeBody } from "@/components/home/home-body";
import { HomeHeadBand } from "@/components/home/home-head-band";
import { QueuedSnackbar } from "@/components/v2/snackbar";
import { DICTS } from "@/lib/i18n/dictionaries";
import { todayISO } from "@/lib/exhibition/current";
import { groupFairs, homeHeadline } from "@/lib/exhibition/fair-groups";
import { loadFairEntries } from "@/lib/exhibition/fair-entries";
import { homeCopy } from "@/lib/copy/home";

export const metadata = {
  // 홈 title은 동의 화면 앱 이름("Roam")과 정확히 일치해야 한다(Google OAuth 브랜딩
  // 인증). absolute로 "%s | Roam" 템플릿을 우회해 "Roam"만 노출한다.
  title: { absolute: "Roam" },
};

// 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md): 1분마다 새로 그리고, 관리자가 행사를 올리거나
// 고치면 그 자리에서 지운다(lib/exhibition/public-pages.ts). 로그인(종, 하트 브랜드)과 언어는 브라우저가 그린다.
export const revalidate = 60;

/**
 * UI 20-01 홈(Figma 3230:21580, 11-20 Ted).
 *
 * 머리는 로미와 종. 한 줄("오늘은 한 곳이 열려 있어요" / "다음 박람회는 12월 4일에 열려요")은 열 때 끈으로 3초 보인다(27-04 A).
 * 아래는 박람회 줄.
 * 박람회를 고르면 바로 지도다(지도 먼저, 브랜드 규칙 §4). 옛 홈의 가치 매치 추천("이런 성향이라 추천")은
 * 지웠다 — 로미는 동행자이고 온보딩 몇 개로 취향을 정하지 않는다(§3, §5).
 *
 * 공개 랜딩이다(proxy.ts). 로그인은 마이페이지에서 기억을 이어 갈 때 권한다.
 */
export default async function HomePage() {
  const { entries, fairs, failed } = await loadFairEntries();
  const today = todayISO();
  const groups = groupFairs(entries, today);

  // 구조화 데이터 — 앱 이름과 목적을 기계가 읽는 표준 경로로도 명시한다. Google OAuth
  // 인증이 "홈페이지의 앱 이름이 동의 화면과 일치하지 않는다"로 반려한 이력이 있어,
  // 화면 텍스트에만 의존하지 않고 여기에도 같은 값을 박아둔다.
  // 이름은 "Roam" 단독 — docs/brand/04_naming-messaging.md §1.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Roam",
    applicationCategory: "TravelApplication",
    operatingSystem: "Web",
    url: "https://roam.ai.kr",
    // 크롤러가 읽는 자리라 한국어로 둔다(루트 레이아웃 description과 같은 이유). 서버는 언어를 읽지 않는다.
    description: DICTS.ko.home.tagline,
    inLanguage: ["ko", "en"],
    offers: { "@type": "Offer", price: "0", priceCurrency: "KRW" },
  };

  return (
    <main className="flex flex-1 flex-col bg-v2-bg-layer-default pb-safe font-v2-ui">
      <script
        type="application/ld+json"
        // 값은 위에서 우리가 만든 리터럴이라 사용자 입력이 섞이지 않는다.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header className="pt-safe">
        {/* 27-04 A(12-12 Ted): 머리 문장은 늘 자리를 차지하지 않고, 열 때 화면 가운데 끈으로 3초 보였다 사라진다.
            끈의 기준(relative)은 머리 줄 전체다. 좌우 여백이 패딩이라 끈의 left-1/2가 화면 폭의 가운데가 된다
            (Figma 27-04 A-1 끈 x 73, 너비 256, 화면 402: 좌우 73). 로미 칸만 기준으로 두면 종과 마이페이지 폭만큼 왼쪽으로 쏠린다. */}
        <div className="relative flex min-h-v2-x14 items-center gap-v2-x2-5 pl-v2-x4 pr-v2-x1-5">
          <div className="flex flex-1 items-center">
            <RomiAvatar size="md" />
          </div>
          {/* 18-01A 알림함 종(로그인한 분만), 마이페이지(웹은 하단 탭 대신 머리에 둔다). */}
          <HomeInboxBell />
          <MyPageLink />
          <HomeHeadBand
            text={failed ? homeCopy.homeFailed : homeHeadline(groups)}
          />
        </div>
      </header>

      <div className="flex-1 pb-v2-x10 pt-v2-x4">
        <HomeBody groups={groups} fairs={fairs} today={today} failed={failed} />
      </div>

      {/* 앱 이름과 목적, 개인정보처리방침과 약관 링크 — Google OAuth 인증의 명시 요구사항이다.
          링크가 없으면 심사관에겐 없는 문서와 같다. 언어 전환도 여기. */}
      <footer className="flex flex-col gap-v2-x3 border-t border-v2-stroke-neutral-muted px-v2-x4 py-v2-x6">
        <HomeTagline />
        <LegalLinks />
        <LanguageSwitch />
      </footer>
      {/* 15-13 계정을 지운 뒤 홈에서 "계정을 지웠어요" 스낵바 */}
      <QueuedSnackbar />
    </main>
  );
}
