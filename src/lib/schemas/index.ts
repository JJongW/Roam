import { z } from "zod";
import {
  AGE_GROUPS,
  ANALYTICS_TYPES,
  BOOKMARK_TARGETS,
  BRAND_CONTACT_CHANNELS,
  BRAND_CONTACT_LOG_DIRECTIONS,
  BRAND_CONTACT_LOG_KINDS,
  BRAND_CONTACT_STATUSES,
  BOOTH_INTERESTS,
  BOOTH_VERDICTS,
  CARD_NEWS_CONFIRM_BASES,
  COMPANION_TYPES,
  MOVEMENT_PREFERENCES,
  ROUTE_STATUSES,
  VISIT_PURPOSES,
  TAG_CANDIDATE_STATUSES,
  TAXONOMY_AXES,
  TAXONOMY_FACETS,
} from "@/lib/types";
import {
  SURVEY_COMMENT_MAX,
  SURVEY_QUESTIONS,
} from "@/lib/survey/questions";
import { CONTACT_CHECKLIST_KEYS, PHOTO_SCOPES } from "@/lib/brands/contact";
import { ADMIN_SETTABLE_STATUSES } from "@/lib/brands/profile";

export const visitPurposeSchema = z.enum(VISIT_PURPOSES);
export const movementSchema = z.enum(MOVEMENT_PREFERENCES);
export const companionSchema = z.enum(COMPANION_TYPES);

export const userPreferenceInputSchema = z.object({
  visitPurposes: z
    .array(visitPurposeSchema)
    .min(1, "방문 목적을 1개 이상 선택해 주세요")
    .max(VISIT_PURPOSES.length),
  interests: z
    .array(z.string())
    .min(1, "관심사를 1개 이상 선택해 주세요")
    .max(12),
  // The onboarding now only asks interests · age · purpose; pace/companion are
  // no longer prompted, so they fall back to sensible defaults here.
  availableMinutes: z.number().int().min(30).max(600).default(180),
  movementPreference: movementSchema.default("balanced"),
  companionType: companionSchema.default("alone"),
  /** Visitor age group (optional; collected in onboarding for future tuning). */
  age: z.enum(AGE_GROUPS).optional(),
  /** Keywords picked under interests — extra context (optional). */
  keywords: z.array(z.string()).max(40).optional(),
});
export type UserPreferenceInput = z.infer<typeof userPreferenceInputSchema>;

export const createSessionSchema = z.object({
  exhibitionId: z.string().min(1),
});

export const recommendationInputSchema = z.object({
  exhibitionSlug: z.string().min(1),
  preference: userPreferenceInputSchema,
});
export type RecommendationInput = z.infer<typeof recommendationInputSchema>;

export const routeInputSchema = z.object({
  exhibitionSlug: z.string().min(1),
  preference: userPreferenceInputSchema,
  startBoothId: z.string().optional(),
});
export type RouteInput = z.infer<typeof routeInputSchema>;

export const routePatchSchema = z.object({
  currentBoothId: z.string().optional(),
  visitedBoothIds: z.array(z.string()).optional(),
  status: z.enum(ROUTE_STATUSES).optional(),
  deviated: z.boolean().optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  // 관람 중 실경과 시간(분). 주면 Planner가 남은 시간·피로로 재계획한다.
  elapsedMinutes: z.number().min(0).optional(),
  // manual route editing (add/remove booth → reordered set)
  boothIds: z.array(z.string()).optional(),
  estimatedMinutes: z.number().optional(),
  legs: z
    .array(
      z.object({
        from: z.string(),
        to: z.string(),
        minutes: z.number(),
        distance: z.number(),
      }),
    )
    .optional(),
});
export type RoutePatch = z.infer<typeof routePatchSchema>;

const routeLegSchema = z.object({
  from: z.string(),
  to: z.string(),
  minutes: z.number(),
  distance: z.number(),
});

/** Save the current route under a name (private; no login required). */
export const routeSaveSchema = z.object({
  exhibitionId: z.string().min(1),
  title: z.string().trim().min(1, "이름을 입력해 주세요").max(60),
  boothIds: z.array(z.string()).min(1, "담은 부스가 없어요"),
  estimatedMinutes: z.number().nonnegative().default(0),
  legs: z.array(routeLegSchema).default([]),
});
export type RouteSaveInput = z.infer<typeof routeSaveSchema>;

