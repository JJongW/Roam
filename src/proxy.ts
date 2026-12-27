import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, USER_COOKIE } from "@/lib/constants";
import { isAdminCookieValue, verifySignedUserId } from "@/lib/auth/user-cookie";

/**
 * Global auth gate. Personalized/interactive visitor pages require a signed-in
 * identity (`roam_user`) — unauthenticated visitors are bounced to /login with a
 * `next` param so they return to where they were headed after logging in.
 *
 * The home page (`/`) is intentionally public: it's the landing that shows the
 * open exhibitions (some info) plus why signing in helps. A hard wall on the
 * very first screen felt like an arbitrary account gate; login is framed as
 * memory/continuity, so browsing the shelf without it should be possible.
 *
 * 전시 상세·지도·부스 상세도 같은 이유로 공개다 — 정보 열람은 계정 벽 없이 되고,
 * 로미(반응 즉답·개인화 피드·컴패니언 바)만 로그인 계정에서 동작한다(컴포넌트
 * 레벨에서 막음, 여기선 라우트만 연다). 더 깊은 경로(메모장·커뮤니티 등)는 이
 * 패턴에 안 걸려 그대로 로그인 필수다.
 *
 * Exempt prefixes:
 *  - /login  : the gate itself
 *  - /auth   : OAuth callback (issues the cookie)
 *  - /admin  : organizer console has its own code gate (roam_admin), a separate
 *              persona from visitor accounts — don't double-gate it here
 *  - /reports: short link for bot reports in Slack (2026-12-22). It only redirects to
 *              /admin/reports, which the admin gate (ADMIN_EMAILS) protects
 *
 * API routes and static assets are excluded via the matcher below (APIs still
 * validate their own session/cookie server-side; the login endpoints must stay
 * reachable so the gate is passable).
 */
const EXEMPT_PREFIXES = ["/login", "/auth", "/admin", "/reports"];
/**
 * Public pages reachable without an identity (exact match).
 *
 * `/privacy`, `/terms` and `/support` must stay public: Google's OAuth verification reviewers
 * (and App Review, for the App Store support URL `/support`)
 * open those URLs directly, without an account. If the gate bounces them to
 * /login, verification is rejected on the spot.
 *
 * `/survey`는 공개 설문이다 — 링크를 받은 사람이 계정을 만들 이유가 없다.
 * `/visited`는 "다녀왔어요" 목록(UI 6-10)이다. 기록은 이 기기에 먼저 남고 로그인 전에는 기기 것만
 * 보여 준다(화면 설계서 6-10 상태, "로그인 없이 모두 할 수 있어요").
 * `/me`, `/me/hearts`, `/me/settings`는 마이페이지(UI 14-01, 14-02)와 설정이다. 로그인 전에도 이 브라우저의
 * 하트를 보여 준다. `/me/brands`(UI 14-10)도 로그인 전에는 이 브라우저의 하트로 보여 준다(2026-12-13 Ted).
 * 프로필, 닉네임, 계정 삭제는 여기 없어 로그인으로 보낸다.
 * `/fairs`는 박람회 전체(UI 20-02)다. 홈과 같은 공개 목록이라 계정 벽이 없다.
 */
export const PUBLIC_PATHS = [
  "/",
  "/fairs",
  "/privacy",
  "/terms",
  "/support",
  "/survey",
  "/visited",
  "/me",
  "/me/hearts",
  "/me/settings",
  "/me/brands",
];
/** 정확한 패턴 매치 — 하위 경로(메모장·커뮤니티 등)는 자동으로 안 걸린다. */
export const PUBLIC_PATH_PATTERNS = [
  /^\/exhibitions\/[^/]+$/,
  /^\/exhibitions\/[^/]+\/map$/,
  // 부스 목록(UI 8 둘러보기). 지도처럼 로그인 없이 둘러본다(브랜드 규칙 §4 로그인).
  /^\/exhibitions\/[^/]+\/booths$/,
  /^\/booths\/[^/]+$/,
  /^\/me\/hearts\/[^/]+$/,
];

/**
 * 공개 화면 캐시(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md).
 *
 * 지도와 부스 목록은 방문객 화면이 캐시에 든다. 관리자(roam_admin)는 같은 주소에서 안 올린 행사와 지도 없는 행사를 보고
 * 부스를 늘 새로 읽어야 해서, 요청마다 그리는 미리보기(`…/preview`)로 돌린다(주소창은 그대로). 관리자 화면이 캐시에 들어
 * 방문객에게 새지 않게 하려는 것이다.
 */
export const ADMIN_PREVIEW_PATTERN = /^\/exhibitions\/[^/]+\/(?:map|booths)$/;

/**
 * 옛 행사 주소(`/exhibitions/[slug]`)는 지도로 넘겨 준다(page.tsx와 같은 규칙: `?booth=` 하나만 들고 간다).
 * 여기서 넘기면 화면 함수가 돌지 않는다. 프리페치는 proxy를 지나지 않아 page.tsx가 그대로 넘긴다.
 */
function fairEntryRedirect(req: NextRequest): NextResponse | null {
  const m = /^\/exhibitions\/([^/]+)$/.exec(req.nextUrl.pathname);
  if (!m) return null;
  const booths = req.nextUrl.searchParams.getAll("booth");
  const url = req.nextUrl.clone();
  url.pathname = `/exhibitions/${m[1]}/map`;
  url.search = "";
  if (booths.length === 1 && booths[0]) url.searchParams.set("booth", booths[0]);
  return NextResponse.redirect(url, 307);
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  const entry = fairEntryRedirect(req);
  if (entry) return entry;

  if (ADMIN_PREVIEW_PATTERN.test(pathname) && isAdminCookieValue(req.cookies.get(ADMIN_COOKIE)?.value)) {
    const url = req.nextUrl.clone();
    url.pathname = `${pathname}/preview`;
    return NextResponse.rewrite(url);
  }

  if (
    PUBLIC_PATHS.includes(pathname) ||
    PUBLIC_PATH_PATTERNS.some((re) => re.test(pathname)) ||
    EXEMPT_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return NextResponse.next();
  }

  // 존재가 아니라 서명을 본다 — 값이 들어 있기만 하면 통과시키면 `roam_user=아무거나`
  // 로 게이트를 넘을 수 있고, 그 뒤 메모장·커뮤니티 페이지는 신원을 따로 확인하지
  // 않는다. 검증 함수는 라우트 핸들러(`getUserId`)와 같은 것을 쓴다.
  const raw = req.cookies.get(USER_COOKIE)?.value;
  if (raw && verifySignedUserId(raw)) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  // Run on every path except API routes, Next internals, and files with an
  // extension (static assets). Those never need the visitor gate.
  //
  // Link 프리페치에는 돌지 않는다(2026-12-25). 프리페치 한 번이 Vercel 호출 한 번이라 긴 목록이
  // 화면에 들어오기만 해도 호출이 쌓인다. 실제로 누른 이동은 프리페치 헤더가 없어 게이트를 그대로 지난다.
  // 로그인이 필요한 화면(/inbox, /me/profile, /me/delete)은 데이터를 API가 따로 확인하는 껍데기이고,
  // 그 링크는 로그인한 분에게만 보인다.
  matcher: [
    {
      source:
        "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|.*\\..*).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
