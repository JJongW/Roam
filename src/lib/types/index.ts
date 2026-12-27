import type { ExhibitionVisitorInfo } from "@/lib/exhibition/visitor-info";
export type { ExhibitionVisitorInfo, VisitorDay, VisitorSource } from "@/lib/exhibition/visitor-info";
// ---------------------------------------------------------------------------
// Roam domain types. Mirrors .claude/plans/erd.md. Single source for the app.
// ---------------------------------------------------------------------------

export const VISIT_PURPOSES = [
  "purchase",
  "information",
  "networking",
  "experience",
] as const;
export type VisitPurpose = (typeof VISIT_PURPOSES)[number];

export const MOVEMENT_PREFERENCES = [
  "shortest",
  "balanced",
  "thorough",
] as const;
export type MovementPreference = (typeof MOVEMENT_PREFERENCES)[number];

export const COMPANION_TYPES = [
  "alone",
  "partner",
  "family",
  "group",
  "business",
] as const;
export type CompanionType = (typeof COMPANION_TYPES)[number];

/** Visitor age group — collected in onboarding (alongside interests + purpose). */
export const AGE_GROUPS = ["10s", "20s", "30s", "40s", "50s+"] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export const ROUTE_STATUSES = ["active", "completed", "abandoned"] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];

export const BOOKMARK_TARGETS = ["booth", "event"] as const;
export type BookmarkTarget = (typeof BOOKMARK_TARGETS)[number];

export const ANALYTICS_TYPES = [
  "view",
  "dwell",
  "route_start",
  "route_complete",
  "booth_arrive",
  "event_bookmark",
  "ui_click",
] as const;
/** "app"은 이름 붙은 앱 이벤트(0066)용. 웹 단건 입력(analyticsEventInputSchema)은 받지 않는다. */
export type AnalyticsType = (typeof ANALYTICS_TYPES)[number] | "app";

export interface Point {
  x: number;
  y: number;
}

export interface ExhibitionTips {
  transportation?: string;
  parking?: string;
  ticket?: string;
  guide?: string;
}

export interface Exhibition {
  id: string;
  slug: string;
  name: string;
  venue: string;
  description: string;
  startDate: string; // ISO date
  endDate: string;
  coverImageUrl?: string;
  mapImageUrl?: string;
  mapWidth: number;
  mapHeight: number;
  tips: ExhibitionTips;
  organizerId?: string;
  createdAt: string;
  /**
   * 서비스에 올린 때(0101, Ted 12-09). null = 아직 안 올림(관리자만 본다).
   * undefined = 0101 적용 전이라 칸이 없음 → 예전처럼 모두 보인다. 판정은 `lib/exhibition/publish.ts` 하나.
   */
  publishedAt?: string | null;
  /**
   * 관람 안내(운영 시간, 입장료, 0102, 2026-12-10 Ted). null = 확인한 게 없음(로미는 모른다고 답한다).
   * undefined = 0102 적용 전. 모양과 계약은 `lib/exhibition/visitor-info.ts` 하나.
   */
  visitorInfo?: ExhibitionVisitorInfo | null;
}

/** 관리자 행사 목록의 서비스 노출 상태(0101). 누가 올렸는지는 관리자에게만. */
export interface ExhibitionPublishState {
  id: string;
  publishedAt: string | null;
  publishedBy: string | null;
}

export interface Hall {
  id: string;
  exhibitionId: string;
  name: string;
  floor: number;
  sort: number;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  color: string;
  icon: string; // lucide icon name
}

/** 부스 종류. facility는 지도에만 있고 추천·피드·스크린샷 매칭에서 빠진다 —
 *  종류가 늘면 그 제외 규칙(engine/scoring·feed)을 같이 봐야 한다. */
export const BOOTH_KINDS = ["exhibitor", "facility"] as const;
export type BoothKind = (typeof BOOTH_KINDS)[number];

export interface Booth {
  id: string;
  exhibitionId: string;
  hallId: string;
  categoryId: string;
  /** Stand number on the printed floorplan (e.g. "A06"). Optional. */
  code?: string;
  /** "exhibitor" (default) or "facility" — lounge/stage/aux areas that are on
   *  the map but aren't participating publishers, so they stay out of
   *  recommendation and swipe. */
  kind?: BoothKind;
  name: string;
  company: string;
  /** 대표 브랜드(exhibitor.id). 부스 API 응답에만 붙인다(lib/booth/brand-ids.ts) — 저장소
   *  읽기는 채우지 않는다. 브랜드 하트, 브랜드 알림, 다음 박람회 잇기의 열쇠. 배정 전이면 없음. */
  exhibitorId?: string;
  /** 대표 참가(exhibition_participant.id). 위와 같다. */
  participantId?: string;
  /** 이 부스를 찾을 수 있는 다른 이름(검색용). 같은 브랜드의 영문 이름과 표기 변형이 대부분이고,
   *  나라관이나 공동 부스처럼 함께 들어온 브랜드 이름도 섞여 있다. 검색(웹 map-search, iOS FairMapModel)은
   *  전부 쓰고, 상세 "함께 나온 브랜드"는 변형을 뺀 것만 쓴다(lib/booth/co-exhibitors.ts). */
  aliases?: string[];
  description: string;
  longDescription: string;
  images: string[];
  logoUrl?: string;
  /** Outbound links surfaced on the booth detail + map (feature: detail from map). */
  instagramUrl?: string;
  websiteUrl?: string;
  tags: string[]; // category slugs (분야 축) — 표시/필터
  /** 관람 가치 태그(강도 0..1). 스코어링·L4 브레인·피드의 가치 축(분야와 병행). */
  valueTags?: BoothValueTag[];
  x: number;
  y: number;
  /** 부스 크기로 추정한 체류 시간(분). floorplan 면적에서 런타임 주입(small 3 /
   *  large 10). 동선 시간예산·소요시간 계산에 쓰인다. 없으면 BASE_DWELL_MINUTES. */
  dwellMinutes?: number;
  popularity: number; // 0..100
  /** 수동 주입한 추가정보(굿즈·테마·팁). booth_enrichment 테이블에 보관하고
   *  부스에 붙여 노출한다. themeTags(=카테고리 slug)는 seed 시 tags에도 병합돼
   *  추천 스코어링에 LLM 없이 반영된다. */
  enrichment?: BoothEnrichment;
  /** 부스를 눌렀을 때 보이는 짧은 설명 한 줄(2026-12-11 Ted 16번). 부스 API 응답(목록, 상세)에만 붙인다 —
   *  저장소 읽기는 채우지 않는다(lib/booth/short-lines.ts). 시설이거나 보일 것이 없으면 없음. */
  shortLine?: BoothShortLine;
  createdAt: string;
}

/**
 * 부스 짧은 설명 한 줄. kind summary = 소개를 한두 줄로 줄인 요약(해요체, 규칙 검사 통과),
 * tags = 요약이 없거나 숨겼거나 검사에 걸렸을 때 보이는 분류 태그 한 줄("도자기, 테이블웨어").
 */
export interface BoothShortLine {
  text: string;
  kind: "summary" | "tags";
}