export const reviewInputSchema = z.object({
  comment: z.string().min(2, "내용을 입력해 주세요").max(500),
  authorName: z.string().min(1).max(30).default("익명"),
});
export type ReviewInput = z.infer<typeof reviewInputSchema>;

export const welcomeKitInputSchema = z.object({
  enabled: z.boolean(),
  name: z.string().min(1).max(60),
  description: z.string().max(300).default(""),
  imageUrl: z.string().url().optional(),
  remainingCount: z.number().int().min(0).max(99999),
});
export type WelcomeKitInput = z.infer<typeof welcomeKitInputSchema>;

export const bookmarkInputSchema = z.object({
  targetType: z.enum(BOOKMARK_TARGETS),
  targetId: z.string().min(1),
});
export type BookmarkInput = z.infer<typeof bookmarkInputSchema>;

/** 표지 사진 주소. 같은 배포본 안의 파일(`/hometabledeco-2026-cover.webp`)은 `/` 경로로,
 *  바깥 사진은 https 주소로 받는다. `.url()`만 쓰면 public 폴더의 사진을 어드민에서 못 넣는다. */
export const imageRefSchema = z
  .string()
  .trim()
  .refine(
    (s) => /^\/[^\s]+$/.test(s) || /^https:\/\/[^\s]+$/.test(s),
    "/로 시작하는 경로나 https 주소를 적어 주세요",
  );

/** 전시 필드 — default 없음. 부분 수정(exhibitionPatchInputSchema)이 이걸 쓴다. */
const exhibitionFields = z.object({
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9-]+$/, "소문자, 숫자, 하이픈만 쓸 수 있어요"),
  name: z.string().min(2).max(120),
  venue: z.string().min(1).max(120),
  description: z.string().max(2000),
  startDate: z.string(),
  endDate: z.string(),
  coverImageUrl: imageRefSchema.optional(),
  mapImageUrl: z.string().url().optional(),
  mapWidth: z.number().int().min(100).max(10000),
  mapHeight: z.number().int().min(100).max(10000),
  tips: z
    .object({
      transportation: z.string().optional(),
      parking: z.string().optional(),
      ticket: z.string().optional(),
      guide: z.string().optional(),
    }),
});
export const exhibitionInputSchema = exhibitionFields.extend({
  description: exhibitionFields.shape.description.default(""),
  mapWidth: exhibitionFields.shape.mapWidth.default(1000),
  mapHeight: exhibitionFields.shape.mapHeight.default(700),
  tips: exhibitionFields.shape.tips.default({}),
});
/** 부분 수정. `.partial()`은 default를 안 막아서(zod 4) 안 보낸 키가 기본값으로
 *  생긴다 — 커버만 바꿔도 설명이 지워지고 지도 크기가 1000×700으로 덮였다. */
export const exhibitionPatchInputSchema = exhibitionFields.partial();
export type ExhibitionInput = z.infer<typeof exhibitionInputSchema>;

/** 부스 필드 — default 없음. 부분 수정(boothPatchInputSchema)이 이걸 쓴다. */
const boothFields = z.object({
  exhibitionId: z.string().min(1),
  hallId: z.string().min(1),
  categoryId: z.string().min(1),
  code: z.string().max(20).optional(),
  /** facility(라운지·센터·스테이지)는 지도에 있지만 참가사가 아니라 추천·스와이프·
   *  스크린샷 매칭에서 빠진다. 인입이 이걸 못 넣으면 시설 부스가 전부 참가사로
   *  들어가 피드를 오염시킨다. */
  kind: z.enum(["exhibitor", "facility"]).optional(),
  name: z.string().min(1).max(120),
  company: z.string().min(1).max(120),
  description: z.string().max(300),
  longDescription: z.string().max(4000),
  images: z.array(z.string()),
  logoUrl: z.string().optional(),
  instagramUrl: z.string().url().optional(),
  websiteUrl: z.string().url().optional(),
  tags: z.array(z.string()),
  /** 공동입점·정식명 등 같은 부스를 가리키는 다른 이름. default 없음 —
   *  부분 수정에서 안 보낸 키가 빈 배열로 둔갑하면 기존 별칭이 지워진다. */
  aliases: z.array(z.string()).optional(),
  x: z.number(),
  y: z.number(),
  popularity: z.number().int().min(0).max(100),
});
export const boothInputSchema = boothFields.extend({
  description: boothFields.shape.description.default(""),
  longDescription: boothFields.shape.longDescription.default(""),
  images: boothFields.shape.images.default([]),
  tags: boothFields.shape.tags.default([]),
  popularity: boothFields.shape.popularity.default(50),
});
export type BoothInput = z.infer<typeof boothInputSchema>;

