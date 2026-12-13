// 로컬 화면 확인용 가짜 카드뉴스(dev-fixture.ts)의 이미지 주소. 키 없는 mock 모드의 개발 서버에서
// CARD_NEWS_FIXTURE=<정적 서버 주소>를 줄 때만 값이 있다. 운영(Supabase 키 있음, production)에선 늘 null.
import { hasSupabase } from "@/lib/env";

export function devFixtureBase(): string | null {
  if (hasSupabase || process.env.NODE_ENV === "production") return null;
  const v = process.env.CARD_NEWS_FIXTURE;
  return v && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v) ? v : null;
}
