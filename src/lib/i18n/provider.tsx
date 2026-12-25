"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, type Locale } from "@/lib/i18n/config";
import { DICTS } from "@/lib/i18n/dictionaries";
import { makeT, type TFn } from "@/lib/i18n/resolve";
import { negotiate } from "@/lib/i18n/negotiate";

const I18nContext = createContext<Locale>(DEFAULT_LOCALE);

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * 브라우저에서 고른 언어 — 쿠키(roam_lang) > 브라우저 선호 언어 > 기본(ko). 서버의 옛 판정(`server.ts`)과 같은 순서다.
 * navigator.languages는 Accept-Language와 같은 목록이라 같은 협상 함수에 넘긴다.
 */
function readBrowserLocale(): Locale {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]*)`));
  const fromCookie = m?.[1];
  if (isLocale(fromCookie)) return fromCookie;
  const langs = navigator.languages?.length ? navigator.languages.join(",") : navigator.language;
  return negotiate(langs);
}

/**
 * 언어는 브라우저에서 정한다(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md).
 * 서버는 늘 기본 언어(ko)로 그린다 — 루트 레이아웃이 쿠키와 헤더를 읽으면 모든 화면이 요청마다 렌더되어 캐시에 못 든다.
 * 하이드레이션은 서버 값(ko)으로 맞추고, 바로 다음 렌더에서 브라우저 값으로 바꾼다(useSyncExternalStore).
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribe, readBrowserLocale, () => DEFAULT_LOCALE);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <I18nContext.Provider value={locale}>{children}</I18nContext.Provider>;
}

export function useLocale(): Locale {
  return useContext(I18nContext);
}

/** 클라 컴포넌트용 t. */
export function useT(): TFn {
  const locale = useContext(I18nContext);
  return useMemo(() => makeT(DICTS[locale]), [locale]);
}

/** 언어 변경 — 쿠키를 쓰고 화면의 글을 그 언어로 바꾼다(서버 화면은 언어를 읽지 않아 새로 고칠 필요가 없다). */
export function setLocale(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  for (const l of listeners) l();
}