export const boothEnrichmentAuthorInputSchema = z.object({
  summary: z.string().max(300).default(""),
  /** 로미식 한 줄 해석. CLAUDE.md가 "가장 중요 4"로 꼽는 해석 필드이고, 근거
   *  카드의 사실 절이 summary보다 먼저 읽는 값인데 저작 경로가 없었다. */
  roamInterpretation: z.string().max(300).optional(),
  /** 출처(인스타·공식 웹). 신뢰 표시와 재확인의 근거.
   *  두 필드는 optional이다 — 키가 없으면 upsert 페이로드에서 빠지고 컬럼은
   *  그대로 남는다. default("")로 두면 이 필드를 안 보내는 기존 화면
   *  (booth-manager)이 저장할 때마다 남의 로미 한 줄을 null로 지운다. */
  sourceUrl: z.string().max(500).optional(),
  valueTags: z
    .array(z.object({ slug: z.string(), strength: z.number().min(0).max(1) }))
    .default([]),
  recommendationReasons: z.record(z.string(), z.string()).default({}),
  thingsToDo: z.array(z.string()).default([]),
  timing: z.array(z.string()).default([]),
  memoryHooks: z.array(z.string()).default([]),
});
export type BoothEnrichmentAuthorInput = z.infer<
  typeof boothEnrichmentAuthorInputSchema
>;

/**
 * 부분 수정용 — **default가 하나도 없다.**
 *
 * `boothEnrichmentAuthorInputSchema.partial()`을 쓰면 안 된다. Zod의 partial()은
 * optional로 감싸기만 하고 default()를 막지 않아서, 클라이언트가 안 보낸 필드가
 * 빈 값으로 채워져 들어온다. 2026-09-06에 초안 승인이 그 경로로 운영 부스의
 * summary를 지웠다. 안 보낸 필드는 키 자체가 없어야 쓰기 경로가 안 건드린다.
 */
export const boothEnrichmentPatchSchema = z.object({
  summary: z.string().max(300).optional(),
  roamInterpretation: z.string().max(300).optional(),
  sourceUrl: z.string().max(500).optional(),
  valueTags: z
    .array(z.object({ slug: z.string(), strength: z.number().min(0).max(1) }))
    .optional(),
  recommendationReasons: z.record(z.string(), z.string()).optional(),
  thingsToDo: z.array(z.string()).optional(),
  timing: z.array(z.string()).optional(),
  memoryHooks: z.array(z.string()).optional(),
});
export type BoothEnrichmentPatch = z.infer<typeof boothEnrichmentPatchSchema>;

/** 부분 수정. boothInputSchema.partial()로 만들면 안 된다 — zod 4에서 `.partial()`은
 *  default()를 안 막아서 안 보낸 키가 빈 값으로 생긴다. {aliases: []}만 보내도
 *  description·images·tags가 지워진다(2026-10-01). 그래서 default 없는 boothFields에서. */
export const boothPatchInputSchema = boothFields.partial().extend({
  // 저작 칸도 default 없는 패치 스키마로 — author 스키마는 default("")·default([])라,
  // 로미 한 줄만 고쳐도 요약·가치·근거·할 일이 빈 값으로 덮였다(2026-10-02, 보내기 전 발견).
  enrichment: boothEnrichmentPatchSchema.optional(),
});

const eventFields = z.object({
  boothId: z.string().min(1),
  title: z.string().min(1).max(140),
  description: z.string().max(1000),
  startTime: z.string(),
  endTime: z.string(),
  rewardInfo: z.string().max(300).optional(),
  capacity: z.number().int().min(0).max(100000).optional(),
});
export const eventInputSchema = eventFields.extend({
  description: eventFields.shape.description.default(""),
});
/** 부분 수정 — default 없는 eventFields에서. `.partial()`은 default를 안 막는다(zod 4). */
export const eventPatchInputSchema = eventFields.partial();
export type EventInput = z.infer<typeof eventInputSchema>;

export const analyticsEventInputSchema = z.object({
  type: z.enum(ANALYTICS_TYPES),
  boothId: z.string().optional(),
  exhibitionId: z.string().optional(),
  exhibitionSlug: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type AnalyticsEventInput = z.infer<typeof analyticsEventInputSchema>;

/** 앱 이벤트 속성 값 — 짧은 원시값과 그 배열만. 글 원문은 서버가 길이로 한 번 더 자른다. */
const appEventPropValue = z.union([
  z.string().max(200),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(100), z.number()])).max(50),
]);

