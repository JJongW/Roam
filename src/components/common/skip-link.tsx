"use client";

import { useLocale } from "@/lib/i18n/provider";

/** 본문으로 건너뛰기. 언어는 브라우저가 정해서(i18n/provider.tsx) 루트 레이아웃이 아니라 여기서 고른다. */
export function SkipLink() {
  const locale = useLocale();
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
    >
      {locale === "en" ? "Skip to content" : "본문으로 건너뛰기"}
    </a>
  );
}
