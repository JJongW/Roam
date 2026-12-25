"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { WebVitals } from "@/components/common/web-vitals";
import { ErrorReporter } from "@/components/monitoring/error-reporter";
import { AuthBootstrap, LoginSheet } from "@/components/auth/login-sheet";
import { NavTracker } from "@/components/common/nav-tracker";
import { PressFeedback } from "@/components/common/press-feedback";
import { ConnectionBanner } from "@/components/common/connection-banner";
import { I18nProvider } from "@/lib/i18n/provider";

/**
 * locale은 브라우저가 정한다(쿠키 > 브라우저 선호 언어 > ko, `i18n/provider.tsx`). 서버는 기본 언어로 그려서
 * 공개 화면이 캐시에 든다(docs/decisions/2026-12-25_공개-페이지-캐시.md).
 * 예전엔 쿠키가 없으면 화면 전체를 덮는 언어 선택 게이트를 여기서 띄웠는데, 그게
 * 홈페이지를 가려 Google OAuth 인증이 반려됐다. 언어 변경은 푸터의 LanguageSwitch.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
    >
      <I18nProvider>
        {children}
        <Toaster />
        <WebVitals />
        <ErrorReporter />
        <AuthBootstrap />
        <LoginSheet />
        <NavTracker />
        <PressFeedback />
        <ConnectionBanner />
      </I18nProvider>
    </ThemeProvider>
  );
}