/** iOS가 묶어 보내는 이름 붙은 이벤트 하나(화면 설계서 E 2-3, 2-4). */
export const appEventSchema = z.object({
  /** 기기에서 만든 uuid. 같은 id가 다시 오면 무시한다(재전송 중복 제거). */
  eventId: z.string().uuid(),
  /** snake_case 이름. 목록은 E 2-4가 원본이다. */
  name: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  /** 기기에서 일어난 시각. */
  clientTs: z.string().datetime({ offset: true }),
  /** Figma UI v1 화면 id, 예 "UI 3-01". */
  screenId: z.string().max(32).optional(),
  /** 박람회 맥락이 있으면 slug로. id를 받지 않는다(FK 검사 없이 넣지 않으려고). */
  exhibitionSlug: z.string().max(100).optional(),
  boothId: z.string().max(100).optional(),
  props: z.record(z.string().max(40), appEventPropValue).optional(),
});
export type AppEventInput = z.infer<typeof appEventSchema>;

export const appEventBatchSchema = z.object({
  platform: z.enum(["ios", "android", "web"]),
  appVersion: z.string().max(32).optional(),
  /** 설치 단위 무작위 id(uuid). 광고 식별자 아님. 로그인해도 같이 보낸다. */
  anonId: z.string().uuid(),
  /** 앱이 만든 세션 id. */
  sessionId: z.string().max(64).optional(),
  events: z.array(appEventSchema).min(1).max(100),
});
export type AppEventBatchInput = z.infer<typeof appEventBatchSchema>;

/** 웹의 옛 모양(데모 토큰). 저장하지 않는다 — FCM 키가 없어 웹 푸시는 꺼져 있다. */
export const pushSubscribeSchema = z.object({ token: z.string().min(1) });

/** iOS APNs 기기 토큰(0067). 로그인 전이면 anonId가 있어야 한다(라우트가 확인). */
export const pushDeviceSchema = z.object({
  platform: z.literal("ios"),
  /** APNs 기기 토큰(16진수). 지금은 32바이트(64자)지만 길이는 바뀔 수 있다고 Apple이 말한다. */
  token: z.string().regex(/^[0-9a-fA-F]{32,400}$/),
  environment: z.enum(["sandbox", "production"]),
  anonId: z.string().uuid().optional(),
  appVersion: z.string().max(32).optional(),
});
export type PushDeviceInput = z.infer<typeof pushDeviceSchema>;

/** 로그인 직후 기기에 먼저 남긴 브랜드 하트를 한 번에 올린다. 합집합이다(빼지 않는다). */
export const brandHeartSyncSchema = z.object({
  exhibitorIds: z.array(z.string().min(1).max(100)).min(1).max(500),
});

/** 알림함 읽음 표시(0071). ids 또는 all. */
export const notificationReadSchema = z.union([
  z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
]);

/**
 * 알림 켜고 끄기(0071, 0103). iOS 설정 토글(PushPref)과 같은 이름. 보낸 키만 바꾼다(옛 앱은 brand_appear만 보낸다).
 * 서버가 아는 것: brand_appear(브랜드 알림), new_article(새 글 알림, 2026-12-10).
 */
export const notificationPrefsSchema = z
  .object({
    brand_appear: z.boolean().optional(),
    new_article: z.boolean().optional(),
  })
  .refine((v) => v.brand_appear !== undefined || v.new_article !== undefined, {
    message: "brand_appear나 new_article 중 하나는 보내 주세요",
  });

export const pushUnsubscribeSchema = z.object({ token: z.string().min(1).max(400) });

export const loginSchema = z.object({
  nickname: z
    .string()
    .trim()
    .min(2, "닉네임은 2자 이상이어야 해요")
    .max(20, "닉네임은 20자 이하여야 해요")
    .regex(/^[\w가-힣][\w가-힣 ]*$/, "사용할 수 없는 문자가 있어요"),
});
export type LoginInput = z.infer<typeof loginSchema>;

// iOS가 Supabase Auth(signInWithIdToken)로 이미 로그인을 마친 뒤, 그 세션의
// access token(Authorization 헤더)으로 app_user 프로필을 연결하는 요청 바디.
// identityToken을 우리가 직접 검증하던 옛 방식(apple/native)은 제거됨 — Supabase가
// 그 검증을 대신한다.
export const appleLinkProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(100).optional(),
  /** ASAuthorizationAppleIDCredential.authorizationCode(5분, 한 번만). 있으면 서버가 refresh token으로
   *  바꿔 apple_credential(0105)에 둔다 — 계정 삭제 때 Apple 토큰 철회(심사 지침 5.1.1(v))용. */
  authorizationCode: z.string().trim().min(1).max(4096).optional(),
});
export type AppleLinkProfileInput = z.infer<typeof appleLinkProfileSchema>;

