import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import { SkipLink } from "@/components/common/skip-link";
import { DEFAULT_LOCALE } from "@/lib/i18n/config";
import "./globals.css";

const pretendard = localFont({
  src: "../../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2",
  weight: "45 920",
  variable: "--font-pretendard",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  ),
  // 홈 title은 동의 화면 앱 이름("Roam")과 글자까지 정확히 일치해야 한다 —
  // Google OAuth 브랜딩 인증은 <title>을 "홈페이지의 앱 이름"으로 읽어 동의 화면
  // 이름과 대조한다. "Roam — Exhibition Navigator"면 "이름 불일치"로 반려됐다.
  // 앱 성격은 아래 description/og로 전달한다. 부제 "— Exhibition Navigator"는
  // 폐기됐다(동선·내비 프레이밍 부활 + 이름 이중화). docs/brand/04_naming-messaging.md §1.
  title: {
    default: "Roam",
    template: "%s | Roam",
  },
  // 앱 목적을 그대로 적는다 — Google OAuth 심사가 홈페이지 설명을 확인하는 자리이고,
  // 예전 문구("no account needed")는 로그인 필수로 바뀐 뒤로 사실이 아니었다. 크롤러
  // 대상 설명은 한국어 사용자가 절대다수라 한국어로 남긴다(2026-08-13).
  description:
    "Roam은 박람회와 페어의 부스 탐색 서비스예요. 관심 가는 부스를 발견하고, 행사장에서 찾아가고, 다녀온 곳을 기록할 수 있어요.",
  applicationName: "Roam",
  openGraph: {
    siteName: "Roam",
    title: "Roam",
    description:
      "Roam은 박람회와 페어의 부스 탐색 서비스예요. 관심 가는 부스를 발견하고, 행사장에서 찾아가고, 다녀온 곳을 기록할 수 있어요.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // 웹뷰·iOS 홈 인디케이터 안전영역을 실제로 보고하게 함.
  // 없으면 env(safe-area-inset-*)=0 → pb-safe가 0.5rem 폴백으로 떨어져 하단 마진이 짧아짐.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0d10" },
  ],
};

// 언어는 브라우저가 정한다(i18n/provider.tsx). 여기서 쿠키나 헤더를 읽으면 모든 화면이 요청마다 렌더되어
// 공개 화면이 캐시에 들지 못한다(docs/decisions/2026-12-25_공개-페이지-캐시.md). lang은 provider가 고친다.
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang={DEFAULT_LOCALE}
      className={`${pretendard.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh bg-background text-foreground">
        <Providers>
          <SkipLink />
          {children}
        </Providers>
      </body>
    </html>
  );
}
