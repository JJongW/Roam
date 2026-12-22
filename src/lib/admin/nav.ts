// 관리자 왼쪽 메뉴: 일 중심 12묶음(2026-12-07 Ted 결정, Roam-design docs/product/2026-12-07_admin-개편-PRD.md "메뉴 (B, 12묶음)").
// 지금 있는 화면은 주소를 그대로 두고 묶음 아래 하위 항목으로 옮겼다(북마크와 다른 코드가 주소를 쓴다).
// 아직 화면이 없는 묶음은 빈 상태 페이지 하나만 둔다(AdminComingSoon). 기능을 지어 만들지 않는다.
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  FileText,
  GalleryHorizontal,
  GitCompare,
  GitPullRequest,
  Handshake,
  History,
  Home,
  Inbox,
  LayoutDashboard,
  Link2,
  ListTodo,
  Megaphone,
  MessagesSquare,
  Newspaper,
  Palette,
  Receipt,
  ScanSearch,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Tag,
  Tags,
  TrendingUp,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface AdminNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** 주소가 정확히 같을 때만 켠다(/admin, /admin/verify). */
  exact?: boolean;
}

export interface AdminNavGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  items: AdminNavItem[];
}

export const ADMIN_NAV: AdminNavGroup[] = [
  { key: "home", label: "홈", icon: Home, items: [{ href: "/admin", label: "홈", icon: Home, exact: true }] },
  {
    key: "contact",
    label: "브랜드 연락",
    icon: Send,
    // 사진 허락 연락 현황(2026-11-17). 보내기는 사람이 한다. 보드는 현황과 기록만.
    items: [{ href: "/admin/brands/contacts", label: "연락 보드", icon: Send }],
  },
  {
    key: "partners",
    label: "브랜드 파트너",
    icon: Handshake,
    items: [{ href: "/admin/partners", label: "브랜드 파트너", icon: Handshake }],
  },
  {
    key: "content",
    label: "콘텐츠",
    icon: Megaphone,
    items: [
      // 카드뉴스(2026-12-13 다시 짬): 위에 편성 달력, 아래 편마다 실제 장과 캡션, 확답과 허락 문, 게시 승인.
      // 옛 /admin/tasks/card-news(편 현황)는 여기로 합쳐 넘긴다.
      { href: "/admin/content", label: "카드뉴스", icon: GalleryHorizontal },
      { href: "/admin/articles", label: "아티클", icon: Newspaper },
    ],
  },
  {
    key: "fair-data",
    label: "행사 데이터",
    icon: Building2,
    items: [
      // 행사별 준비표(2026-12-07 시안 A). 아래 예전 메뉴 아홉은 주소 그대로 둔다.
      { href: "/admin/fair-data", label: "준비표", icon: ClipboardCheck },
      { href: "/admin/exhibitions", label: "행사", icon: Building2 },
      { href: "/admin/booths", label: "부스", icon: Store },
      { href: "/admin/events", label: "이벤트", icon: CalendarClock },
      // 모든 박람회의 브랜드 프로필(예전 "브랜드 연결"을 합쳤다, 2026-11-03).
      { href: "/admin/brands", label: "브랜드", icon: Tags },
      // 이름만 같은 브랜드 짝(연결 확인, 비교군). 옆 숫자는 확인 대기 수.
      { href: "/admin/brands/links", label: "연결 확인", icon: Link2 },
      { href: "/admin/intake", label: "인입", icon: Upload },
      { href: "/admin/enrichment", label: "초안 검수", icon: Sparkles },
      // 자동 태깅이 단 태그 확인(0083, B안 2026-12-02). 옆 숫자는 안 본 태그가 남은 곳 수.
      { href: "/admin/tags/review", label: "태그 검토", icon: Tag },
      { href: "/admin/verify", label: "대조 검수", icon: ScanSearch, exact: true },
    ],
  },
  {
    key: "metrics",
    label: "지표",
    icon: BarChart3,
    items: [
      // 첫 화면: 행사 하나를 깊게(2026-12-07 Ted 3단계, 시안 A). 옛 분석, 앱 이벤트, 설문 주소는 그대로 둔다.
      { href: "/admin/metrics", label: "행사 지표", icon: TrendingUp },
      // 날짜별 리포트(0112, 2026-12-22 Ted 결정 공통 기반). 봇이 저장한 스냅샷을 읽기만 한다.
      { href: "/admin/reports", label: "날짜별 리포트", icon: CalendarDays },
      // 옛 홈(개요)의 지표, 처리할 것, 다가오는 박람회, 행사 포트폴리오를 그대로 옮겼다(2026-12-07).
      { href: "/admin/overview", label: "전체 개요", icon: LayoutDashboard },
      { href: "/admin/analytics", label: "분석", icon: BarChart3 },
      // iOS가 보내는 이름 붙은 이벤트가 들어오는지(0066). "이벤트"는 부스 프로그램 관리라 거기엔 안 보인다.
      { href: "/admin/app-events", label: "앱 이벤트", icon: Activity },
      { href: "/admin/survey", label: "설문", icon: ClipboardList },
    ],
  },
  { key: "voc", label: "VOC", icon: Inbox, items: [{ href: "/admin/voc", label: "VOC", icon: Inbox }] },
  {
    key: "comms",
    label: "소통",
    icon: MessagesSquare,
    items: [
      { href: "/admin/slack", label: "슬랙 모아 보기", icon: MessagesSquare },
      // 운영 할 일(달력토끼, 0079).
      { href: "/admin/tasks", label: "할 일", icon: ListTodo },
    ],
  },
  {
    key: "decisions",
    label: "기획과 결정",
    icon: FileText,
    items: [
      { href: "/admin/decisions", label: "기획과 결정", icon: FileText },
      // PRD 항목이 PR, 머지, 배포까지 어디 왔나(2026-12-08 PRD 인터뷰 15, 시안 B). 승인자 역할만 본다.
      { href: "/admin/dev-progress", label: "개발 진행", icon: GitPullRequest },
    ],
  },
  {
    key: "revenue",
    label: "수익과 B2B",
    icon: Receipt,
    items: [{ href: "/admin/revenue", label: "수익과 B2B", icon: Receipt }],
  },
  {
    key: "automation",
    label: "자동화",
    icon: Bot,
    // 봇과 워커 카드, 승인 대기, 최근 실패(2026-12-07 Ted, 시안 자동화 A).
    items: [
      { href: "/admin/automation", label: "봇과 워커", icon: Bot },
      { href: "/admin/errors", label: "오류와 이슈", icon: AlertTriangle },
    ],
  },
  {
    key: "settings",
    label: "설정",
    icon: Settings,
    items: [
      // 관리자와 권한(2026-12-07 시안 A). 아래 기존 화면은 설정 안 작은 메뉴로도 묶인다.
      { href: "/admin/settings", label: "관리자와 권한", icon: ShieldCheck },
      { href: "/admin/accounts", label: "앱 사용자 계정", icon: Users },
      { href: "/admin/changes", label: "변경 이력", icon: GitCompare },
      { href: "/admin/timeline", label: "타임라인", icon: History },
      { href: "/admin/design-system", label: "디자인 시스템", icon: Palette },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV.flatMap((g) => g.items);

/**
 * 묶음 위에 붙는 이름(2026-12-07 Ted). 홈은 맨 위에 혼자 두고 나머지를 넷으로 나눈다.
 * 이름은 작은 회색 라벨이고 누르지 않는다.
 */
export const ADMIN_NAV_SECTIONS: { label: string | null; groups: string[] }[] = [
  { label: null, groups: ["home"] },
  { label: "운영", groups: ["contact", "partners", "content", "fair-data"] },
  { label: "분석", groups: ["metrics", "voc"] },
  { label: "팀", groups: ["comms", "decisions", "revenue"] },
  { label: "시스템", groups: ["automation", "settings"] },
];

/** 지금 주소에 켤 메뉴 주소. 더 긴 메뉴가 맞으면 짧은 쪽은 끈다(/admin/brands/contacts에서 "브랜드"까지 켜지지 않게). */
export function activeNavHref(pathname: string): string | null {
  const matches = (it: AdminNavItem) =>
    it.exact ? pathname === it.href : pathname === it.href || pathname.startsWith(`${it.href}/`);
  const hits = ADMIN_NAV_ITEMS.filter(matches).sort((a, b) => b.href.length - a.href.length);
  return hits[0]?.href ?? null;
}

/**
 * 박람회 하나를 보는 화면. 위쪽 행사 고르기는 이 화면에서 고른 행사로 보이고, 나머지(홈, 브랜드, 계정 등)에선
 * "전체"로 보인다(시안 A의 홈 "행사: 전체"). 고른 값은 쿠키 하나라 어느 화면에서 골라도 같은 행사가 이어진다.
 * fair-scope.test.ts가 이 목록과 실제 화면을 대조한다.
 */
export const FAIR_SCOPED_PATHS = [
  "/admin/analytics",
  "/admin/booths",
  "/admin/brands/contacts",
  "/admin/enrichment",
  "/admin/errors",
  "/admin/events",
  "/admin/fair-data",
  "/admin/metrics",
  "/admin/slack",
  "/admin/tags/review",
  "/admin/timeline",
  "/admin/verify",
] as const;

export function isFairScopedPath(pathname: string): boolean {
  return (FAIR_SCOPED_PATHS as readonly string[]).some((p) => pathname === p);
}