/** DELETE /api/me 본문(없어도 된다). Apple 계정이면 iOS가 삭제 직전에 다시 받은 authorizationCode. */
export const meDeleteSchema = z.object({
  appleAuthorizationCode: z.string().trim().min(1).max(4096).optional(),
});
export type MeDeleteInput = z.infer<typeof meDeleteSchema>;

export const googleNativeLoginSchema = z.object({
  idToken: z.string().min(1),
});
export type GoogleNativeLoginInput = z.infer<typeof googleNativeLoginSchema>;

export const boothNoteInputSchema = z.object({
  // interest·verdict 둘 다 계정에 남는다. 둘은 직교라 한 요청이 둘 다 보낼 수도,
  // 하나만 보낼 수도 있다(호출부가 바뀐 필드만 채워 보낸다) — 나머지는 undefined로
  // 두면 서버가 그 필드를 안 건드린다.
  interest: z.enum(BOOTH_INTERESTS).nullish(),
  verdict: z.enum(BOOTH_VERDICTS).nullish(),
  /** 하트 하나(2026-11-07). 보내면 interest보다 우선한다. true면 옛 interest를
   *  must로(이미 must·curious면 그대로), false면 비운다 — 옛 클라이언트가 계속 읽게. */
  heart: z.boolean().optional(),
  /** 다녀왔어요(2026-11-17 결정, 평가와 따로). true면 방문 시각을 남기고(이미 있으면
   *  그대로), false면 방문과 평가를 같이 지운다. 안 보내면 건드리지 않는다. */
  visited: z.boolean().optional(),
  memo: z.string().max(300).optional(),
  /** Personal photos (Cloudinary URLs). Capped to keep notes lightweight. */
  photos: z.array(z.string().url()).max(4).optional(),
});
export type BoothNoteInput = z.infer<typeof boothNoteInputSchema>;

export const routePublishSchema = z.object({
  title: z.string().trim().min(1, "동선 이름을 입력해 주세요").max(60),
  isPublic: z.boolean().default(true),
});
export type RoutePublishInput = z.infer<typeof routePublishSchema>;

export const communityPostInputSchema = z
  .object({
    body: z.string().max(500).default(""),
    authorName: z.string().min(1).max(30).default("익명"),
    boothId: z.string().optional(),
    mediaUrl: z.string().url().optional(),
    mediaType: z.enum(["image", "video"]).optional(),
    mediaPublicId: z.string().optional(),
  })
  // A post needs text or media (a photo-only "짤" is fine).
  .refine((d) => d.body.trim().length > 0 || Boolean(d.mediaUrl), {
    message: "내용이나 사진을 추가해 주세요",
    path: ["body"],
  });
export type CommunityPostInput = z.infer<typeof communityPostInputSchema>;

export const reportInputSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
export type ReportInput = z.infer<typeof reportInputSchema>;

export const errorReportSchema = z.object({
  message: z.string().min(1).max(2000),
  stack: z.string().max(8000).optional(),
  path: z.string().max(500).optional(),
  digest: z.string().max(200).optional(),
  userAgent: z.string().max(300).optional(),
  context: z
    .record(z.string(), z.unknown())
    .optional()
    .refine((v) => !v || JSON.stringify(v).length <= 4000, {
      message: "context가 너무 커요",
    }),
});
export type ErrorReportInput = z.infer<typeof errorReportSchema>;

/**
 * 공개 설문 응답. 질문·보기는 `SURVEY_QUESTIONS`가 정한다 — 모르는 질문 key, 보기에
 * 없는 값, 한도를 넘는 다중 선택은 400. 질문은 전부 필수, 자유 의견만 선택이다.
 */
