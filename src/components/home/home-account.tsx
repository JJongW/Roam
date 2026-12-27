"use client";

import { InboxBell } from "@/components/inbox/inbox-bell";
import { useT } from "@/lib/i18n/provider";
import { useAuthStore } from "@/lib/stores/auth";

/**
 * 홈은 캐시에 드는 공개 화면이라(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md) 서버가 로그인과 언어를
 * 읽지 않는다. 사람마다 다른 두 자리는 브라우저가 그린다.
 */

/** 18-01A 알림함 종 — 로그인한 분만(/api/auth/me를 AuthBootstrap이 한 번 읽는다). */
export function HomeInboxBell() {
  const signedIn = useAuthStore((s) => !!s.user);
  return signedIn ? <InboxBell /> : null;
}

/** 푸터의 앱 소개 한 줄. 언어는 브라우저가 정한다. */
export function HomeTagline() {
  const t = useT();
  return <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">{t("home.tagline")}</p>;
}