/** 짧은 요약 한 줄의 저장 모양(0104 booth_short_summary). 관리자 화면과 스크립트만 통째로 읽는다. */
export interface BoothShortSummary {
  boothId: string;
  /** 요약 글. 빈 글이면 요약 없음. */
  text: string;
  /** auto = 스크립트가 만든 것, edited = 사람이 고친 것(스크립트가 덮지 않는다). */
  origin: "auto" | "edited";
  hidden: boolean;
  /** 스크립트가 미리 만든 태그 한 줄. 없으면 API가 분류 이름으로 만든다. */
  tagLine: string | null;
  /** 만들 때 걸린 규칙 검사. 비어 있지 않으면 요약 대신 태그 한 줄. */
  issues: string[];
  inputSource: "brand_sent" | "brand" | "summary" | "original" | null;
  inputHash: string | null;
  generatedAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

/** saveBoothShortSummary가 받는 칸. undefined인 칸은 그대로 둔다. */
export type BoothShortSummaryPatch = Partial<Omit<BoothShortSummary, "boothId" | "updatedAt" | "updatedBy">>;

/** enrichment 데이터 신뢰도. grounding.ts가 같은 목록을 따로 들고 있었다. */
export const ENRICHMENT_CONFIDENCES = ["low", "medium", "high"] as const;
export type EnrichmentConfidence = (typeof ENRICHMENT_CONFIDENCES)[number];

/**
 * 운영자/사용자가 인스타·현장에서 보고 손으로 옮겨 적은 부스 추가정보.
 * 추출(자연어→태그)은 주입 시점 1회. 추천 때는 저장된 값만 읽어 즉시 사용.
 */
export interface BoothEnrichment {
  /** 굿즈·상품 키워드(자유어, 한국어). 상세 표시 + 검색 + 추론 어휘. */
  goodsKeywords: string[];
  /** 테마 태그 — 카테고리 slug. seed 시 Booth.tags에 병합돼 스코어링에 반영. */
  themeTags: string[];
  /** 한 줄 요약. */
  summary?: string;
  /** 대기·위치·추천 시간대 등 현장 팁. */
  tips?: string;
  /** 출처(인스타/웹 URL). */
  sourceUrl?: string;
  /** 관람 가치 태그(수동 주입, 강도). 있으면 파생보다 우선. */
  valueTags?: BoothValueTag[];
  /** Roam식 한 줄 해석 — 공식 설명을 사용자 관심 언어로 번역. */
  roamInterpretation?: string;
  /** 관람 가치별 추천 근거 — valueTag slug → "왜 그 가치에 맞는지" 한 줄.
   *  MVP 필수: 공식정보·해석·가치태그와 함께 부스가 반드시 갖춰야 할 재료. */
  recommendationReasons?: Record<string, string>;
  /** 여기서 뭘 하면 좋은지(행동 제안) — "신간 훑기"·"제작 과정 물어보기" 등. */
  thingsToDo?: string[];
  /** 타이밍 큐(사인회·굿즈 마감·붐빔·품절 등). */
  timing?: string[];
  /** 회고·다음 추천용 기억 단서. */
  memoryHooks?: string[];
  /** 동행자가 던질 대화 소재. */
  conversationPrompts?: string[];
  /** 데이터 신뢰도. */
  confidence?: EnrichmentConfidence;
}

/** 관람 가치 태그 — 부스가 어떤 관람 가치와 연결되는지 + 강도. */
export interface BoothValueTag {
  slug: string; // VALUE_TAGS의 slug
  strength: number; // 0..1
}

export interface BoothEvent {
  id: string;
  boothId: string;
  title: string;
  description: string;
  startTime: string; // ISO
  endTime: string;
  rewardInfo?: string;
  capacity?: number;
  /** Program type chip (이벤트 / 저자 사인회 / 주제강연 …). */
  tag?: string;
  /** Lecture subtitle / 부주제. */
  subtitle?: string;
  /** 강연자 / presenter line. */
  speaker?: string;
  /** Runs the whole fair (상시) rather than at a fixed slot — UI shows "상시". */
  standing?: boolean;
}

export interface WelcomeKit {
  boothId: string;
  enabled: boolean;
  name: string;
  description: string;
  imageUrl?: string;
  remainingCount: number;
}

export interface Review {
  id: string;
  boothId: string;
  /** 작성자 계정(`app_user.id`). 0056에서 익명 세션 → 계정으로 전환됐다. */
  userId: string;
  comment: string;
  authorName: string;
  createdAt: string;
}

export interface UserPreference {
  sessionId: string;
  /** One or more visit goals — the route weighs every selected purpose. */
  visitPurposes: VisitPurpose[];
  interests: string[]; // category slugs
  availableMinutes: number;
  movementPreference: MovementPreference;
  companionType: CompanionType;
  updatedAt: string;
}

export interface VisitorSession {
  id: string;
  exhibitionId: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface RouteLeg {
  from: string; // boothId or "start"
  to: string; // boothId
  minutes: number;
  distance: number;
}

export interface RoutePlan {
  id: string;
  sessionId: string;
  /** Owner once the visitor has signed in (nickname account). */
  userId?: string;
  exhibitionId: string;
  boothIds: string[];
  estimatedMinutes: number;
  legs: RouteLeg[];
  scores: Record<string, number>;
  status: RouteStatus;
  currentBoothId?: string;
  visitedBoothIds: string[];
  /** Sharing: published to the public gallery / shareable link. */
  title?: string;
  isPublic: boolean;
  shareId?: string;
  createdAt: string;
}

/**
 * A visitor identity. Nickname is unique and used as the public key. An account
 * may originate from a nickname (provider undefined) or from an OAuth provider
 * (e.g. "google"); OAuth accounts still carry an auto-generated unique nickname.
 */
export interface User {
  id: string;
  nickname: string;
  createdAt: string;
  /** OAuth provider slug (e.g. "google"), or undefined for nickname-only. */
  provider?: string;
  email?: string;
  avatarUrl?: string;
}

/** Identity read from an OAuth provider, used to find-or-create an app_user. */
export interface OAuthIdentity {
  provider: string;
  providerAccountId: string;
  nickname: string;
  email?: string;
  avatarUrl?: string;
  /** 지정하면 이 값을 app_user.id로 그대로 쓴다(미지정 시 새로 생성) — Supabase
   *  Auth로 직접 로그인하는 경로(iOS Apple)가 auth.uid()와 app_user.id를 같은
   *  값으로 맞춰야 RLS owner-scoped 정책(0041)이 별도 매핑 없이 바로 먹는다. */
  id?: string;
}

/**
 * A signed-in visitor's personal record for a booth (관심 / 판정 / 메모 / 사진).
 *
 * interest와 verdict는 직교한다 — "꼭 갈래로 찍어둔 곳에 다녀와서 좋았어"가 동시에
 * 참일 수 있다. interest는 화면(관람 전)에서 한 판단, verdict는 현장(관람 중·후)에서
 * 한 판단이다. 지도 색은 `verdict ?? interest ?? 존 색`(결과가 예측을 덮는다).
 */
/**
 * 판정 어휘 — 관람 전(interest)·현장(verdict)·확신 등급(judgedClass).
 *
 * 예전엔 BoothNote에 인라인 유니온으로만 있어서 이름이 없었고, 같은 목록이
 * schemas의 z.enum과 DB check 제약에 따로 한 벌씩 더 있었다. 값을 하나 늘리면
 * 세 곳을 각자 찾아 고쳐야 했고, 점수를 매기는 switch(memory/taste.ts)는
 * 빠뜨려도 아무 말 없이 그 반응을 채점에서 흘려버렸다.
 */
export const BOOTH_INTERESTS = ["must", "curious", "pass"] as const;
export type BoothInterest = (typeof BOOTH_INTERESTS)[number];

export const BOOTH_VERDICTS = ["good", "ok", "bad"] as const;
export type BoothVerdict = (typeof BOOTH_VERDICTS)[number];

export const JUDGED_CLASSES = ["confident", "uncertain"] as const;
export type JudgedClass = (typeof JUDGED_CLASSES)[number];

export interface BoothNote {
  userId: string;
  boothId: string;
  /** 관람 전 판단(옛 어휘). 새 클라이언트는 `heart`를 쓴다. must·curious는 하트,
   *  pass는 하트 없음으로 읽는다(2026-11-17, 하트 하나). 옛 iOS가 아직 이 칸을
   *  읽고 쓰므로 계속 채운다. */
  interest?: BoothInterest;
  /** 하트 하나(2026-11-07 결정). `heartedAt`이 있거나 옛 interest가 must·curious면 true. */
  heart?: boolean;
  /** 하트를 남긴 시각. 하트를 빼면 지운다. */
  heartedAt?: string;
  /** 다녀온 뒤 평가. 선택이다 — 평가 없이 다녀왔어요만 있을 수 있다. */
  verdict?: BoothVerdict;
  /** 평가를 남긴 시각. 평가를 지우면 같이 지운다. */
  verdictAt?: string;
  /** 다녀왔어요. 평가와 따로 쓰고 따로 지운다(2026-11-17 결정, 판단 어휘 §3-3 대체).
   *  평가를 지워도 남는다. 다녀왔어요를 끄면 평가도 같이 지운다. */
  visitedAt?: string;
  /** visitedAt이 있으면 true. 앱이 시각 없이 켜짐 여부만 읽을 수 있게. */
  visited?: boolean;
  /** 가장 최근 반응(interest 또는 verdict) 판정 시점의 확신 등급 — 취향 정확도
   *  채점용. verdict 기록이 더 나중이자 최종이다. */
  judgedClass?: JudgedClass;
  memo?: string;
  /** Personal photos (Cloudinary URLs) attached to this booth note. */
  photos?: string[];
  updatedAt: string;
}

/** Public-gallery / shared-link projection of a route. */
export interface SharedRoute {
  id: string;
  shareId: string;
  title: string;
  exhibitionId: string;
  ownerNickname: string;
  boothIds: string[];
  estimatedMinutes: number;
  createdAt: string;
}

export interface Bookmark {
  id: string;
  /** 소유자 = 계정(app_user.id). 세션 만료로 사라지면 안 되는 저장이라 계정에 묶는다. */
  userId: string;
  targetType: BookmarkTarget;
  targetId: string;
  createdAt: string;
}

/** 공개 설문 `/survey` 응답 한 건. 한 사람(설문 쿠키) 한 행 — 다시 보내면 덮어쓴다. */
export interface SurveyResponse {
  surveyId: string;
  respondentId: string;
  /** 질문 key → 고른 값(여러 개 고르는 질문은 배열). 질문 정의는 `lib/survey/questions.ts`. */
  answers: Record<string, string | string[]>;
  comment?: string | null;
  /** 페이지를 연 뒤 제출까지 걸린 시간(ms). 브라우저가 재서 보낸다. */
  durationMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

/** 0091 VOC 의견. 출처는 지금 앱 안 의견(app)만 들어오고, 나머지는 나중에 같은 표로 모은다. */
export type VocSource = "app" | "instagram" | "instagram_dm" | "survey" | "appstore" | "mail" | "brand_reply";
/** 앱 안 의견의 입구: 설정 "의견 보내기", 로미 시트 "불편한 점 말하기", 회고 끝 한 줄. */
export type VocEntry = "settings" | "romi" | "recap";
export type VocPlatform = "ios" | "web";
/** 새 의견 → 읽음 → 처리함. */
export type VocStatus = "new" | "read" | "done";

/** VOC 의견 한 줄. 원문(text)은 고치지 않는다. */
export interface VocFeedback {
  id: string;
  createdAt: string;
  source: VocSource;
  entry: VocEntry | null;
  platform: VocPlatform | null;
  appVersion: string | null;
  exhibitionSlug: string | null;
  screen: string | null;
  userId: string | null;
  deviceId: string | null;
  text: string;
  status: VocStatus;
  tags: string[];
  /** 0097 — 출처 안의 id(인스타 댓글 id 등). 앱 안 의견은 null. */
  sourceRef: string | null;
  /** 0097 — 옮긴 쪽. "ai"(자동으로 옮김) 또는 옮긴 관리자 메일. 앱 안 의견은 null. */
  addedBy: string | null;
  /** 0097 — 보낸 분 표기(인스타 계정 등). 목록에서는 가린다(lib/voc/view.ts maskAuthor). */
  author: string | null;
  /** 0098 — 사람이 VOC에서 뺀 때. 빼면 받은함에 안 보인다(지우지 않는다). */
  removedAt: string | null;
  removedBy: string | null;
  /** 0098 — AI 주제 붙이기를 읽은 때. 주제는 tags 첫 칸이다(비어 있을 때만 AI가 채운다). */
  topicCheckedAt: string | null;
}

/** 0098 현황판 연락처에 없는 메일(Aside의 [새 연락] 종류: 메일). AI가 방문객 메일이면 VOC로 옮긴다. */
export interface VocMail {
  id: string;
  receivedAt: string;
  sender: string;
  subject: string | null;
  body: string;
  channel: string;
  ts: string;
  aiVerdict: "visitor" | "brand" | "other" | null;
  aiCheckedAt: string | null;
  vocFeedbackId: string | null;
}

export type NewVocMail = Pick<VocMail, "sender" | "subject" | "body" | "channel" | "ts">;

/** 앱 밖 출처에서 VOC로 옮기는 한 줄. 같은 (source, sourceRef)는 한 번만 들어간다. */
export interface NewVocItem {
  source: Exclude<VocSource, "app">;
  text: string;
  sourceRef: string;
  addedBy: string;
  author?: string | null;
  exhibitionSlug?: string | null;
}

/** 0097 인스타 댓글 원문. 우리 계정이 단 댓글은 없다. VOC로 안 간 줄은 90일 뒤 지운다. */
export interface IgComment {
  commentId: string;
  mediaId: string | null;
  parentId: string | null;
  fromId: string | null;
  fromUsername: string | null;
  text: string;
  receivedAt: string;
  /** AI가 고른 결과. null이면 아직 안 읽음. */
  aiVerdict: "voc" | "skip" | null;
  aiReason: string | null;
  aiCheckedAt: string | null;
  /** VOC로 올라간 줄. null이면 VOC 아님. */
  vocFeedbackId: string | null;
  /** "ai" 또는 다시 고른 관리자 메일. */
  pickedBy: string | null;
}

export type NewIgComment = Pick<IgComment, "commentId" | "text"> &
  Partial<Pick<IgComment, "mediaId" | "parentId" | "fromId" | "fromUsername">>;

export type NewVocFeedback = Pick<VocFeedback, "entry" | "platform" | "text"> &
  Partial<Pick<VocFeedback, "appVersion" | "exhibitionSlug" | "screen" | "userId" | "deviceId">>;

export interface AnalyticsEvent {
  id: string;
  sessionId: string;
  /** 로그인 사용자 id(app_user.id). 방문객 앱은 로그인 게이트 뒤라 실질적으로 항상
   *  채워지지만, 게이트 밖(/admin·/api 직접 호출)에서 온 이벤트는 null이다.
   *  취향(UserSignal, user 기준)과 행동(analytics_event)을 잇는 유일한 키. */
  userId?: string | null;
  exhibitionId: string;
  type: AnalyticsType;
  boothId?: string;
  x?: number;
  y?: number;
  meta?: Record<string, unknown>;
  createdAt: string;
  // --- 앱 이벤트(0066). 웹 옛 행은 비어 있다. ---
  name?: string;
  platform?: "web" | "ios" | "android";
  appVersion?: string;
  anonId?: string;
  appSessionId?: string;
  screenId?: string;
  clientTs?: string;
  eventId?: string;
}

/** APNs 기기 토큰(0067). 브랜드 알림은 userId가 있는 행만 대상이다(2026-11-17). */
export interface PushDevice {
  id: string;
  token: string;
  platform: "ios";
  environment: "sandbox" | "production";
  userId: string | null;
  anonId?: string;
  appVersion?: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt?: string;
}

/** 브랜드 하트(0068). 브랜드(exhibitor)에 건다. */
export interface BrandHeart {
  userId: string;
  exhibitorId: string;
  createdAt: string;
  /** 0074. direct = 브랜드에 직접 남김, booth = 부스 하트를 따라 서버가 남김(UI 23). 0074 전 줄은 direct. */
  source: BrandHeartSource;
}

export type BrandHeartSource = "direct" | "booth";

/** 브랜드의 다가오는(또는 진행 중) 참가 한 줄. 부스가 없을 수 있다(브랜드 먼저 인입). */
export interface UpcomingParticipation {
  exhibitorId: string;
  participantId: string;
  displayName: string;
  exhibition: {
    id: string;
    slug: string;
    name: string;
    venue: string;
    startDate: string;
    endDate: string;
  };
  /** 대표 부스. 부스 배정 전이면 없다. images는 주최 측 부스 사진(공개 부스 화면과 같은 값). */
  booth?: { id: string; code?: string; name: string; images?: string[] };
}

/** 알림 종류. brand_appear(0071, iOS PushPref.brandAppear와 같은 이름), new_article(0103, 새 글 알림, 2026-12-10). */
export type NotificationKind = "brand_appear" | "new_article";
/** queued: 아직 안 보냄(조용한 시간, APNs 미설정, 일시 오류), sent, failed, no_device(기기 없음, 알림함엔 보임),
 *  muted(브랜드 알림을 끔, 푸시 없이 알림함엔 보임, 11-19 Ted), expired(보내기 전에 박람회가 끝남) */
export type NotificationStatus = "queued" | "sent" | "failed" | "no_device" | "muted" | "expired";

/** 알림 한 줄(0071) = (사용자, 브랜드, 박람회) 하나. 푸시는 batchId로 하루 한 번 묶인다. */
export interface NotificationLog {
  id: string;
  userId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
  batchId?: string;
  status: NotificationStatus;
  error?: string;
  createdAt: string;
  sentAt?: string;
  readAt?: string;
}

export type NotificationInsert = Pick<NotificationLog, "userId" | "kind" | "title" | "body" | "payload" | "dedupeKey">;

/** 새로 생긴 참가 한 줄(브랜드 알림의 재료). 부스 배정 전이면 booth가 없다. */
export interface NewParticipation {
  participantId: string;
  exhibitorId: string;
  displayName: string;
  createdAt: string;
  exhibition: { id: string; slug: string; name: string; startDate: string; endDate: string };
  booth?: { id: string; code?: string; name: string };
}

/** 마이페이지와 내보내기용 — 노트에 부스, 박람회, 브랜드를 붙인 것. */
export interface NoteWithContext extends BoothNote {
  booth: {
    id: string;
    name: string;
    code?: string;
    kind?: BoothKind;
    categoryId: string;
    hallId: string;
  } | null;
  exhibition: {
    id: string;
    slug: string;
    name: string;
    venue: string;
    startDate: string;
    endDate: string;
  } | null;
  brand: { exhibitorId: string; participantId: string; name: string } | null;
}

/** 앱 이벤트 한 줄을 저장소에 넣는 모양. 박람회, 부스는 서버가 확인한 것만 온다. */
export interface AppEventRow {
  eventId: string;
  name: string;
  clientTs: string;
  platform: "web" | "ios" | "android";
  appVersion?: string;
  anonId: string;
  appSessionId?: string;
  screenId?: string;
  userId: string | null;
  exhibitionId: string | null;
  boothId: string | null;
  props: Record<string, unknown>;
}

/** 운영 콘솔 "앱 이벤트"가 읽는 한 줄(속성은 읽지 않는다). */
export interface AppEventBrief {
  name: string;
  platform: string;
  anonId: string | null;
  appVersion: string | null;
  createdAt: string;
}

/**
 * 지표부엉이(#지표)가 세는 앱 이벤트 한 줄(type app). 속성은 되돌리기(undo) 하나만 읽는다.
 * createdAt은 서버가 받은 시각이다(iOS가 모았다 늦게 보낸 것은 받은 날에 센다).
 */
export interface AppEventStat {
  name: string;
  platform: string;
  anonId: string | null;
  userId: string | null;
  exhibitionId: string | null;
  boothId: string | null;
  /** 스낵바 되돌리기로 다시 남긴 것(props.undo === true). */
  undo: boolean;
  /** 지도 불러오기 결과(map_load_result의 props.ok). 다른 이름이거나 값이 없으면 null. 지표 화면의 지도 열기 실패 비율이 쓴다. */
  loadOk?: boolean | null;
  /** 앱 버전(analytics_event.app_version). 지표 날짜별 선의 "iOS 새 버전 처음 보임" 점이 쓴다. */
  appVersion?: string | null;
  createdAt: string;
}

/** 지표부엉이가 세는 새 계정(app_user) 한 줄. provider로 플랫폼을 가른다. */
export interface NewAccount {
  id: string;
  provider: string | null;
  createdAt: string;
}

/**
 * 지도 "AI 추천" 채팅창에 사용자가 입력한 자유 텍스트 로그. 누적해서 자주 나오는
 * 키워드를 추적하고(RAG), 이후 추천 프롬프트에 트렌딩 신호로 주입한다.
 */
export interface AiQueryLog {
  id: string;
  exhibitionId: string;
  sessionId: string;
  text: string;
  /** LLM이 그 쿼리에서 뽑은 대표 키워드(빈도 집계의 단위). */
  keywords: string[];
  createdAt: string;
}

/**
 * 서버·클라이언트 오류 이벤트. source로만 구분 — 구조가 같은 하나의 로그 스트림이다.
 * 데이터 이슈(부스 결측 등)는 여기 안 담는다. "사건"이 아니라 "지금 상태"라서 별도로
 * 조회 시점에 계산한다(src/lib/admin/data-issues.ts).
 */
export interface IssueLog {
  id: string;
  source: "server" | "client";
  message: string;
  stack?: string;
  path?: string;
  digest?: string;
  userId?: string;
  sessionId?: string;
  context?: Record<string, unknown>;
  /** parseUserAgent 결과(예: "iPhone · Safari"). 모르면 undefined. */
  device?: string;
  /** Vercel 지오 헤더 기반 — IP 자체는 저장하지 않는다. */
  country?: string;
  city?: string;
  createdAt: string;
}

// --- L4 사용자 브레인 (종단 메모리) ------------------------------------------
// 원장(UserSignal) → 결정론 증류(confidence 수학, LLM 무) → per-user 브레인(UserBrain).
// userId = app_user.id. 설계: docs/decisions/2026-07-07_knowledge-architecture.md §7

export type SignalKind =
  | "booth_bookmarked"
  | "route_saved"
  | "feed_click"
  | "reaction_must" // 꼭 갈래 — 관람 전, 가겠다고 정한 것
  | "reaction_curious" // 끌려 — 관람 전, 좋은데 확정 아님
  | "reaction_pass" // 패스 — 관람 전, 카드만 보고 내린 거절
  | "verdict_good" // 좋았어 — 현장, 몸으로 확인한 긍정
  | "verdict_ok" // 그냥그랬어 — 현장, 중립
  | "verdict_bad" // 아니었어 — 현장, 가보고 아니었다
  | "search_query" // 특정 부스 검색 = 강한 능동 관심
  | "heart_added" // 하트 하나(2026-11-07) — 관람 전, 관심 표시
  | "heart_removed" // 하트 빼기. 싫어요가 아니다(§4) — 가중치 0
  | "visit_marked" // 다녀왔어요 — 방문 사실일 뿐 좋아함이 아니다(§4) — 가중치 0
  | "visit_unmarked"; // 다녀왔어요 끄기 — 가중치 0

/** 원장 1행 — 사용자 행동 신호. append-only, 재증류 소스. */
/**
 * 목록 조회가 돌려주는 부스. **`images`·`longDescription`이 없다** —
 * `BOOTH_LIST_COLS`가 성능 때문에 그 두 컬럼을 안 가져오기 때문이다.
 *
 * 왜 별도 타입인가: 전엔 목록 조회도 `Booth`를 반환했고, 그래서 안 가져온 필드가
 * 빈 값으로 채워진 채 "완전한 Booth"라고 타입이 말했다. 2026-09-06에 인입이
 * 그걸 믿고 `images`를 늘 빈 칸으로 보고 97개 부스를 덮어쓸 계획을 세웠다
 * (값이 우연히 같아서 무해했을 뿐이다). 타입이 진실을 말하면 컴파일러가 막는다.
 *
 * 전 필드가 필요하면 `listBoothsFull`·`getBoothDetail`을 쓴다.
 */
export type BoothListItem = Omit<Booth, "longDescription">;

/** 워커가 집어 가는 잡 한 건. type·payload는 워커마다 다르다. */
export interface Job {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  /** cancelled — 사람이 중단시킨 잡. 실패가 아니라 적체 알림에서 세지 않는다(2026-10-09). */
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  runAfter: string;
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  claimedBy?: string | null;
  claimedAt?: string | null;
  progress: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  createdAt: string;
  finishedAt?: string | null;
}

/** 검수 대기 초안 한 건. 자동 초안·참가사 폼·주최 측 제출이 같은 모양으로 들어온다. */
/**
 * 참가사 그래프 — 0040(exhibitor · exhibition_participant · booth_participant).
 * 부스(이번 회차의 자리)와 참가사(행사를 넘는 정체)를 잇는다. 화면과 로미는
 * 회차별 표기 이름(displayName)을 쓴다(설계 2026-10-02 §3).
 */
export interface ExhibitorGraph {
  exhibitors: {
    id: string;
    canonicalName: string;
    instagramUrl?: string;
    websiteUrl?: string;
    /** exhibitor.aliases — 이름만 같은 기존 브랜드를 찾을 때만 쓴다. */
    aliases?: string[];
    /** exhibitor.metadata.brandKeys — 브랜드 먼저 인입(brands.v1)이 만든 브랜드의 파일 키.
     *  인스타도 도메인도 없는 브랜드를 다시 돌려도 중복으로 만들지 않게 하는 열쇠다. */
    brandKeys?: string[];
  }[];
  participants: {
    id: string;
    exhibitorId: string;
    exhibitionId: string;
    displayName: string;
    /** exhibition_participant.aliases — 같은 행사 부스 이름 맞추기에 쓴다. */
    aliases?: string[];
    /** exhibition_participant.created_at — 브랜드 알림이 "새로 생긴 참가"를 고를 때 쓴다(0071). */
    createdAt?: string;
  }[];
  assignments: { boothId: string; participantId: string; role: "primary" | "co_exhibitor" }[];
  /** 연결 후보(0057, 0073). 판단 단위는 출전(participantId)이고 부스는 붙은 정보일 뿐이라 없을 수 있다. */
  candidates: { boothId: string | null; participantId: string | null; exhibitorId: string; status: string }[];
}

/** 한 부스(=그 브랜드)의 다른 행사 기록 — 로미 2절 재료(설계 2026-10-02 §6). */
export interface BoothBrandMemory {
  /** 이 부스가 이번 행사에 표기된 이름 — 지난 이름과 같은지 비교용. */
  currentName: string;
  past?: { exhibition: string; name: string };
  /** 이 사용자 본인의 긍정 반응만. */
  mine?: { exhibition: string; name: string; kind: "must" | "curious" | "good" };
}

/** 부스 상세 "다른 행사에서도" 한 줄. */
export interface BoothAppearance {
  exhibitionName: string;
  startDate: string;
  displayName: string;
  boothId: string;
  boothCode?: string;
}

/**
 * 브랜드 컨택(0061) — 카드뉴스 등에 사진과 글을 쓰려고 브랜드에 연락한 기록.
 * 한 행 = 한 부스(= 그 브랜드의 그 박람회 회차). 같은 브랜드도 박람회마다 따로 묻기
 * 때문에 참가사(exhibitor)가 아니라 부스에 붙인다. 상태값은 Roam-design
 * `docs/content/engine/runs/moongu-2026-winter/permissions.csv`의 dmStatus와 같다
 * (`replied`만 이쪽에서 더했다). 표시 이름은 `lib/brands/contact.ts`.
 * `late`(늦은 답)는 카드 마감이나 행사가 끝난 뒤에 온 답이다(2026-12-08 Ted). 답이 옴으로 세고, 거절이나
 * "답장 왔는데 처리 전"으로는 세지 않는다. 숫자 키 순서가 밀리지 않게 맨 뒤에 둔다.
 */
export const BRAND_CONTACT_STATUSES = [
  "not-sent",
  "sent",
  "read",
  "replied",
  "granted",
  "partial",
  "declined",
  "no-reply",
  "withdrawn",
  "late",
] as const;
export type BrandContactStatus = (typeof BRAND_CONTACT_STATUSES)[number];

export const BRAND_CONTACT_CHANNELS = ["instagram", "x", "email", "other"] as const;
export type BrandContactChannel = (typeof BRAND_CONTACT_CHANNELS)[number];

export interface BrandContact {
  boothId: string;
  exhibitionId: string;
  status: BrandContactStatus;
  channel: BrandContactChannel | null;
  /** 연락한 계정이나 주소(@계정, 메일). */
  handle: string | null;
  /** 처음 보낸 날짜 `YYYY-MM-DD`(csv dmSentAt). */
  sentAt: string | null;
  /** 답 요약 한 줄(csv reply). */
  reply: string | null;
  /** 허락 범위 토큰(csv allowedUse를 `;`로 쪼갠 것). */
  allowedUse: string[];
  /** 받은 사진이 있는 곳(경로나 링크, csv photoSource). */
  photoSource: string | null;
  /** 받은 글(작품 소개)이 있는 곳. */
  textSource: string | null;
  notes: string | null;
  /** 체크리스트 항목 key → 완료 시각(ISO). 없는 key = 아직 안 함. */
  checklist: Record<string, string>;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const BRAND_CONTACT_LOG_DIRECTIONS = ["outbound", "inbound", "internal"] as const;
export type BrandContactLogDirection = (typeof BRAND_CONTACT_LOG_DIRECTIONS)[number];
export const BRAND_CONTACT_LOG_KINDS = [
  "message",
  "permission",
  "edit-request",
  "takedown-request",
  "thanks",
  "other",
] as const;
export type BrandContactLogKind = (typeof BRAND_CONTACT_LOG_KINDS)[number];

/** 컨택 로그(VOC) 한 줄. 지우거나 고치지 않고 쌓는다. */
export interface BrandContactLog {
  id: string;
  boothId: string;
  direction: BrandContactLogDirection;
  kind: BrandContactLogKind;
  channel: BrandContactChannel | null;
  summary: string;
  actor: string | null;
  occurredAt: string;
  createdAt: string;
}

// --- 연락의 목표 모양(스키마 정규화 초안 STEP 1, 2026-11-17, 아직 운영 미적용) -----------
// 연락처와 VOC는 브랜드(exhibitor)에, 회차별 허락은 출전(exhibition_participant)에 붙는다.
// 부스는 필요 없다. 초안: supabase/migrations/_draft/participant-rekey.draft.sql(브랜치 docs/schema-normalization).
// STEP 1 전까지 운영은 옛 brand_contact(부스 키)를 쓰고, 연락 보드는 lib/brands/outreach-store.ts가 둘을 가린다.

/** 브랜드에 누구로 어떻게 닿나. 박람회가 바뀌어도 같다(brand_outreach). */
export interface BrandOutreach {
  exhibitorId: string;
  channel: BrandContactChannel | null;
  handle: string | null;
  /** 더 연락하지 않는다(내려 달라는 요청 등). 모든 박람회에 걸린다. */
  doNotContact: boolean;
  notes: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 이번 회차 콘텐츠에 무엇을 써도 되나(participant_permission). */
export interface ParticipantPermission {
  participantId: string;
  exhibitionId: string;
  status: BrandContactStatus;
  sentAt: string | null;
  reply: string | null;
  allowedUse: string[];
  photoSource: string | null;
  textSource: string | null;
  notes: string | null;
  checklist: Record<string, string>;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 브랜드와 오간 말(brand_outreach_log). 특정 회차 이야기면 participantId. 쌓기만 한다. */
export interface BrandOutreachLog {
  id: string;
  exhibitorId: string;
  participantId: string | null;
  direction: BrandContactLogDirection;
  kind: BrandContactLogKind;
  channel: BrandContactChannel | null;
  summary: string;
  actor: string | null;
  occurredAt: string;
  createdAt: string;
}

/**
 * 브랜드 프로필 칸(0061 brand_profile_field). 기준 문서: Roam-design
 * `docs/content/engine/brand-profile-spec.md` 3~5장. 한 행 = 한 브랜드(exhibitor)나
 * 한 출전(exhibition_participant)의 한 칸. 칸마다 출처, 확인 상태, 갱신일, 누가를 같이 둔다.
 * 칸 정의(라벨, 값 모양)는 `lib/brands/profile.ts`.
 */
export const PROFILE_FIELD_STATUSES = [
  "collected",
  "ai_draft",
  "reviewed",
  "artist_confirmed",
  "stale",
] as const;
export type ProfileFieldStatus = (typeof PROFILE_FIELD_STATUSES)[number];

export type ProfileSubject = { exhibitorId: string } | { participantId: string };

export interface ProfileField {
  /** `ex:<exhibitorId>:<field>` 또는 `pt:<participantId>:<field>` — 결정적이라 upsert 키가 된다. */
  id: string;
  exhibitorId: string | null;
  participantId: string | null;
  field: string;
  value: unknown;
  /** URL 목록. 작가 답이면 `contact-log:<id>`, 부스 정보에서 가져왔으면 `roam:booth/<id>`. */
  sources: string[];
  status: ProfileFieldStatus;
  /** 마지막으로 확인한 시각. */
  verifiedAt: string;
  actor: string | null;
  createdAt: string;
  updatedAt: string;
}

/** "같은 브랜드인가요?" — 이름만 같아서 사람이 판단해야 하는 연결(0057, 0073).
 *  판단 단위는 **출전**(그 박람회의 그 참가)이다. 부스는 나중에 붙는 선택값이라 없어도 된다
 *  (2026-11-20 Ted, docs/decisions/2026-11-20_브랜드-대조는-참가-단위.md). */
export interface ExhibitorLinkCandidate {
  id: string;
  /** 후보를 낸 부스. 부스 인입이 낸 후보만 있고, 브랜드 먼저 인입(brands.v1)이 낸 후보는 null. */
  boothId: string | null;
  /** 후보가 된 출전(0062 칸, 0063, 0073이 대표 배정으로 채움). 옛 행이면 null일 수 있다 — 그때는 부스로 찾는다. */
  participantId: string | null;
  exhibitorId: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "superseded";
  reviewedAt?: string;
  reviewedBy?: string | null;
  createdAt: string;
}

export interface EnrichmentCandidate {
  id: string;
  boothId: string;
  exhibitionId: string;
  source: string;
  payload: Record<string, unknown>;
  sources: { uri: string; title?: string }[];
  confidence: number;
  issues: { code: string; field?: string; message: string; weight: number }[];
  status: "pending" | "approved" | "rejected" | "superseded";
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  /** 반려 사유(또는 승인 메모). 다음 초안이 읽어 같은 실수를 반복하지 않게 한다. */
  reviewNote?: string | null;
  /** 이 부스의 몇 번째 초안인가(1차·2차·3차…). 저장하지 않고 생성 순서에서
   *  도출한다 — 목록 API가 채워 준다. */
  round?: number;
  createdAt: string;
}

/** 변경 이력 한 줄. 상세 규약은 src/lib/audit/diff.ts. */
export interface ChangeRecord {
  id: string;
  entity: string;
  entityId: string;
  scopeId?: string | null;
  source: string;
  actor?: string | null;
  fieldDiffs: Record<string, { before: unknown; after: unknown }>;
  reason?: string | null;
  createdAt: string;
}

export interface UserSignal {
  id: string;
  userId: string;
  exhibitionId: string;
  kind: SignalKind;
  /** 신호를 유발한 부스의 불변 식별자. 참가사 이력과 정확히 연결하는 키. */
  boothId?: string;
  /** 신호를 유발한 부스의 사람용 코드(회고/표시용). */
  boothCode?: string;
  /** 관심 이전축 = category slug. 부스 tags에서 확장. */
  slugs: string[];
  createdAt: string;
}

/** 증류된 관심 노드 — category slug 단위, confidence 있는. */
export interface InterestNode {
  key: string; // category slug (이전축)
  label: string;
  confidence: number; // 0..1
  signals: { explicit: number; implicit: number; negative: number };
  firstSeenAt: string;
  lastSeenAt: string;
  trend: "up" | "flat" | "down";
}

/** 관람 1회의 약속(개인 목표). 이번 슬라이스 미사용 — 스키마만. */
export interface GoalRecord {
  exhibitionId: string;
  visitId: string;
  statement: string;
  themes: string[]; // category slug[]
  timeBudgetMin: number;
  status: "set" | "met" | "partial" | "missed";
  metRatio: number; // 분모 프레이밍: 관련집합 대비
  createdAt: string;
  closedAt?: string;
}

/** L3 에피소드 → 증류본. 이번 슬라이스 미사용 — 스키마만. */
export interface VisitDigest {
  exhibitionId: string;
  visitId: string;
  date: string;
  boothsVisited: string[]; // booth code[]
  themesEngaged: string[]; // category slug[]
  highlights: string[]; // 자발(메모·사진) + 자동(순간) 합성
  satisfaction?: number; // 0..1 회고 신호
  summary: string; // 결정론 1줄 요약(항상 존재)
  /** Companion(LLM)이 쓴 따뜻한 회고 서술. 조회 시 lazy 생성·캐시. 없으면 summary. */
  narrative?: string;
}

/** per-user 종단 모델 — 증류본(원장 아님). LLM 주입 시 요약해 전달. */
export interface UserBrain {
  userId: string;
  version: number;
  updatedAt: string;
  /** 안목(학습도) — 성장 지표. 초보→고관여 UX 구동. */
  literacy: {
    overall: number; // 0..1
    byTheme: Record<string, number>; // slug → 0..1
    visitsCount: number;
    boothsSeenCount: number;
  };
  interests: InterestNode[]; // top-N만 유지(증류)
  /**
   * 사용자가 "이건 내 취향 아니야"라고 끈 가치 slug.
   *
   * 브레인은 append-only 신호 원장에서 증류되므로 신호를 지울 수 없다. 음의 신호는
   * confidence를 낮출 뿐 0이 안 되고, 전체 목록 멱등 쓰기는 하나 추가하려다 나머지를
   * 부정하게 된다. 그래서 원장은 그대로 두고 여기에만 기록한다 — 끄는 것은 과거
   * 행동의 부정이 아니라 현재 상태 선언이고, 풀면 그동안의 confidence가 그대로 돌아온다.
   *
   * 레거시 행(이 필드 이전에 저장된 브레인)엔 없을 수 있다 — 읽는 쪽이 `?? []`로 받는다.
   */
  mutedSlugs?: string[];
  preferences: {
    movement?: MovementPreference;
    companion?: CompanionType;
    crowdTolerance?: number; // 0..1 (낮을수록 회피)
    waitTolerance?: number; // 0..1
    depthVsBreadth?: number; // 0=깊게 1=넓게
  };
  goals: GoalRecord[];
  visits: VisitDigest[];
  health: {
    lastDistilledAt: string;
    decayHalfLifeDays: number;
  };
}

export interface Organizer {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

/** A real-time community post visitors share during the exhibition. */
/** 커뮤니티 첨부 매체. CommunityPost·DeletePostResult가 각자 선언하고 있었다. */
export const MEDIA_TYPES = ["image", "video"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export interface CommunityPost {
  id: string;
  exhibitionId: string;
  /** 작성자 계정(`app_user.id`). 0056에서 익명 세션 → 계정으로 전환됐다. */
  userId: string;
  authorName: string;
  body: string;
  boothId?: string; // optional booth the post is about
  /** Attached photo / short clip (display-only, Cloudinary). */
  mediaUrl?: string;
  mediaType?: MediaType;
  mediaPublicId?: string;
  createdAt: string;
}

/** An abuse report against a community post (deduped per reporter session). */
export interface CommunityReport {
  id: string;
  postId: string;
  sessionId: string;
  reason?: string;
  createdAt: string;
}

/** Result of reporting a post. `ok` is false only when the post is missing. */
export interface ReportResult {
  ok: boolean;
  /** This session had already reported the post (idempotent). */
  already: boolean;
}

/**
 * Result of deleting a post. `deleted` is false when no row was removed
 * (wrong session / missing). When a deleted post had media attached, the
 * Cloudinary identifiers are returned so the caller can destroy the asset.
 */
export interface DeletePostResult {
  deleted: boolean;
  mediaPublicId?: string;
  mediaType?: MediaType;
}

// --- Derived / composite DTOs ---------------------------------------------

export interface ScoreBreakdown {
  interest: number;
  popularity: number;
  event: number;
}

export interface ScoredBooth {
  booth: BoothListItem;
  score: number;
  breakdown: ScoreBreakdown;
}

export interface BoothDetail {
  booth: Booth;
  category: Category;
  welcomeKit?: WelcomeKit;
  events: BoothEvent[];
  reviews: Review[];
  reviewSummary: { count: number };
}

export interface ExhibitionDetail {
  exhibition: Exhibition;
  halls: Hall[];
  categories: Category[];
}

// --- API envelope ----------------------------------------------------------

export type ApiErrorCode =
  | "VALIDATION"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNPROCESSABLE"
  /** 지도에 놓인 부스가 없어 방문객이 열 수 없는 박람회(2026-11-20, lib/exhibition/openable.ts). */
  | "NOT_OPEN"
  | "INTERNAL";

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  fields?: Record<string, string[]>;
}

export type ApiResult<T> = { data: T } | { error: ApiError };

export interface Paginated<T> {
  data: T[];
  nextCursor: string | null;
}

// --- 아티클(0070) -------------------------------------------------------------
// 브랜드 아티클 초안 → Ted 승인 → 공개 API. 설계: docs/decisions/2026-11-19_브랜드-아티클-초안-파이프라인.md

export const ARTICLE_KINDS = ["brand_intro", "fair_roundup"] as const;
/** brand_intro = 숨은 브랜드 하나 소개, fair_roundup = 박람회 참가 브랜드 모음. */
export type ArticleKind = (typeof ARTICLE_KINDS)[number];

export const ARTICLE_STATUSES = ["draft", "approved", "rejected"] as const;
/** draft → approved(공개 API에 나감) | rejected(그 주제는 다음 초안에서 뺀다). */
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

/**
 * 아티클이 기대는 출처 하나. 본문 문장은 이 id로만 사실을 가리킨다.
 * - profile_field: brand_profile_field 한 칸(확인된 상태만)
 * - exhibition: 행사 행(이름, 날짜, 장소)
 * - participation: 브랜드 × 행사 참가 사실
 * - booth: 부스 번호
 */
export interface ArticleSource {
  id: string;
  /**
   * photo: 브랜드 프로필 대표 사진 칸(사람이 허락 범위를 붙이고 확인한 것). text = 사진 경로 줄 목록.
   * permission: 그 박람회 회차의 사진 허락(brand_contact 또는 participant_permission, 허락 또는 일부 허락).
   */
  kind: "profile_field" | "exhibition" | "participation" | "booth" | "photo" | "permission";
  /** 사람이 읽는 이름. 예: "하치 공식 소개(공식 자료)" */
  label: string;
  /** 원래 출처(URL이나 연락 기록 설명). 칸의 sources 그대로. */
  origin: string[];
  /** 브랜드나 주최 측이 직접 쓴 글이면 true. 이 글은 고치지 않고 인용으로만 쓴다(§1, 11-09). */
  brandWritten?: boolean;
  /** 사실 원문. 인용과 사실 대조(gate)에 쓴다. */
  text: string;
}

/**
 * 아티클 사진 한 장. 허락 받은 사진만 들어온다(lib/articles/facts.ts permittedPhotos).
 * path는 앱 기준 경로("/…")나 https 주소. 화면은 그대로 img src로 쓴다.
 */
export interface ArticlePhoto {
  path: string;
  /** 대체 글(Roam이 쓴 라벨). */
  alt: string;
  /** 사진 표기. 예: "사진 하치 제공"(Figma UI 17 "사진 {브랜드} 제공") */
  credit: string;
  /** 사람이 붙인 허락 범위 원문(대표 사진 칸의 scope). */
  scope: string;
  /** 대표 사진 칸 출처 id(kind photo). */
  sourceId: string;
  /** 그 회차 사진 허락 출처 id(kind permission). */
  permissionId: string;
}

/**
 * 본문 한 덩어리. Figma 아티클 화면과 1:1로 맞추려고 다섯 가지만 둔다.
 * - text: Roam이 쓴 문단(해요체 게이트 대상)
 * - quote: 브랜드나 주최 측 원문 그대로
 * - photo, photo-group: 허락 받은 사진 한 장, 두세 장
 * - brand-card: 모음 글의 브랜드 한 곳(이름, 부스, 품목, 사진). 사진 없는 브랜드는 카드가 되지 않는다
 */
export type ArticleBlock =
  | { type: "text"; text: string; sourceIds: string[] }
  | { type: "quote"; text: string; sourceId: string; attribution: string }
  | { type: "photo"; photo: ArticlePhoto }
  | { type: "photo-group"; photos: ArticlePhoto[] }
  | {
      type: "brand-card";
      exhibitorId: string;
      name: string;
      boothCode?: string;
      items?: string[];
      /** 첫 장(카드 대표). 옛 행과 관리자 화면이 쓴다. */
      photo: ArticlePhoto;
      /**
       * 그 회차에 허락 받은 사진 전부(첫 장 = photo). 앱 M-A 사진 넘김(11-19). 2026-11-20 이전 행엔 없다 — 그땐 [photo].
       */
      photos?: ArticlePhoto[];
      /** 부스가 정해졌으면 그 부스 id. "브랜드 보기"가 부스 상세로 간다. */
      boothId?: string;
      /** Roam 한 줄(M-A). 카드 출처(sourceIds)에 있는 사실만, 해요체. 쓸 사실이 없으면 없다. */
      note?: string;
      sourceIds: string[];
    };

export interface ArticleGate {
  ok: boolean;
  /** 어떤 글쓴이가 만든 판본이 통과했나. */
  writer: string;
  issues: string[];
  /** 통과하지 못하고 버린 판본의 문제(예: LLM 판본 실패 → 틀 판본으로). */
  rejectedAttempts: { writer: string; issues: string[] }[];
  checkedAt: string;
  /**
   * 누가 만들게 했나. "schedule" = 점검의 주간 자동 편, "manual" = 관리자 "새 초안".
   * 0070엔 칸이 없어 gate jsonb에 둔다(마이그레이션 없이). 11-19 이전 행엔 없다(자동으로 본다).
   */
  origin?: "schedule" | "manual";
}

export interface Article {
  id: string;
  kind: ArticleKind;
  status: ArticleStatus;
  title: string;
  excerpt: string;
  /** 대표 사진. 없으면 저장하지 않는다(2026-11-19 Ted "아티클에 사진은 당연하게"). */
  hero: ArticlePhoto;
  body: ArticleBlock[];
  sources: ArticleSource[];
  gate: ArticleGate;
  /** 같은 주제를 두 번 내지 않는 열쇠. `brand:<exhibitorId>` | `fair:<exhibitionId>`. */
  subjectKey: string;
  exhibitorIds: string[];
  exhibitionIds: string[];
  /** 이 초안을 만든 날(KST, YYYY-MM-DD). 자동 편은 한 주에 한 편(`articles/schedule.ts`). */
  generatedFor: string;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ArticleInput = Omit<Article, "id" | "status" | "decidedBy" | "decidedAt" | "rejectReason" | "createdAt" | "updatedAt">;

// 운영 할 일(0079, 달력토끼). 설계 docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
export const OPS_TASK_SOURCES = ["auto", "manual", "slack"] as const;
export type OpsTaskSource = (typeof OPS_TASK_SOURCES)[number];
/**
 * proposed = 추천안에 올라 있지만 아직 확정 전(0081). 시각별 알림과 어드민 할 일 목록에 실리지 않는다.
 * [고른 것 확정]을 누르면 picked인 줄은 open이 되고, 뺀 줄은 지워진다.
 */
export type OpsTaskStatus = "proposed" | "open" | "done";

export interface OpsTask {
  id: string;
  title: string;
  /** 마감일, KST 'YYYY-MM-DD'. */
  dueOn: string;
  exhibitionId: string | null;
  assignee: string | null;
  status: OpsTaskStatus;
  /** 제안(proposed)일 때 넣을지 뺄지(0081). 확정된 줄은 늘 true. */
  picked: boolean;
  source: OpsTaskSource;
  /** auto일 때 추천 틀 열쇠(예: 'D-30'). */
  recipeKey: string | null;
  /** 이 할 일이 실린 추천안 메시지 ts와 그 안의 번호. */
  slackTs: string | null;
  slackNo: number | null;
  doneAt: string | null;
  doneBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpsTaskInput {
  title: string;
  dueOn: string;
  exhibitionId?: string | null;
  assignee?: string | null;
  source: OpsTaskSource;
  recipeKey?: string | null;
  slackTs?: string | null;
  slackNo?: number | null;
  /** 기본 open. 추천안 제안은 proposed(0081). */
  status?: "proposed" | "open";
  /** 제안일 때만 뜻이 있다. 기본 true. */
  picked?: boolean;
}

/** 고칠 수 있는 칸. 안 보낸 칸은 그대로 둔다. status를 done으로 바꾸면 doneAt과 doneBy가 붙고, open으로 되돌리면 지워진다. */
export interface OpsTaskPatch {
  title?: string;
  dueOn?: string;
  exhibitionId?: string | null;
  assignee?: string | null;
  status?: OpsTaskStatus;
  picked?: boolean;
  slackTs?: string | null;
  slackNo?: number | null;
}

// 할 일 틀과 박람회별 제안(0081). 설계 docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
export interface OpsTemplateStep {
  /** 같은 박람회에 같은 단계를 두 번 만들지 않는 열쇠(ops_task.recipe_key). 틀 안에서 겹치지 않는다. 화면에 보이지 않는다. */
  key: string;
  title: string;
  /** 기준일. start = 박람회 첫날(D-day), end = 마지막 날. */
  from: "start" | "end";
  /** 기준일에서 며칠(음수면 전). */
  offset: number;
  /** 기본 담당(12-22). 이 단계로 만든 할 일의 assignee가 된다. 이름(Ted, 문무)이나 슬랙 id. 없으면 비운다. */
  assignee?: string | null;
}

export interface OpsTemplate {
  id: string;
  name: string;
  steps: OpsTemplateStep[];
  /** 새 박람회 추천안이 처음 고르는 틀. 하나뿐이다. */
  isDefault: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface OpsTemplateInput {
  name: string;
  steps: OpsTemplateStep[];
  isDefault?: boolean;
  position?: number;
}

export type OpsFairPlanStatus = "proposed" | "confirmed";

/** 박람회 하나의 할 일 제안. 어느 틀을 골랐는지, 확정했는지, 슬랙 어느 메시지에 실렸는지. */
export interface OpsFairPlan {
  exhibitionId: string;
  /** 고른 틀. 틀이 지워지면 null. */
  templateId: string | null;
  status: OpsFairPlanStatus;
  /** 마감이 이미 지나 만들지 않은 단계 이름. 메시지에 "지난 단계 N건은 뺐어요"로 알린다. */
  skipped: string[];
  /** 추천안 메시지 ts. 없으면 아직 슬랙에 안 올렸다. */
  slackTs: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpsFairPlanPatch {
  templateId?: string | null;
  status?: OpsFairPlanStatus;
  skipped?: string[];
  slackTs?: string | null;
  confirmedBy?: string | null;
}

// ---------------------------------------------------------------------------
// 인스타 카드뉴스 편(0084). 설계 docs/decisions/2026-12-03_카드뉴스-편-관리.md
export const CARD_NEWS_STATUSES = ["planning", "making", "brand_review", "ready", "scheduled", "posted", "held"] as const;
export type CardNewsStatus = (typeof CARD_NEWS_STATUSES)[number];
/** needs_ted(0111): 처음 보는 답이라 Ted가 확답인지 정해야 한다. 확답이 아니라 승인과 허락 문 판정에서 막힌다. */
export const CARD_NEWS_CONFIRMS = ["not_sent", "sent", "confirmed", "revision", "waiting_photo", "needs_ted"] as const;
export type CardNewsConfirm = (typeof CARD_NEWS_CONFIRMS)[number];
/** 확답의 근거(0111, 2026-12-22 Ted 결정). brand_reply: 최종본에 "이상 없음"으로 읽히는 답, read_no_reply: 최종본을 읽고 답 없음, ted_decision: Ted가 정함. */
export const CARD_NEWS_CONFIRM_BASES = ["brand_reply", "read_no_reply", "ted_decision"] as const;
export type CardNewsConfirmBasis = (typeof CARD_NEWS_CONFIRM_BASES)[number];
/** 게시 알림을 보낸 곳(0111). */
export const CARD_NEWS_NOTIFY_VIA = ["dm", "email"] as const;
export type CardNewsNotifyVia = (typeof CARD_NEWS_NOTIFY_VIA)[number];
/** 편을 어떻게 올리나(0110). web_schedule: 인스타 웹 콘텐츠 예약, ig_publish: npm run ig:publish, app_manual: 인스타 앱에서 직접. */
export const CARD_NEWS_PUBLISH_VIA = ["web_schedule", "ig_publish", "app_manual"] as const;
export type CardNewsPublishVia = (typeof CARD_NEWS_PUBLISH_VIA)[number];

/** ig:publish가 마지막으로 읽은 내보내기 폴더의 장(0110). 미리보기와 다르면 미리보기가 옛 판이다. */
export interface CardNewsSlidesSeen {
  /** 장마다 sha256을 줄바꿈으로 이어 다시 잰 sha256(lib/card-news/bundle.ts). */
  sha256: string;
  count: number;
  at: string;
}

/** 편에 나오는 브랜드(출전) 하나와 확인 상태. */
export interface CardNewsEpisodeBrand {
  episodeId: string;
  participantId: string;
  /** 출전 표기 이름(exhibition_participant.display_name). 읽을 때 붙인다. 못 찾으면 빈 글자. */
  name: string;
  slideNo: number | null;
  confirm: CardNewsConfirm;
  /** 확답의 근거(0111). 확답이 아니거나 근거를 안 남긴 줄은 null, 0111 적용 전이면 없다. */
  confirmBasis?: CardNewsConfirmBasis | null;
  /** 게시 알림을 보낸 시각(0111). 안 보냈으면 null, 0111 적용 전이면 없다. */
  notifiedAt?: string | null;
  notifiedVia?: CardNewsNotifyVia | null;
  note: string | null;
  updatedAt: string;
}

export interface CardNewsEpisode {
  id: string;
  exhibitionId: string;
  no: number;
  title: string;
  status: CardNewsStatus;
  slideCount: number | null;
  plannedAt: string | null;
  /** 올릴 시각이 달력 자리용 임시값인가(0100, 편성표 제안에 날짜만 있을 때). 0100 적용 전이면 없다. */
  plannedTentative?: boolean;
  /** 올린 시각. 시각을 모르는 편은 비우고 note에 적는다. */
  postedAt: string | null;
  permalink: string | null;
  mediaId: string | null;
  exportDir: string | null;
  note: string | null;
  /** 게시 방법(0110). 정하지 않았으면 null, 0110 적용 전이면 없다. */
  publishVia?: CardNewsPublishVia | null;
  /** ig:publish가 마지막으로 읽은 폴더의 장(0110). 기록이 없으면 null, 0110 적용 전이면 없다. */
  slidesSeen?: CardNewsSlidesSeen | null;
  /** 게시 알림을 보내지 않는 편(0111, 브랜드 태그 없는 행사 안내편). 0111 적용 전이면 없다. */
  postNotifySkip?: boolean;
  /** 번호 순이 아니라 slideNo(없으면 뒤), 이름 순. */
  brands: CardNewsEpisodeBrand[];
  createdAt: string;
  updatedAt: string;
}

/** 봇과 워커의 실행 기록(0085 bot_heartbeat). 자동화 화면이 읽는다. */
export interface BotHeartbeat {
  id: string;
  bot: string;
  /** run = 한 번 돈 것, alive = 계속 도는 워커의 살아 있음 표시. */
  kind: "run" | "alive";
  ok: boolean;
  summary: string | null;
  error: string | null;
  host: string | null;
  startedAt: string | null;
  finishedAt: string;
  /** 돌 때의 자기 커밋(맥 워커만, 0093). 없거나 0093 적용 전이면 null. */
  commitSha?: string | null;
}

/** 개발 진행 PRD 항목 표에서 Ted가 미룬 항목(0093). */
export interface DevItemDeferral {
  itemKey: string;
  label: string | null;
  deferredBy: string | null;
  deferredAt: string;
}

/** 소식참새가 읽은 TestFlight 빌드(0093). */
export interface TestflightBuildRow {
  id: string;
  build: string;
  version: string | null;
  uploadedAt: string;
  recordedAt: string;
}

export type NewBotHeartbeat = Omit<BotHeartbeat, "id" | "finishedAt"> & { finishedAt?: string };

/** 편 고치기. 안 보낸 칸은 그대로 둔다. null은 비운다. */
export interface CardNewsEpisodePatch {
  title?: string;
  status?: CardNewsStatus;
  slideCount?: number | null;
  plannedAt?: string | null;
  plannedTentative?: boolean;
  postedAt?: string | null;
  permalink?: string | null;
  mediaId?: string | null;
  exportDir?: string | null;
  note?: string | null;
  publishVia?: CardNewsPublishVia | null;
  slidesSeen?: CardNewsSlidesSeen | null;
  postNotifySkip?: boolean;
}

export interface CardNewsBrandPatch {
  slideNo?: number | null;
  confirm?: CardNewsConfirm;
  confirmBasis?: CardNewsConfirmBasis | null;
  notifiedAt?: string | null;
  notifiedVia?: CardNewsNotifyVia | null;
  note?: string | null;
}

// ---------------------------------------------------------------------------
// 취향 태그(0083). 기획 Roam-design docs/product/2026-12-02_취향-태그-시스템-PRD.md.
// 태그 데이터베이스 원천은 Roam-design taxonomy/*.json이고 taxonomy_tag는 그 사본이다.
// ---------------------------------------------------------------------------

/** what = 무엇(Google 분류 뼈대), form = 어떻게 생겼나(AAT 뼈대, 여섯 갈래). */
export const TAXONOMY_AXES = ["what", "form"] as const;
export type TaxonomyAxis = (typeof TAXONOMY_AXES)[number];
export const TAXONOMY_FACETS = ["style", "material", "color", "motif", "technique", "mood"] as const;
export type TaxonomyFacet = (typeof TAXONOMY_FACETS)[number];
export const TAXONOMY_SOURCES = ["google", "aat", "roam"] as const;
export type TaxonomySource = (typeof TAXONOMY_SOURCES)[number];

export interface TaxonomyTag {
  id: string;
  axis: TaxonomyAxis;
  /** form 축에만 있다. */
  facet: TaxonomyFacet | null;
  parentId: string | null;
  nameKo: string | null;
  nameEn: string | null;
  synonymsKo: string[];
  source: TaxonomySource;
  sourceId: string | null;
  /** 뿌리가 1, 자식은 부모 + 1(Roam-design #73 그대로). */
  depth: number;
  /** false면 나무에는 있지만 붙일 수 없다(AAT 계층 뿌리, <...> 안내 용어). 검색과 바꾸기에서 뺀다. */
  selectable: boolean;
  /** 더 쓰지 않는 태그면 대체 태그 id. 태그는 지우지 않는다. */
  deprecatedBy: string | null;
  /** 이 행을 넣은 taxonomy 버전. */
  version: string;
}

/**
 * 태그의 근거: 공식 소개 인용 구절, 허락받은 사진, 주최 측 분류(PRD 4절 1 재료).
 * organizer_category는 브랜드 태그에만 붙는다. value = 주최 측이 정한 분류 이름(예: "새해 도서전").
 */
export type TagEvidence =
  | { kind: "quote"; text: string }
  | { kind: "photo"; assetId: string }
  | { kind: "organizer_category"; value: string };
export const TAG_EVIDENCE_KINDS = ["quote", "photo", "organizer_category"] as const;

/** auto = 자동 태깅이 냈다, human = 사람이 골랐다. 사람이 검토한 결과는 verdict에 남는다. */
export const TAG_ORIGINS = ["auto", "human"] as const;
export type TagOrigin = (typeof TAG_ORIGINS)[number];
export const TAG_VERDICTS = ["pending", "correct", "wrong", "replaced"] as const;
export type TagVerdict = (typeof TAG_VERDICTS)[number];

interface TagAssignmentBase {
  id: string;
  exhibitorId: string;
  tagId: string;
  /** 자동 태깅의 확신(0~1). 사람이 고른 태그는 null. */
  confidence: number | null;
  evidence: TagEvidence[];
  source: TagOrigin;
  verdict: TagVerdict;
  /** verdict=replaced일 때 사람이 대신 고른 태그. */
  replacementTagId: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  taxonomyVersion: string | null;
  createdAt: string;
  updatedAt: string;
}

export type BrandTag = TagAssignmentBase;

/** 사진 한 장의 태그. assetId = 사진 주소(brand_profile_field photos 값). */
export interface AssetTag extends TagAssignmentBase {
  assetId: string;
}

export const TAG_CANDIDATE_STATUSES = ["pending", "accepted", "rejected", "merged"] as const;
export type TagCandidateStatus = (typeof TAG_CANDIDATE_STATUSES)[number];

/** 자동 태깅이 낸, 데이터베이스에 없는 태그. accepted는 "Roam-design taxonomy에 더한다"는 결정이다. */
export interface TagCandidate {
  id: string;
  label: string;
  axis: TaxonomyAxis | null;
  facet: TaxonomyFacet | null;
  parentId: string | null;
  exhibitorId: string | null;
  assetId: string | null;
  confidence: number | null;
  evidence: TagEvidence[];
  status: TagCandidateStatus;
  mergedInto: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TagReviewTarget = "brand_tag" | "asset_tag" | "tag_candidate";

/** 검토 기록 한 줄(덧붙이기만). "아님"도 지우지 않고 여기와 verdict에 남는다. */
export interface TagReviewLog {
  id: string;
  targetKind: TagReviewTarget;
  targetId: string;
  exhibitorId: string | null;
  tagId: string | null;
  /** reset = 다시 눌러 처음(안 봄)으로 되돌림. */
  verdict: "correct" | "wrong" | "replaced" | "reset" | "accepted" | "rejected" | "merged";
  replacementTagId: string | null;
  priorVerdict: string | null;
  priorSource: string | null;
  priorConfidence: number | null;
  actor: string | null;
  createdAt: string;
}

/**
 * 태그 하나에 대한 사람의 판단: 맞음, 아님, 다른 태그 고르기, 처음으로(검토 화면 B안 칩 세 번째 누름).
 * replace는 줄을 새로 만들지 않고 그 줄의 replacementTagId가 실제로 붙는 태그가 된다.
 */
export type TagVerdictInput =
  | { verdict: "pending" }
  | { verdict: "correct" }
  | { verdict: "wrong" }
  | { verdict: "replace"; tagId: string };

/** 후보 처리: 넣기, 버리기, 기존 태그로 합치기. */
export type TagCandidateResolution =
  | { action: "accept" }
  | { action: "reject" }
  | { action: "merge"; tagId: string };

/** 자동 태깅 결과 한 묶음(맥 워커가 넣는다). */
export interface AutoTagBatch {
  taxonomyVersion: string | null;
  brandTags: { exhibitorId: string; tagId: string; confidence: number; evidence: TagEvidence[] }[];
  assetTags: { exhibitorId: string; assetId: string; tagId: string; confidence: number; evidence: TagEvidence[] }[];
  candidates: {
    label: string;
    axis?: TaxonomyAxis | null;
    facet?: TaxonomyFacet | null;
    parentId?: string | null;
    exhibitorId?: string | null;
    assetId?: string | null;
    confidence?: number | null;
    evidence: TagEvidence[];
  }[];
}

/** 검토 큐의 브랜드 한 줄. */
export interface TagReviewQueueItem {
  exhibitorId: string;
  /** 이 박람회 표기 이름. */
  name: string;
  /** 사람이 아직 안 본 브랜드 태그 수. */
  pendingTags: number;
  /** 그중 확신이 낮은 수(lib/tags/review.ts LOW_CONFIDENCE 미만). */
  lowConfidenceTags: number;
  pendingAssetTags: number;
  pendingCandidates: number;
  /** 안 본 태그 중 가장 낮은 확신. */
  minConfidence: number | null;
  /** 확신 낮은 태그나 후보가 있어 사람이 꼭 봐야 하는 브랜드. */
  needsReview: boolean;
  /** 이 브랜드의 브랜드 태그 전체 수(본 것 포함). */
  totalTags: number;
  /** 안 본 브랜드 태그와 사진 태그가 없다. */
  done: boolean;
}

export interface TagReviewQueue {
  exhibitionId: string;
  items: TagReviewQueueItem[];
  /** 안 본 것이 남은 브랜드 수. */
  remaining: number;
  /** 오늘(한국 날짜) 이 박람회 브랜드에서 사람이 판단한 태그 수(지금 판단이 남은 줄). */
  reviewedToday: number;
  /** 그중 다른 태그로 바꾼 수. */
  replacedToday: number;
}

export type BrandTagWithTag = BrandTag & { tag: TaxonomyTag | null; replacementTag: TaxonomyTag | null };
export type AssetTagWithTag = AssetTag & { tag: TaxonomyTag | null; replacementTag: TaxonomyTag | null };

/** 브랜드 하나의 태그와 근거(검토 화면 하나). */
export interface BrandTagDetail {
  exhibitor: { id: string; name: string };
  /** exhibitionId를 줬을 때 그 박람회 참가(표기 이름, 부스 번호). 참가가 없으면 null. */
  participation: { participantId: string; exhibitionId: string; displayName: string; boothCodes: string[] } | null;
  brandTags: BrandTagWithTag[];
  assetTags: AssetTagWithTag[];
  candidates: TagCandidate[];
  /** 붙은 태그와 바꾼 태그의 조상 이름(맨 위부터, 자기 포함). 예: ["문구", "종이 제품", "메모패드"]. */
  paths: Record<string, string[]>;
}

// ─── 영업 건(0087)과 관리자 역할 표(0089), 2026-12-08 PRD 인터뷰 13 ─────────────

export type SalesDealStage = "contact" | "first-talk" | "one-pager" | "terms" | "quote" | "production" | "report";
export type SalesDealStatus = "open" | "won" | "lost" | "paused";
export type SalesDealKind = "brand" | "organizer";
export type SalesDealProduct = "brand-article" | "sns-extension" | "fair-package" | "organizer-guide";
export type SalesDealTier = "pilot" | "paid";

export interface SalesDeal {
  id: string;
  exhibitorId: string | null;
  counterpart: string;
  kind: SalesDealKind;
  product: SalesDealProduct;
  tier: SalesDealTier;
  exhibitionId: string | null;
  stage: SalesDealStage;
  stageEnteredAt: string;
  status: SalesDealStatus;
  lostReason: string | null;
  disclosureCheckedAt: string | null;
  quotedKrw: number | null;
  /** 사람이 적은 다음 할 날(KST 'YYYY-MM-DD'). 비면 단계 기한으로 센다. */
  nextDueOn: string | null;
  note: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalesDealInput {
  exhibitorId: string | null;
  counterpart: string;
  kind: SalesDealKind;
  product: SalesDealProduct;
  tier: SalesDealTier;
  exhibitionId: string | null;
  nextDueOn: string | null;
  note: string | null;
}

/** 영업 건에서 고칠 수 있는 칸(단계 옮김, 상태, 표시 문구 확인). 보낸 칸만 바뀐다. */
export interface SalesDealPatch {
  stage?: SalesDealStage;
  stageEnteredAt?: string;
  status?: SalesDealStatus;
  lostReason?: string | null;
  disclosureCheckedAt?: string | null;
}

export type SalesPaymentKind = "advance" | "balance" | "other";

export interface SalesDealPayment {
  id: string;
  dealId: string;
  kind: SalesPaymentKind;
  amountKrw: number;
  receivedOn: string;
  withholdingReceiptOn: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface SalesDealPaymentInput {
  dealId: string;
  kind: SalesPaymentKind;
  amountKrw: number;
  receivedOn: string;
  withholdingReceiptOn: string | null;
  note: string | null;
}

export type AdminRoleKey = "approver" | "member" | "proxy";
export type AdminPermissionKey = "read" | "edit" | "approve" | "destructive" | "manage-roles";

export interface AdminRoleRow {
  email: string;
  role: AdminRoleKey;
  updatedBy: string | null;
  updatedAt: string;
}

export interface AdminPermissionOverride {
  email: string;
  permission: AdminPermissionKey;
  allow: boolean;
  setBy: string | null;
  setAt: string;
}