export const surveyResponseInputSchema = z
  .object({
    answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
    comment: z.string().trim().max(SURVEY_COMMENT_MAX).optional(),
    /** 페이지를 연 뒤 제출까지(ms). 탭을 열어 두고 하루 뒤에 낸 것까지 받되, 그 위는 버린다. */
    durationMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
  })
  .superRefine((input, ctx) => {
    const known = new Set(SURVEY_QUESTIONS.map((q) => q.key));
    for (const key of Object.keys(input.answers)) {
      if (!known.has(key))
        ctx.addIssue({ code: "custom", path: ["answers", key], message: "없는 질문이에요" });
    }
    for (const q of SURVEY_QUESTIONS) {
      const v = input.answers[q.key];
      const allowed = new Set(q.options.map((o) => o.value));
      const picked = Array.isArray(v) ? v : v == null ? [] : [v];
      if (picked.length === 0 || (!q.multi && Array.isArray(v))) {
        ctx.addIssue({ code: "custom", path: ["answers", q.key], message: "답을 골라 주세요" });
        continue;
      }
      if (q.max && picked.length > q.max)
        ctx.addIssue({ code: "custom", path: ["answers", q.key], message: `${q.max}개까지 고를 수 있어요` });
      if (new Set(picked).size !== picked.length || picked.some((p) => !allowed.has(p)))
        ctx.addIssue({ code: "custom", path: ["answers", q.key], message: "보기에 없는 값이에요" });
    }
  });
export type SurveyResponseInput = z.infer<typeof surveyResponseInputSchema>;

// --- 브랜드 컨택(0061) -------------------------------------------------------
// ⚠️ 부분 수정이라 default()를 쓰지 않는다 — `.partial()`이 default를 못 막아 안 보낸
// 키가 빈 값으로 생긴다(CLAUDE.md "없음과 비어 있음"). 보낸 키만 바뀐다.
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

export const brandContactPatchSchema = z
  .object({
    status: z.enum(BRAND_CONTACT_STATUSES),
    channel: z.enum(BRAND_CONTACT_CHANNELS).nullable(),
    handle: nullableText(200),
    sentAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD로 적어 주세요")
      .nullable(),
    reply: nullableText(1000),
    allowedUse: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[a-z0-9-]{1,40}$/, "영문 소문자, 숫자, -만 써요"),
      )
      .max(20),
    photoSource: nullableText(1000),
    textSource: nullableText(1000),
    notes: nullableText(4000),
    /** 켜고 끌 항목만 보낸다. 완료 시각은 서버가 찍는다. */
    checklist: z.partialRecord(z.enum(CONTACT_CHECKLIST_KEYS), z.boolean()),
  })
  .partial()
  .strict();
export type BrandContactPatch = z.infer<typeof brandContactPatchSchema>;

export const brandContactLogInputSchema = z
  .object({
    direction: z.enum(BRAND_CONTACT_LOG_DIRECTIONS),
    kind: z.enum(BRAND_CONTACT_LOG_KINDS),
    channel: z.enum(BRAND_CONTACT_CHANNELS).nullable().optional(),
    summary: z.string().trim().min(1, "내용을 적어 주세요").max(2000),
    /** 실제로 연락이 오간 시각. 없으면 기록한 시각. */
    occurredAt: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type BrandContactLogInput = z.infer<typeof brandContactLogInputSchema>;

/** 출전 허락 부분 수정(내부용, API 입력 아님). 연락처 칸(handle, channel)은 브랜드 쪽이다. */
export type ParticipantPermissionPatch = Omit<BrandContactPatch, "handle" | "channel">;
/** 브랜드 연락처 부분 수정(내부용). */
export type BrandOutreachPatch = Partial<{ channel: BrandContactPatch["channel"]; handle: string | null; doNotContact: boolean }>;

/** 연락 보드의 한 번 누르기 동작(src/lib/brands/contact-actions.ts가 수정과 기록으로 푼다). */
const allowedUseToken = z.string().trim().regex(/^[a-z0-9-]{1,40}$/, "영문 소문자, 숫자, -만 써요");
export const contactActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mark-sent") }).strict(),
  z.object({ type: z.literal("set-status"), status: z.enum(BRAND_CONTACT_STATUSES) }).strict(),
  z.object({ type: z.literal("toggle-use"), token: allowedUseToken, on: z.boolean() }).strict(),
  z.object({ type: z.literal("toggle-check"), key: z.enum(CONTACT_CHECKLIST_KEYS), on: z.boolean() }).strict(),
  z.object({ type: z.literal("confirm-handle"), handle: z.string().trim().min(1).max(200) }).strict(),
  z
    .object({
      type: z.literal("received"),
      /** ack: 답할 필요 없는 말(감사 인사, 하트, 카드 확인). 상태를 바꾸지 않고 할 일도 만들지 않는다. */
      kind: z.enum(["message", "permission", "edit-request", "takedown-request", "ack"]),
      /** 받은 말 요지. 비워도 된다(동작 이름이 기록에 남는다). */
      note: nullableText(1000).optional(),
    })
    .strict(),
  z.object({ type: z.literal("thanks-sent") }).strict(),
  /** 브랜드 전체에 걸리는 연락 금지(모든 박람회). 목표 모양(brand_outreach)에서만 저장된다. */
  z.object({ type: z.literal("set-do-not-contact"), on: z.boolean() }).strict(),
  z.object({ type: z.literal("resolve-request") }).strict(),
  /** 브랜드가 마지막으로 보낸 말에 답할 것이 없다고 표시(상태는 그대로). text는 선택 메모. */
  z.object({ type: z.literal("no-reply-needed"), text: nullableText(500).optional() }).strict(),
  z
    .object({ type: z.literal("set-sent-date"), sentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD로 적어 주세요") })
    .strict(),
  z.object({ type: z.literal("note"), text: z.string().trim().min(1, "내용을 적어 주세요").max(2000) }).strict(),
  z
    .object({ type: z.literal("set-sources"), photoSource: nullableText(1000).optional(), textSource: nullableText(1000).optional() })
    .strict(),
  /**
   * 카드뉴스 확답(2026-12-22). 게시 전 공유, 고른 사진 범위, 글, 계정 표기를 켜고, 그 출전이 나오는 올리지 않은 편의 칩도 확답으로
   * 맞춘다(라우트가 한다). keep은 자동 잇기만 쓴다. basis는 확답 근거(카드뉴스 칩 칸, 0111).
   */
  z
    .object({
      type: z.literal("card-confirm"),
      photo: z.enum([...PHOTO_SCOPES, "keep"]),
      basis: z.enum(CARD_NEWS_CONFIRM_BASES).optional(),
    })
    .strict(),
]);
export type ContactAction = z.infer<typeof contactActionSchema>;

export const contactActionsInputSchema = z
  .object({
    /** 출전(브랜드 × 박람회) 단위. handle은 보드가 미리 채운 계정 — 브랜드에 계정이 없을 때만 쓴다. */
    targets: z
      .array(z.object({ participantId: z.string().min(1).max(200), handle: z.string().trim().max(200).optional() }).strict())
      .min(1)
      .max(300),
    action: contactActionSchema,
  })
  .strict();
export type ContactActionsInput = z.infer<typeof contactActionsInputSchema>;

// --- 브랜드 프로필 칸(0061) ---------------------------------------------------
// 값 모양은 칸마다 달라서 여기선 unknown으로 받고, 라우트가 parseFieldValue로 검사한다.
export const profileFieldPatchSchema = z
  .object({
    subject: z.union([
      z.object({ exhibitorId: z.string().min(1) }).strict(),
      z.object({ participantId: z.string().min(1) }).strict(),
    ]),
    field: z.string().min(1).max(40),
    /** null이면 칸을 비운다. */
    value: z.unknown(),
    sources: z.array(z.string().trim().min(1).max(1000)).max(20).optional(),
    status: z.enum(ADMIN_SETTABLE_STATUSES).optional(),
  })
  .strict();
export type ProfileFieldPatch = z.infer<typeof profileFieldPatchSchema>;

/** 연결 확인 목록 일괄 처리. */
export const linkDecisionBatchSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(200),
    decision: z.enum(["approved", "rejected"]),
  })
  .strict();

/** 참가 옮기기(lib/exhibitor/move.ts). apply가 false면 미리보기만 한다. */
const optUrl = z.string().trim().max(500).url().optional().or(z.literal("").transform(() => undefined));
export const participationMoveSchema = z
  .object({
    participantId: z.string().trim().min(1).max(120),
    target: z.union([
      z.object({ exhibitorId: z.string().trim().min(1).max(120) }).strict(),
      z
        .object({ newBrand: z.object({ name: z.string().trim().min(1).max(120), instagramUrl: optUrl, websiteUrl: optUrl }).strict() })
        .strict(),
    ]),
    boothIds: z.array(z.string().trim().min(1).max(120)).min(1).max(50).optional(),
    apply: z.boolean().default(false),
  })
  .strict();

// --- 취향 태그(0083) ---------------------------------------------------------
// 어드민 태그 검토 API와 자동 태깅 결과가 같은 스키마를 쓴다. 입력 칸은 태그 검색 하나뿐이다(어드민 입력 0 원칙).

const tagId = z.string().trim().min(1).max(200);

/** 태그 하나 판단: 처음으로, 맞음, 아님, 다른 태그로 바꾸기. */
export const tagVerdictSchema = z.discriminatedUnion("verdict", [
  z.object({ verdict: z.literal("pending") }).strict(),
  z.object({ verdict: z.literal("correct") }).strict(),
  z.object({ verdict: z.literal("wrong") }).strict(),
  z.object({ verdict: z.literal("replace"), tagId }).strict(),
]);

/** 브랜드(출전사)에 태그 하나를 사람이 더하기. 참가 단위가 아니다. */
export const brandTagAddSchema = z.object({ tagId }).strict();

/** 후보 처리: 넣기, 버리기, 기존 태그로 합치기. */
export const tagCandidateResolutionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }).strict(),
  z.object({ action: z.literal("reject") }).strict(),
  z.object({ action: z.literal("merge"), tagId }).strict(),
]);

/** 태그 데이터베이스 찾기(쿼리 문자열). */
export const taxonomySearchQuerySchema = z.object({
  q: z.string().trim().min(1, "찾을 말을 적어 주세요").max(60),
  axis: z.enum(TAXONOMY_AXES).optional(),
  facet: z.enum(TAXONOMY_FACETS).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const tagReviewQueueQuerySchema = z.object({
  exhibitionId: z.string().trim().min(1, "박람회를 골라 주세요").max(200),
});

export const tagCandidateListQuerySchema = z.object({
  /** 쉼표로 여러 개. 없으면 pending만. */
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : ["pending"]))
    .pipe(z.array(z.enum(TAG_CANDIDATE_STATUSES)).min(1)),
  exhibitionId: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const quoteEvidence = z.object({ kind: z.literal("quote"), text: z.string().trim().min(1).max(500) }).strict();
const photoEvidence = z.object({ kind: z.literal("photo"), assetId: z.string().trim().min(1).max(1000) }).strict();
/** 주최 측 분류(브랜드 태그에만). value = 분류 이름. */
const organizerCategoryEvidence = z.object({ kind: z.literal("organizer_category"), value: z.string().trim().min(1).max(80) }).strict();
const tagEvidenceSchema = z.discriminatedUnion("kind", [quoteEvidence, photoEvidence]);
const brandTagEvidenceSchema = z.discriminatedUnion("kind", [quoteEvidence, photoEvidence, organizerCategoryEvidence]);
const confidence = z.number().min(0).max(1);

/** 자동 태깅 결과 한 묶음(맥 워커). 근거 없는 브랜드 태그는 받지 않는다(PRD 10절). */
export const autoTagBatchSchema = z
  .object({
    taxonomyVersion: z.string().trim().min(1).max(60).nullable(),
    brandTags: z
      .array(z.object({ exhibitorId: z.string().min(1), tagId, confidence, evidence: z.array(brandTagEvidenceSchema).min(1).max(10) }).strict())
      .max(500),
    assetTags: z
      .array(
        z
          .object({
            exhibitorId: z.string().min(1),
            assetId: z.string().trim().min(1).max(1000),
            tagId,
            confidence,
            evidence: z.array(tagEvidenceSchema).max(10),
          })
          .strict(),
      )
      .max(1000),
    candidates: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            axis: z.enum(TAXONOMY_AXES).nullable().optional(),
            facet: z.enum(TAXONOMY_FACETS).nullable().optional(),
            parentId: tagId.nullable().optional(),
            exhibitorId: z.string().min(1).nullable().optional(),
            assetId: z.string().trim().min(1).max(1000).nullable().optional(),
            confidence: confidence.nullable().optional(),
            evidence: z.array(tagEvidenceSchema).max(10),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

/** 관리자 자동화 화면의 승인 버튼(2026-12-07). 슬랙 버튼과 같은 함수로 간다(src/lib/ops/approvals.ts). */
export const automationApprovalSchema = z.object({
  kind: z.enum(["article", "penguin-draft"]),
  id: z.string().min(1).max(200),
  decision: z.enum(["approve", "reject"]),
});

/** `GET /api/brands/next-fairs?ids=a,b,c&exclude=<slug>`(iOS UI 12-05). 브랜드 id는 쉼표로 1~30개, 같은 id는 한 번만. */
export const nextFairsQuerySchema = z
  .object({
    ids: z
      .string()
      .max(30 * 101)
      .transform((s) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))])
      .pipe(z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)).min(1).max(30)),
    exclude: z.string().regex(/^[a-z0-9-]{1,100}$/).optional(),
  })
  .strict();
