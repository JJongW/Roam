import type { ChangeEntry, AuditContext } from "@/lib/audit/diff";
import type { CurveInput } from "@/lib/memory/learning-curve";
import type {
  AnalyticsEvent,
  AppEventRow,
  AppEventBrief,
  AppEventStat,
  NewAccount,
  PushDevice,
  BrandHeart,
  BrandHeartSource,
  UpcomingParticipation,
  NewParticipation,
  NotificationInsert,
  NotificationKind,
  NotificationLog,
  NotificationStatus,
  NoteWithContext,
  SurveyResponse,
  NewVocFeedback,
  NewVocItem,
  IgComment,
  NewIgComment,
  VocMail,
  NewVocMail,
  VocFeedback,
  VocStatus,
  Booth,
  BoothShortSummary,
  BoothShortSummaryPatch,
  BoothListItem,
  BoothDetail,
  BoothEvent,
  Bookmark,
  BoothNote,
  Category,
  ChangeRecord,
  EnrichmentCandidate,
  Job,
  Article,
  ArticleInput,
  ArticleStatus,
  OpsTask,
  OpsTaskInput,
  OpsTaskPatch,
  OpsTaskStatus,
  OpsTemplate,
  OpsTemplateInput,
  OpsFairPlan,
  OpsFairPlanPatch,
  CardNewsEpisode,
  CardNewsEpisodeBrand,
  CardNewsEpisodePatch,
  BotHeartbeat,
  DevItemDeferral,
  TestflightBuildRow,
  NewBotHeartbeat,
  CardNewsBrandPatch,
  CommunityPost,
  DeletePostResult,
  ReportResult,
  Exhibition,
  ExhibitionDetail,
  ExhibitionPublishState,
  ExhibitionVisitorInfo,
  Hall,
  IssueLog,
  Paginated,
  Review,
  RoutePlan,
  SharedRoute,
  User,
  OAuthIdentity,
  UserBrain,
  UserSignal,
  UserPreference,
  VisitorSession,
  WelcomeKit,
  ExhibitorGraph,
  ExhibitorLinkCandidate,
  BoothBrandMemory,
  BoothAppearance,
  BrandContact,
  BrandContactLog,
  BrandOutreach,
  BrandOutreachLog,
  ParticipantPermission,
  BrandContactStatus,
  ProfileField,
  ProfileFieldStatus,
  ProfileSubject,
  AssetTag,
  AutoTagBatch,
  BrandTag,
  BrandTagDetail,
  TagCandidate,
  TagCandidateResolution,
  TagCandidateStatus,
  TagReviewQueue,
  TagVerdictInput,
  TaxonomyTag,
  SalesDeal,
  SalesDealInput,
  SalesDealPatch,
  SalesDealPayment,
  SalesDealPaymentInput,
  AdminRoleKey,
  AdminRoleRow,
  AdminPermissionKey,
  AdminPermissionOverride,
} from "@/lib/types";
import type { TaxonomySearchOpts } from "@/lib/tags/review";
import type { TasteAccuracy } from "@/lib/memory/taste";
import type { ExhibitorPlan } from "@/lib/exhibitor/plan";
import type { MovePlan } from "@/lib/exhibitor/move";
import type {
  AnalyticsEventInput,
  BookmarkInput,
  BoothEnrichmentPatch,
  BoothInput,
  BoothNoteInput,
  BrandContactLogInput,
  BrandContactPatch,
  BrandOutreachPatch,
  ParticipantPermissionPatch,
  CommunityPostInput,
  EventInput,
  ExhibitionInput,
  ReviewInput,
  RouteInput,
  RoutePatch,
  RoutePublishInput,
  UserPreferenceInput,
  WelcomeKitInput,
} from "@/lib/schemas";

export interface ListBoothQuery {
  hallId?: string;
  categoryId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

/**
 * 방문객과 운영 콘솔이 같이 쓰는 읽기에 붙는 옵션. 방문객은 이 옵션 없이
 * 호출해 owner-scoped RLS를 그대로 받고, requireAdmin()을 통과한 라우트만
 * asAdmin으로 전체를 본다. Supabase 구현에서만 의미가 있다(mock은 RLS 없음).
 */
export type AdminRead = { asAdmin?: boolean };

/** 부스의 대표 브랜드 연결. exhibitorName은 브랜드(exhibitor) 이름 — 못 읽으면 없다.
 *  brandNames는 같은 브랜드의 다른 이름(exhibitor legal_name, aliases와 참가의 display_name, aliases).
 *  부스 상세가 booth.aliases에서 같은 브랜드 이름을 걸러 낼 때만 쓴다(lib/booth/co-exhibitors.ts). */
export type PrimaryBrandLink = {
  exhibitorId: string;
  participantId: string;
  exhibitorName?: string;
  brandNames?: string[];
};

/** 태그 판단 결과. 다른 태그로 바꿀 수 없으면 이유를 준다(lib/tags/review.ts checkReplacement). */
export type TagVerdictResult<T> =
  | { ok: true; tag: T }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "bad-tag"; code: "NOT_FOUND" | "CONFLICT" | "VALIDATION"; message: string };

export type TagCandidateResult =
  | { ok: true; candidate: TagCandidate }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "already-resolved"; candidate: TagCandidate }
  | { ok: false; reason: "bad-tag"; code: "NOT_FOUND" | "CONFLICT" | "VALIDATION"; message: string };

export interface Repository {
  mode: "mock" | "supabase";

  // exhibitions
  /**
   * 행사 목록. **기본은 서비스에 올린 행사만**(0101, Ted 12-09 "admin에만 떠있고 내가 올릴지 말지").
   * 관리자 화면, 워커, 스크립트처럼 안 올린 행사도 다뤄야 하는 곳만 `includeUnpublished: true`를 밝힌다.
   * 새 방문객 경로가 아무 생각 없이 불러도 안 올린 행사가 새지 않게 기본을 닫아 둔다.
   */
  listExhibitions(opts?: {
    cursor?: string;
    limit?: number;
    includeUnpublished?: boolean;
  }): Promise<Paginated<Exhibition>>;
  /** slug로 상세. 기본은 안 올린 행사면 null(방문객에겐 없는 행사). 관리자는 `includeUnpublished: true`. */
  getExhibition(slug: string, opts?: { includeUnpublished?: boolean }): Promise<ExhibitionDetail | null>;
  /** 전시 slug → id만(전체 상세 없이) — getExhibition()의 halls·categories·booths
   *  병렬조회는 이 용도(클릭 계측 귀속)엔 낭비다.
   *  ⚠️ 안 올린 행사도 id를 준다(인입, 카드뉴스, 관리자가 쓰는 주소 풀이). 방문객 경로는
   *  `lib/exhibition/open-gate.ts`의 gateFairBySlug를 먼저 거친다. */
  getExhibitionIdBySlug(slug: string): Promise<string | null>;
  /** 방문객이 열 수 있는 행사 id만: **서비스에 올렸고**(0101) 지도에 놓인 부스(좌표가 0,0이 아니고
   *  편의시설이 아님)가 한 곳이라도 있는 행사(lib/exhibition/openable.ts, 2026-11-20). 읽기가 실패하면
   *  던진다 — 실패를 "부스 0곳"으로 읽으면 열린 박람회가 통째로 닫혀 보인다. */
  openExhibitionIds(exhibitionIds: string[]): Promise<Set<string>>;
  /** 서비스에 올린 행사 id만(0101). 0101 적용 전(칸 없음)이면 받은 id를 모두 돌려준다(예전처럼 다 보임). */
  publishedExhibitionIds(exhibitionIds: string[]): Promise<Set<string>>;
  /** 관리자 행사 목록의 노출 상태. 0101 적용 전(칸 없음)이면 null. */
  listExhibitionPublishStates(): Promise<ExhibitionPublishState[] | null>;
  /**
   * 서비스에 올리거나 내린다(승인자만, 라우트가 확인). 바뀐 게 없으면 그대로 돌려준다.
   * 행사가 없으면 null, 0101 적용 전이면 던진다(`PublishGateNotReadyError`).
   */
  setExhibitionPublished(
    id: string,
    published: boolean,
    actor: string,
  ): Promise<{ before: ExhibitionPublishState; after: ExhibitionPublishState } | null>;
  /**
   * 관람 안내 저장(0102, 2026-12-10). null이면 비운다(모름). 행사가 없으면 null.
   * 0102 적용 전이면 던진다(`VisitorInfoNotReadyError`). 기록(change_log)은 lib/admin/visitor-info.ts가 남긴다.
   */
  setExhibitionVisitorInfo(
    id: string,
    info: ExhibitionVisitorInfo | null,
  ): Promise<{ before: ExhibitionVisitorInfo | null; after: ExhibitionVisitorInfo | null } | null>;
  createExhibition(input: ExhibitionInput): Promise<Exhibition>;
  updateExhibition(
    id: string,
    input: Partial<ExhibitionInput>,
  ): Promise<Exhibition | null>;
  deleteExhibition(id: string): Promise<boolean>;

  // booths
  /** ⚠️ images·longDescription이 없다(BOOTH_LIST_COLS). 전 필드는 listBoothsFull. */
  listBooths(
    slug: string,
    query?: ListBoothQuery,
  ): Promise<Paginated<BoothListItem>>;
  /** ⚠️ 위와 같다 — 목록 조회는 두 컬럼을 안 가져온다.
   *  `service`: 요청 쿠키를 읽지 않고 서비스 클라이언트로 읽는다(요청 밖 캐시용, 공개 표만). mock은 무시한다. */
  listBoothsByExhibitionId(exhibitionId: string, opts?: { service?: boolean }): Promise<BoothListItem[]>;
  /** 인입 전용 — 목록 조회가 성능 때문에 빼는 컬럼(images·longDescription)까지
   *  전부 읽는다. "빈 칸만 채운다"는 규칙은 안 보이는 컬럼을 빈 칸으로 오해하는
   *  순간 깨지고, 충돌 판정도 없이 덮어쓴다. mock은 컬럼을 안 좁혀서 이 차이가
   *  테스트에 안 잡힌다 — 운영 dry-run에서 잡혔다. */
  listBoothsFull(exhibitionId: string): Promise<Booth[]>;
  getBoothDetail(id: string): Promise<BoothDetail | null>;
  createBooth(input: BoothInput): Promise<Booth>;
  /** 부스 여러 곳을 한 번에 만든다(인입 적용). 넘긴 순서대로 돌려준다. 묶음 하나가 실패하면 그 묶음은
   *  아무것도 안 쓰고 던진다 — 호출부가 한 곳씩 다시 시도해 실패한 부스만 가린다. */
  createBooths(inputs: BoothInput[]): Promise<Booth[]>;
  updateBooth(
    id: string,
    input: Partial<BoothInput>,
    audit?: AuditContext,
  ): Promise<Booth | null>;
  /** 저작 필드(근거 카드용 summary/valueTags/recommendationReasons/thingsToDo/
   *  timing/memoryHooks) 전체 교체 UPSERT — 부분 필드만 보내지 않는다(폼이 항상
   *  6개 전부를 함께 제출). */
  /** 검수 대기 초안 적재. 여러 건을 한 번에 — 초안기는 배치로 돈다. */
  createEnrichmentCandidates(
    rows: Omit<EnrichmentCandidate, "id" | "createdAt" | "status">[],
  ): Promise<number>;
  // 참가사(행사를 넘는 브랜드) — 0040 + 0057
  /** 그래프 전체. 1천 행을 넘는다 — 구현은 끝까지 페이지를 넘겨 읽고, 실패하면 던진다
   *  (잘린 채 돌려주면 "배정된 부스"를 놓쳐 중복 참가사가 생긴다). */
  loadExhibitorGraph(): Promise<ExhibitorGraph>;
  /** 계획을 그대로 쓴다. 새 참가사 → 참가 사실 → 배정 → 후보 순.
   *  `ids`는 계획의 새 키(`new:`) → 만든 행 id. 뒤따르는 쓰기(프로필 칸)가 이걸로 행을 찾는다. */
  applyExhibitorPlan(plan: ExhibitorPlan): Promise<{
    exhibitors: number;
    participants: number;
    assignments: number;
    candidates: number;
    ids: { exhibitors: Record<string, string>; participants: Record<string, string> };
  }>;
  listExhibitorLinkCandidates(status?: string): Promise<ExhibitorLinkCandidate[]>;
  /** 연결 후보 수만(관리자 메뉴 배지). 줄을 읽지 않는다. 표가 없거나 실패하면 throw. */
  countExhibitorLinkCandidates(status?: string): Promise<number>;
  /** 이 행사 부스마다 같은 브랜드의 **이전** 회차 출전과, userId가 있으면 그 사용자의
   *  긍정 반응(user_exhibitor_judgment_history). key = boothId. */
  exhibitorHistory(exhibitionId: string, userId: string | null): Promise<Record<string, BoothBrandMemory>>;
  /** 이 부스와 같은 브랜드의 다른 회차 부스들(최근 회차 먼저). 서비스에 올린 행사만(0101, 방문객 부스 화면). */
  boothAppearances(boothId: string): Promise<BoothAppearance[]>;
  /** 승인 = 그 부스의 참가사를 대상 참가사에 **통째로 합친다**(모든 회차의 참가 사실).
   *  프로필 칸(0061)도 옮긴다 — 대상에 없는 칸만, 겹치면 대상 것을 지킨다(planFieldMerge).
   *  반려 = 따로 둔다. 반려한 짝은 다음 백필이 다시 내지 않는다(decidedCandidates). */
  decideExhibitorLinkCandidate(
    id: string,
    decision: "approved" | "rejected",
    actor: string | null,
  ): Promise<ExhibitorLinkCandidate | null>;
  /** 참가 하나(또는 그 부스 일부)를 다른 브랜드로 옮긴다 — lib/exhibitor/move.ts 계획 그대로. 계획은 방금 읽은 그래프로
   *  세운다. 쓰기 전에 참가의 브랜드와 부스 배정이 계획과 같은지 보고, 다르면 아무것도 안 쓰고 던진다.
   *  merge는 지우는 참가의 출전 칸, 허락, 카드뉴스 편 줄을 남는 참가로 옮긴 뒤 지운다. 이력은 change_log(exhibition_participant). */
  moveParticipation(plan: MovePlan, audit: AuditContext): Promise<{ exhibitorId: string; participantId: string }>;

  // 브랜드 컨택(0061) — 운영자 전용. 읽기도 서비스 롤(정책 없음 = anon 차단).
  /** 컨택 행 목록. 행이 없는 부스는 안 나온다 — "미연락"은 호출부가 채운다. */
  listBrandContacts(opts?: { exhibitionId?: string }): Promise<BrandContact[]>;
  getBrandContact(boothId: string): Promise<BrandContact | null>;
  /** 보낸 키만 바꾼다. 행이 없으면 만든다. 부스가 없으면 null.
   *  체크리스트는 토글을 기존 완료 시각에 합친다(`applyChecklist`). */
  upsertBrandContact(
    boothId: string,
    patch: BrandContactPatch,
    actor: string | null,
  ): Promise<BrandContact | null>;
  /** 최근 것 먼저(occurredAt 내림차순). */
  listBrandContactLogs(boothId: string): Promise<BrandContactLog[]>;
  /** 여러 부스의 기록을 한 번에(연락 현황 보드). 순서는 정하지 않는다. */
  listBrandContactLogsForBooths(boothIds: string[]): Promise<BrandContactLog[]>;

  // 연락의 목표 모양(스키마 정규화 초안 STEP 1) — 브랜드 연락처와 VOC, 출전 허락. 부스 없이 된다.
  // 운영은 STEP 1 적용 전까지 테이블이 없다 → hasParticipantOutreach()가 false고, 연락 보드는
  // 옛 brand_contact로 돌아간다(lib/brands/outreach-store.ts). 이 함수들은 그때 부르지 않는다.
  /** 목표 모양 테이블이 있나. mock은 늘 true. */
  hasParticipantOutreach(): Promise<boolean>;
  listParticipantPermissions(exhibitionId: string): Promise<ParticipantPermission[]>;
  /** 보낸 키만 바꾼다. 행이 없으면 만든다. 출전이 없으면 null. 체크리스트는 applyChecklist로 합친다. */
  upsertParticipantPermission(
    participantId: string,
    patch: ParticipantPermissionPatch,
    actor: string | null,
  ): Promise<ParticipantPermission | null>;
  listBrandOutreach(exhibitorIds: string[]): Promise<BrandOutreach[]>;
  /** 보낸 키만 바꾼다. 행이 없으면 만든다. 브랜드가 없으면 null. */
  upsertBrandOutreach(exhibitorId: string, patch: BrandOutreachPatch, actor: string | null): Promise<BrandOutreach | null>;
  /** 브랜드들의 VOC. 순서는 정하지 않는다. */
  listBrandOutreachLogs(exhibitorIds: string[]): Promise<BrandOutreachLog[]>;
  /** VOC 한 줄. 브랜드가 없으면 null. participantId는 그 브랜드의 출전이어야 한다. */
  addBrandOutreachLog(
    input: BrandContactLogInput & { exhibitorId: string; participantId?: string | null },
    actor: string | null,
  ): Promise<BrandOutreachLog | null>;
  /** VOC 한 줄 추가. 컨택 행이 없으면 빈 행을 먼저 만든다. 부스가 없으면 null. */
  addBrandContactLog(
    boothId: string,
    input: BrandContactLogInput,
    actor: string | null,
  ): Promise<BrandContactLog | null>;

  // 브랜드 프로필 칸(0061 brand_profile_field) — 운영자와 워커 전용, 서비스 롤.
  /** 인자 없으면 전부. exhibitorIds와 participantIds를 같이 주면 합집합. */
  listProfileFields(q?: { exhibitorIds?: string[]; participantIds?: string[] }): Promise<ProfileField[]>;
  /** 칸 하나를 통째로 쓴다(값, 출처, 상태). 값 검사는 호출부가 parseFieldValue로 먼저 한다.
   *  브랜드나 출전이 없으면 null. */
  upsertProfileField(input: {
    subject: ProfileSubject;
    field: string;
    value: unknown;
    sources: string[];
    status: ProfileFieldStatus;
    actor: string | null;
  }): Promise<ProfileField | null>;
  /** upsertProfileField를 여러 칸 한 번에(인입 적용). 결과는 넘긴 순서대로이고, 브랜드나 출전이 없는 칸은 null. */
  upsertProfileFields(
    inputs: {
      subject: ProfileSubject;
      field: string;
      value: unknown;
      sources: string[];
      status: ProfileFieldStatus;
      actor: string | null;
    }[],
  ): Promise<(ProfileField | null)[]>;
  /**
   * 조건부 쓰기(compare-and-set). 워커처럼 읽고 → 오래 걸리는 일(LLM) → 쓰는 쪽이 쓴다.
   * `expected`는 읽을 때 본 그 칸의 상태와 updated_at이다(행이 없었으면 null).
   * DB에서 그 칸이 그대로일 때만 쓰고, 그사이 사람이 확인하거나 고쳤으면 아무것도 쓰지 않고
   * `changed`를 돌려준다. 브랜드나 출전이 없으면 `no-subject`.
   */
  upsertProfileFieldIfUnchanged(
    input: {
      subject: ProfileSubject;
      field: string;
      value: unknown;
      sources: string[];
      status: ProfileFieldStatus;
      actor: string | null;
    },
    expected: Pick<ProfileField, "status" | "updatedAt"> | null,
  ): Promise<{ ok: true; field: ProfileField } | { ok: false; reason: "changed" | "no-subject" }>;
  /** 칸을 비운다. 지운 행이 있었으면 true. */
  deleteProfileField(subject: ProfileSubject, field: string): Promise<boolean>;
  /** 이 부스(대표 배정)의 브랜드 공식 소개 칸. 방문객 화면이 부르므로 서비스 롤로 읽고,
   *  앱에 보일지(publicValue)는 호출부가 brandIntroFromField로 거른다. 없으면 null. */
  getBrandIntroFieldForBooth(boothId: string): Promise<ProfileField | null>;
  /** 부스 화면의 브랜드 사진 재료(2026-12-04): 브랜드 대표 사진 칸과 그 회차 허락. 보일지는 호출부가
   *  lib/brands/booth-photos.ts brandPhotoPaths로 거른다. photos는 exhibitorId, permissions는 participantId가 열쇠. 실패는 throw. */
  listBrandPhotoSources(links: { exhibitorId: string; participantId: string }[]): Promise<{
    photos: Record<string, ProfileField>;
    permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }>;
  }>;
  /** 부스 → 대표(primary) 참가와 브랜드. 배정 없는 부스는 빠진다. 브랜드 이름은 같은 조회의 조인으로 붙고,
   *  못 읽으면 키가 없다. 실패는 throw. */
  listPrimaryBrandLinks(boothIds: string[]): Promise<Record<string, PrimaryBrandLink>>;
  /**
   * 부스 짧은 요약 줄(0104 booth_short_summary). 줄이 없는 부스는 빠진다.
   * 표가 없으면(0104 적용 전) MissingTableError를 던진다 — 부스 API는 잡아서 분류 이름으로 물러서고, 관리자 화면은 알린다.
   */
  listBoothShortSummaries(boothIds: string[]): Promise<BoothShortSummary[]>;
  /**
   * 짧은 요약 한 줄 쓰기(없으면 만든다). undefined인 칸은 그대로 둔다. 바뀐 칸은 change_log(entity booth_short_summary)에 남긴다.
   * 쓰는 곳은 어드민 API와 스크립트(scripts/booth-short-summary.ts --apply)뿐이다.
   */
  saveBoothShortSummary(
    boothId: string,
    patch: BoothShortSummaryPatch,
    audit: AuditContext,
  ): Promise<BoothShortSummary>;

  listEnrichmentCandidates(opts?: {
    exhibitionId?: string;
    boothId?: string;
    /** 여러 부스를 한 번에 — 초안기가 배치 대상의 지난 반려 사유를 모을 때 쓴다. */
    boothIds?: string[];
    status?: EnrichmentCandidate["status"];
    limit?: number;
  }): Promise<EnrichmentCandidate[]>;
  getEnrichmentCandidate(id: string): Promise<EnrichmentCandidate | null>;
  /** 게이트 규칙이 바뀐 뒤 점수를 다시 매긴다. LLM은 안 부른다. */
  regradeCandidate(
    id: string,
    confidence: number,
    issues: EnrichmentCandidate["issues"],
  ): Promise<void>;
  /** 이 부스들의 기존 pending 초안을 superseded로 내린다. 다시 돌릴 때마다 큐에
   *  같은 부스가 쌓이면 검수자가 무엇이 최신인지 모른다. */
  supersedePendingCandidates(boothIds: string[]): Promise<number>;
  /** 검수 결과 기록. 반영 자체는 upsertBoothEnrichment가 따로 한다. */
  setCandidateStatus(
    id: string,
    status: EnrichmentCandidate["status"],
    reviewedBy?: string | null,
    /** 왜 반려했나. 이게 없으면 반려는 한 비트만 남고 학습이 안 된다. */
    note?: string | null,
  ): Promise<void>;

  /** 잡을 큐에 넣는다. 같은 일을 두 번 넣지 않으려면 호출부가 dedupeKey를
   *  payload에 담고 먼저 조회한다 — 큐 자체는 중복을 막지 않는다. */
  enqueueJob(input: {
    type: string;
    payload?: Record<string, unknown>;
    runAfter?: string;
    maxAttempts?: number;
  }): Promise<Job>;
  /** 원자적으로 잡 하나를 집는다(SQL `for update skip locked`). 없으면 null.
   *  ⚠️ 애플리케이션 코드로 select→update 하면 워커 둘이 같은 잡을 집는다. */
  claimJob(worker: string, types?: string[]): Promise<Job | null>;
  /** 진행 표시 갱신. 오래 도는 잡이 살아 있는지 보려면 이게 움직여야 한다. */
  updateJobProgress(id: string, progress: Record<string, unknown>): Promise<void>;
  /** 성공/실패 마감. 실패는 재시도 여지가 있으면 다시 큐로 돌린다. */
  finishJob(
    id: string,
    outcome:
      | { ok: true; result?: Record<string, unknown> }
      | { ok: false; error: string; retryAfterMs?: number },
  ): Promise<void>;
  /** 죽은 워커가 들고 있던 잡을 큐로 되돌린다. 반환은 회수한 건수. */
  requeueStaleJobs(olderThan?: string): Promise<number>;
  listJobs(opts?: {
    status?: Job["status"];
    type?: string;
    limit?: number;
  }): Promise<Job[]>;

  // 아티클(0070) — 운영자와 워커 전용, 서비스 롤. 공개 API는 approved만 부른다.
  /** 최근 것 먼저(createdAt 내림차순). status를 주면 그 상태만. */
  listArticles(opts?: { status?: ArticleStatus[]; limit?: number }): Promise<Article[]>;
  getArticle(id: string): Promise<Article | null>;
  /** draft로 만든다. 같은 주제(subjectKey)의 draft나 approved가 이미 있으면 만들지 않고 null
   *  (DB의 부분 unique 인덱스와 같은 규칙). */
  createArticle(input: ArticleInput): Promise<Article | null>;
  /**
   * 승인 또는 반려. **draft일 때만** 바꾼다(compare-and-set) — 슬랙 버튼과 링크를 두 번
   * 눌러도, 둘이 동시에 와도 한 번만 바뀐다. 이미 결정된 행이면 그 행과 함께 not-draft.
   */
  decideArticle(
    id: string,
    decision: { status: "approved" | "rejected"; actor: string | null; reason?: string | null },
  ): Promise<
    | { ok: true; article: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "not-draft"; article: Article }
  >;

  /**
   * 결정 되돌리기: approved나 rejected를 draft로(12-02 Ted). 읽은 상태일 때만 바꾼다(compare-and-set) —
   * 두 사람이 같이 눌러도 한 번만 바뀐다. decided_by, decided_at, reject_reason은 비운다(0070 check:
   * draft엔 결정 시각이 없어야 한다). 누가 언제 되돌렸는지는 호출부가 change_log에 남긴다.
   * 같은 주제의 열린 글(draft, approved)이 이미 있으면 바꾸지 않고 subject-taken(article_open_subject_uq).
   */
  reopenArticle(id: string): Promise<
    | { ok: true; article: Article; before: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "already-draft" | "subject-taken"; article: Article }
  >;

  // 운영 할 일(0079, 달력토끼) — 서비스 롤 전용. 맥 launchd, 슬랙 버튼, 어드민만 부른다.
  /** 마감 빠른 순(같으면 만든 순). 조건을 주면 그것만. 실패는 던진다(빈 목록으로 위장하지 않는다). */
  listOpsTasks(opts?: {
    status?: OpsTaskStatus[];
    dueOnOrBefore?: string;
    dueOnOrAfter?: string;
    exhibitionId?: string;
    slackTs?: string;
    limit?: number;
  }): Promise<OpsTask[]>;
  getOpsTask(id: string): Promise<OpsTask | null>;
  /**
   * 여러 개를 만든다. auto 행은 (박람회, 추천 열쇠)가 이미 있으면 건너뛴다(DB unique와 같은 규칙).
   * 반환은 새로 만든 행만.
   */
  createOpsTasks(inputs: OpsTaskInput[]): Promise<OpsTask[]>;
  /** 없는 id면 null. status 전환이면 doneAt, doneBy를 같이 맞춘다. */
  updateOpsTask(id: string, patch: OpsTaskPatch, actor?: string | null): Promise<OpsTask | null>;
  /** 지웠으면 true, 없던 id면 false. */
  deleteOpsTask(id: string): Promise<boolean>;

  // 할 일 틀과 박람회별 제안(0081). 실패는 던진다(틀 0개로 위장하지 않는다).
  /** 순서(position), 이름 순. */
  listOpsTemplates(): Promise<OpsTemplate[]>;
  getOpsTemplate(id: string): Promise<OpsTemplate | null>;
  /** isDefault=true면 다른 틀의 기본 표시를 먼저 끈다(기본은 하나뿐). */
  createOpsTemplate(input: OpsTemplateInput): Promise<OpsTemplate>;
  updateOpsTemplate(id: string, input: Partial<OpsTemplateInput>): Promise<OpsTemplate | null>;
  /** 이 틀을 고른 제안은 templateId가 null이 된다. 지웠으면 true. */
  deleteOpsTemplate(id: string): Promise<boolean>;
  getOpsFairPlan(exhibitionId: string): Promise<OpsFairPlan | null>;
  listOpsFairPlans(): Promise<OpsFairPlan[]>;
  /**
   * 없으면 만들고(status 기본 proposed) 있으면 준 칸만 고친다. 늘 updatedAt을 지금으로 맞춘다 —
   * 워커가 이 시각으로 슬랙 메시지를 다시 그릴지 정한다. status를 confirmed로 바꾸면 confirmedAt이 붙는다.
   */
  saveOpsFairPlan(exhibitionId: string, patch: OpsFairPlanPatch): Promise<OpsFairPlan>;

  // 봇과 워커 실행 기록(0085) — 서비스 롤 전용. 쓰기는 텔레메트리라 실패해도 던지지 않고 로그만 남긴다(봇이 멈추지 않게).
  // 읽기는 실패를 던진다(기록 없음으로 위장하지 않는다). 최근 것 먼저.
  recordBotHeartbeat(row: NewBotHeartbeat): Promise<void>;
  /** 최근 것 먼저. bot, kind로 좁힐 수 있다(살아 있음 줄이 실행 줄을 밀어내지 않게). */
  listBotHeartbeats(opts: { since: string; limit?: number; bot?: string; kind?: BotHeartbeat["kind"] }): Promise<BotHeartbeat[]>;

  // 개발 진행(0093) — 서비스 롤 전용. 표가 없으면(0093 적용 전) 읽기와 미룸 쓰기는 MissingTableError.
  listDevItemDeferrals(): Promise<DevItemDeferral[]>;
  /** deferred가 false면 그 줄을 지운다(다시 빨간 줄). */
  setDevItemDeferral(itemKey: string, deferred: boolean, input: { label: string | null; actor: string | null }): Promise<void>;
  /** 이미 있는 빌드 id는 건너뛴다. 새로 넣은 수. */
  recordTestflightBuilds(rows: (Omit<TestflightBuildRow, "recordedAt"> & { host: string | null })[]): Promise<number>;
  /** 가장 최근에 올라간 빌드. 기록이 없으면 null. */
  latestTestflightBuild(): Promise<TestflightBuildRow | null>;
  /** 표가 운영에 있나(마이그레이션 적용 확인, select limit 1). 표 없음만 false, 다른 실패는 던진다. */
  tableExists(table: string): Promise<boolean>;

  // 인스타 카드뉴스 편(0084) — 서비스 롤 전용. 어드민, npm run card-news, ig:publish --episode만 부른다.
  // 실패는 던진다(편 0개로 위장하지 않는다).
  /** 박람회를 주면 그 박람회만. 박람회, 편 번호 순. 브랜드 줄과 출전 표기 이름을 붙여 돌려준다. */
  listCardNewsEpisodes(opts?: { exhibitionId?: string }): Promise<CardNewsEpisode[]>;
  getCardNewsEpisode(id: string): Promise<CardNewsEpisode | null>;
  /** (박람회, 번호)로 없으면 만들고(title 필수) 있으면 준 칸만 고친다. 브랜드 줄은 건드리지 않는다. */
  upsertCardNewsEpisode(exhibitionId: string, no: number, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode>;
  /** 없는 id면 null. */
  updateCardNewsEpisode(id: string, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode | null>;
  /** 브랜드 줄이 없으면 만들고(confirm 기본 not_sent) 있으면 준 칸만 고친다. 편이 없으면 null. */
  upsertCardNewsEpisodeBrand(episodeId: string, participantId: string, patch: CardNewsBrandPatch): Promise<CardNewsEpisodeBrand | null>;
  /** 편 하나를 지운다. 브랜드 줄, 검사, 미리보기, 승인 줄은 같이 지워진다(FK cascade). 없는 id면 false. 지울지 판단은 호출자가 한다. */
  deleteCardNewsEpisode(id: string): Promise<boolean>;
  /** 편에서 브랜드 줄 하나를 뺀다. 없는 줄이면 false. */
  deleteCardNewsEpisodeBrand(episodeId: string, participantId: string): Promise<boolean>;

  // 취향 태그(0083) — 서비스 롤 전용. 어드민 API와 맥 워커만 부른다. 실패는 던진다(빈 목록으로 위장하지 않는다).
  /** Roam-design taxonomy 사본 넣기(scripts/taxonomy-load.ts). id 기준으로 덮는다. 깊이 순으로 넣는다. 넣은 수. */
  upsertTaxonomyTags(tags: TaxonomyTag[]): Promise<number>;
  /** id로 여러 개. 없는 id는 빠진다. */
  getTaxonomyTags(ids: string[]): Promise<TaxonomyTag[]>;
  /** 대표 이름, 영어 이름, 동의어로 찾기(검토 화면의 검색 칸 하나). */
  searchTaxonomyTags(opts: TaxonomySearchOpts): Promise<TaxonomyTag[]>;
  /**
   * 자동 태깅 결과 넣기. 이미 있는 (브랜드, 태그)나 (사진, 태그)는 건너뛴다 — 사람이 "아님"으로 고른 태그를
   * 다시 살리지 않는다. 근거 없는 태그는 던진다. 새로 넣은 수.
   */
  saveAutoTags(batch: AutoTagBatch): Promise<{ brandTags: number; assetTags: number; candidates: number }>;
  /**
   * 다시 태깅하기 전에 한 브랜드의 아직 안 본 자동 태그(source=auto, verdict=pending)와 안 본 후보를 지운다.
   * 사람이 본 태그(맞음, 아님, 바꾸기)와 사람이 붙인 태그는 남긴다. 지운 수.
   */
  clearPendingAutoTags(exhibitorId: string): Promise<{ brandTags: number; assetTags: number; candidates: number }>;
  /** 박람회 하나의 검토 큐(확신 낮은 것과 후보가 먼저). */
  listTagReviewQueue(exhibitionId: string): Promise<TagReviewQueue>;
  /**
   * 브랜드 태그 줄 전부(자동, 사람, 안 본 것 포함). 품질 재기와 정답 묶음 평가가 읽기만 한다(lib/tags/learning).
   * exhibitorIds를 주면 그 브랜드만. 실패는 던진다.
   */
  listBrandTags(opts?: { exhibitorIds?: string[] }): Promise<BrandTag[]>;
  /** 안 본 태그가 남은 브랜드 수(모든 박람회). 어드민 메뉴 옆 숫자. */
  countBrandsWithPendingTags(): Promise<number>;
  /**
   * 브랜드 하나의 태그, 사진 태그, 후보와 근거. 없는 브랜드면 null.
   * exhibitionId를 주면 그 박람회 참가(표기 이름, 부스 번호)도 붙인다.
   */
  getBrandTagDetail(exhibitorId: string, exhibitionId?: string): Promise<BrandTagDetail | null>;
  /**
   * 브랜드 태그 판단: 처음으로, 맞음, 아님, 다른 태그로 바꾸기. 줄은 지우지 않고 verdict로 남기고 검토 기록을 한 줄 더한다.
   * 바꾸기는 그 줄의 replacementTagId가 실제로 붙는 태그가 된다(줄을 새로 만들지 않는다, lib/tags/review.ts effectiveTagId).
   * 두 사람이 같이 눌러도 막지 않는다 — 마지막 판단이 남고 기록엔 둘 다 남는다.
   */
  setBrandTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<BrandTag>>;
  /**
   * 브랜드(출전사)에 태그를 사람이 직접 더한다(brand_tag, source=human, 맞음). 참가 단위가 아니다.
   * 같은 태그 줄이 있으면 새로 만들지 않고 맞음으로 바꾼다. 규칙은 lib/tags/review.ts planAddBrandTag 한 곳.
   */
  addBrandTag(exhibitorId: string, tagId: string, actor: string | null): Promise<TagVerdictResult<BrandTag>>;
  /** 사진 태그 판단. 규칙은 브랜드 태그와 같다. */
  setAssetTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<AssetTag>>;
  /** 후보 목록(오래된 순). exhibitionId를 주면 그 박람회 브랜드에서 나온 후보만. */
  listTagCandidates(opts?: { status?: TagCandidateStatus[]; exhibitionId?: string; limit?: number }): Promise<TagCandidate[]>;
  /**
   * 후보 처리: 넣기(Roam-design taxonomy에 더하기로 함), 버리기, 기존 태그로 합치기.
   * pending일 때만 바꾼다(compare-and-set). 합치기는 후보가 나온 브랜드나 사진에 그 태그를 사람 태그로 붙인다.
   */
  resolveTagCandidate(id: string, resolution: TagCandidateResolution, actor: string | null): Promise<TagCandidateResult>;

  /** 변경 이력 적재. **실패해도 도메인 쓰기를 막지 않는다**(loggedWrite) —
   *  900부스 인입이 이력 한 줄 때문에 통째로 멈추면 도구로서 못 쓴다. 대신
   *  실패는 반드시 에러 로그로 남는다. */
  recordChange(entry: ChangeEntry): Promise<void>;
  /** recordChange를 여러 줄 한 번에. 실패해도 던지지 않고 로그를 남기는 것도 같다. */
  recordChanges(entries: ChangeEntry[]): Promise<void>;
  /** 이력 조회. id, entity, entityId, scopeId로 좁힌다. */
  listChanges(opts?: {
    id?: string;
    entity?: string;
    entityId?: string;
    scopeId?: string;
    limit?: number;
  }): Promise<ChangeRecord[]>;

  // 영업 건(0087) — 서비스 롤 전용. 표가 없으면(0087 적용 전) MissingTableError를 던진다(lib/repositories/errors.ts).
  listSalesDeals(opts?: { exhibitorId?: string }): Promise<SalesDeal[]>;
  getSalesDeal(id: string): Promise<SalesDeal | null>;
  createSalesDeal(input: SalesDealInput, actor: string | null): Promise<SalesDeal>;
  /**
   * 보낸 칸만 고친다. expectUpdatedAt을 주면 그때 읽은 줄일 때만 고친다(compare-and-set). 안 맞거나 없으면 null.
   */
  updateSalesDeal(id: string, patch: SalesDealPatch, opts: { actor: string | null; expectUpdatedAt?: string }): Promise<SalesDeal | null>;
  listSalesDealPayments(opts?: { dealId?: string }): Promise<SalesDealPayment[]>;
  addSalesDealPayment(input: SalesDealPaymentInput, actor: string | null): Promise<SalesDealPayment>;
  /** 받은 돈 한 줄 지우기(넣기 되돌리기). 지웠으면 true. */
  deleteSalesDealPayment(id: string): Promise<boolean>;

  // 관리자 역할 표(0089) — 서비스 롤 전용. 표가 없으면 MissingTableError.
  listAdminRoles(): Promise<AdminRoleRow[]>;
  listAdminPermissionOverrides(): Promise<AdminPermissionOverride[]>;
  /** role이 null이면 그 사람 줄을 지운다(기본 역할로). */
  setAdminRole(email: string, role: AdminRoleKey | null, actor: string | null): Promise<void>;
  /** allow가 null이면 덮어쓰기를 지운다(역할 기본값으로). */
  setAdminPermissionOverride(email: string, permission: AdminPermissionKey, allow: boolean | null, actor: string | null): Promise<void>;

  upsertBoothEnrichment(
    boothId: string,
    input: BoothEnrichmentPatch,
    /** 누가·어디서 바꿨나. 없으면 이력이 안 남는다 — 호출부가 출처를 밝히게 한다. */
    audit?: AuditContext,
  ): Promise<void>;
  /** 방금 만든 부스들의 저작 정보를 한 번에 넣는다(인입 적용). 저작 정보 줄이 아직 없는 부스만 넘긴다 —
   *  이미 있으면 그 묶음이 실패한다. 이력은 남기지 않는다(호출부가 recordChanges로 한 번에 남긴다).
   *  undefined 칸은 upsertBoothEnrichment처럼 페이로드에서 뺀다. */
  insertBoothEnrichments(items: { boothId: string; input: BoothEnrichmentPatch }[]): Promise<void>;
  deleteBooth(id: string): Promise<boolean>;

  // categories / halls
  listCategories(exhibitionId: string): Promise<Category[]>;
  listHalls(exhibitionId: string): Promise<Hall[]>;
  /** 전시 인입이 파일에 적힌 이름으로 홀을 만든다. */
  createHall(exhibitionId: string, name: string): Promise<Hall>;
  /** 전시 인입이 카테고리를 만든다. slug은 전역 unique이고 booth.tags에 그대로
   *  들어가 추천 스코어링이 읽는 값이라 파일이 명시한 것만 쓴다. */
  createCategory(input: {
    slug: string;
    name: string;
    color?: string;
    icon?: string;
  }): Promise<Category>;

  // events
  listEvents(
    slug: string,
    opts?: { boothId?: string; from?: string; to?: string },
  ): Promise<BoothEvent[]>;
  createEvent(input: EventInput): Promise<BoothEvent>;
  updateEvent(
    id: string,
    input: Partial<EventInput>,
  ): Promise<BoothEvent | null>;
  deleteEvent(id: string): Promise<boolean>;

  // welcome kit
  getWelcomeKit(boothId: string): Promise<WelcomeKit | null>;
  upsertWelcomeKit(
    boothId: string,
    input: WelcomeKitInput,
  ): Promise<WelcomeKit>;

  // reviews
  listReviews(
    boothId: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<Paginated<Review> & { summary: { count: number } }>;
  createReview(
    boothId: string,
    userId: string,
    input: ReviewInput,
  ): Promise<Review>;

  // sessions / preference
  createSession(exhibitionId: string): Promise<VisitorSession>;
  getSession(id: string): Promise<VisitorSession | null>;
  getPreference(sessionId: string): Promise<UserPreference | null>;
  savePreference(
    sessionId: string,
    input: UserPreferenceInput,
  ): Promise<UserPreference>;

  /** 부스 인기 히트맵. 동선(saved route) 제거로 소스가 없어져 현재는 빈 값 스텁.
   *  지도 히트맵·랭킹 crowd 신호가 소비하나 없으면 0으로 degrade. */
  boothHeatmap(exhibitionId: string): Promise<{
    booths: Record<string, number>;
    pairs: { from: string; to: string; count: number }[];
  }>;

  // AI 추천 쿼리 로그 (RAG / 트렌딩 키워드 추적)
  /** AI 추천 채팅창 입력 텍스트 + 추출 키워드를 적재. */
  logAiQuery(
    sessionId: string,
    exhibitionId: string,
    input: { text: string; keywords: string[] },
  ): Promise<void>;
  /** 전시별 누적 쿼리에서 자주 나온 키워드 상위 N개(빈도순). */
  topQueryKeywords(
    exhibitionId: string,
    limit?: number,
  ): Promise<{ keyword: string; count: number }[]>;

  // 오류/이슈 로그 (admin 모니터링)
  /** 서버 또는 클라이언트에서 발생한 오류 이벤트를 적재. 절대 throw하지 않는다 —
   *  로깅 실패가 원래 요청에 영향을 주면 안 된다. */
  logIssue(input: {
    source: "server" | "client";
    message: string;
    stack?: string;
    path?: string;
    digest?: string;
    userId?: string;
    sessionId?: string;
    context?: Record<string, unknown>;
    device?: string;
    country?: string;
    city?: string;
  }): Promise<void>;
  /** 오류 이벤트 최신순 조회(admin 전용). sinceDays를 주면 그 기간 안의 것만. */
  listIssues(opts?: {
    source?: "server" | "client";
    limit?: number;
    sinceDays?: number;
  }): Promise<IssueLog[]>;
  /** olderThanDays보다 오래된 로그를 지운다(admin 수동 정리). 반환값 = 삭제된 행 수. */
  deleteOldIssues(olderThanDays: number): Promise<number>;

  // L4 사용자 메모리 (원장 + 증류 브레인)
  /** 사용자 행동 신호를 원장에 append. 증류는 호출부(memory service)가 수행. */
  appendUserSignal(sig: Omit<UserSignal, "id" | "createdAt">): Promise<void>;
  /** 재증류 소스 — 사용자 신호 로그 조회(최신순). */
  listUserSignals(
    userId: string,
    opts?: { exhibitionId?: string; limit?: number } & AdminRead,
  ): Promise<UserSignal[]>;
  /** 전시 전체 사용자 신호 조회(관리자 타임라인용) — userId로 안 좁힘. */
  listExhibitionSignals(
    exhibitionId: string,
    opts?: { limit?: number },
  ): Promise<UserSignal[]>;
  /** 증류된 종단 브레인 조회. 없으면 null. */
  getUserBrain(userId: string, opts?: AdminRead): Promise<UserBrain | null>;
  /** 증류된 브레인 upsert. */
  saveUserBrain(brain: UserBrain): Promise<void>;
  /** 증류된 브레인 전체 — 취향 × 행동 교차(운영 콘솔)용. 브레인은 크로스-전시라
   *  전시로 좁히지 않는다. */
  listUserBrains(): Promise<UserBrain[]>;
  /** 이 전시에서 회고(관람 마치기 → VisitDigest)를 남긴 사용자 id 목록.
   *  여정 퍼널의 마지막 단계 소스. */
  listReflectedUserIds(exhibitionId: string): Promise<string[]>;

  // users (nickname + OAuth auth)
  createUser(nickname: string): Promise<User>;
  /** 계정 목록(관리자용, 최신 가입순). */
  listUsers(opts?: { limit?: number; offset?: number }): Promise<User[]>;
  /** 계정 삭제(관리자, 그리고 본인 DELETE /api/me). 존재 안 하면 false.
   *  노트, 신호, 브레인, 동선, 브랜드 하트, 기기 토큰을 지우고 오류 로그와 이벤트의
   *  계정 연결을 끊는다. auth.users는 지우지 않는다(라우트가 한다). */
  deleteUser(id: string): Promise<boolean>;
  /** 이 계정과 같은 사람인 Supabase auth 사용자 id들(uuid 모양만). 없으면 빈 배열. */
  getAuthUserIds(id: string): Promise<string[]>;
  /** Sign in with Apple refresh token(0105)을 둔다(사용자당 하나, 덮어씀). 표가 없으면 경고만. */
  saveAppleRefreshToken(userId: string, refreshToken: string): Promise<void>;
  /** 저장된 Apple refresh token. 없거나 표가 없으면 null. 계정 삭제의 토큰 철회에만 쓴다. */
  getAppleRefreshToken(userId: string): Promise<string | null>;
  getUser(id: string, opts?: AdminRead): Promise<User | null>;
  getUserByNickname(nickname: string): Promise<User | null>;
  /** 닉네임 변경(로그인 후 언제든) — 다른 계정이 이미 쓰는 닉네임이면 null.
   *  대소문자 무시 중복 검사는 호출부(route)가 getUserByNickname으로 먼저
   *  한다 — 여기선 그 확인이 끝났다는 전제로 단순 업데이트만 한다. */
  updateNickname(id: string, nickname: string): Promise<User | null>;
  /** Find an OAuth-linked account by provider identity, or null. */
  getUserByProvider(
    provider: string,
    providerAccountId: string,
  ): Promise<User | null>;
  /** Create an account linked to an OAuth identity (nickname pre-deduped). */
  createOAuthUser(identity: OAuthIdentity): Promise<User>;

  // booth notes (signed-in personal records)
  listNotes(userId: string): Promise<BoothNote[]>;
  upsertNote(
    userId: string,
    boothId: string,
    input: BoothNoteInput,
    /** 이 쓰기의 확신 등급. interest(must·curious·pass) 또는 verdict(good·ok·bad)를
     *  실제로 바꾸는 쓰기일 때만 값(해제면 null)을 준다. undefined면 저장소가 기존
     *  judged_class를 건드리지 않는다(메모·사진만 고치는 등 interest·verdict 자체가
     *  안 바뀌는 쓰기) — 그래야 메모만 고칠 때 이미 답한 판정이 조용히 지워지지 않는다. */
    judgedClass: "confident" | "uncertain" | null | undefined,
  ): Promise<BoothNote>;
  /** 특정 부스 id 목록에 해당하는 모든 사용자의 노트(admin 데이터 이슈 계산용). */
  listNotesByBoothIds(boothIds: string[]): Promise<BoothNote[]>;
  /** 내 노트에 부스, 박람회, 대표 브랜드를 붙여서(마이페이지, 내보내기). 실패는 throw. */
  listNotesWithContext(userId: string): Promise<NoteWithContext[]>;

  // push (0067) — 보내기는 아직 없다.
  /** 같은 토큰이면 한 줄을 고친다. userId는 이번 요청의 로그인 상태 그대로(없으면 null). */
  upsertPushDevice(input: {
    token: string;
    environment: "sandbox" | "production";
    userId: string | null;
    anonId?: string;
    appVersion?: string;
  }): Promise<PushDevice>;
  /** 이 기기 토큰을 끊는다(revoked_at). 없으면 false. */
  revokePushDevice(token: string): Promise<boolean>;

  // brand hearts (0068)
  listBrandHearts(userId: string): Promise<BrandHeart[]>;
  /** 이미 있으면 그 줄을 돌려준다. 없는 브랜드면 null.
   *  source 기본은 direct. direct로 남기는데 booth 줄이 있으면 direct로 올린다(직접 남긴 뜻이 이긴다).
   *  booth로 남기는데 줄이 이미 있으면 그대로 둔다(direct를 booth로 내리지 않는다). */
  addBrandHeart(userId: string, exhibitorId: string, source?: BrandHeartSource): Promise<BrandHeart | null>;
  /** onlySource를 주면 그 출처의 줄만 지운다(부스 하트를 뺄 때 direct 줄을 지키려고). */
  removeBrandHeart(userId: string, exhibitorId: string, opts?: { onlySource?: BrandHeartSource }): Promise<boolean>;
  /** 브랜드 이름(exhibitor.canonical_name). 없는 id는 빠진다. */
  getExhibitorNames(exhibitorIds: string[]): Promise<Record<string, string>>;
  /** 이 브랜드들의 참가 중 박람회가 아직 안 끝난 것(end_date >= today). 부스 없는 참가도 포함. 서비스에 올린 행사만(0101). */
  listUpcomingParticipations(exhibitorIds: string[], today: string): Promise<UpcomingParticipation[]>;

  // notifications (0071) — 브랜드 알림. 전부 서비스 롤(잡과 /api/me/notifications가 로그인 확인 뒤 부른다).
  /** sinceIso 뒤에 생긴 참가 중 박람회가 아직 안 끝난 것(end_date >= today), withdrawn 제외. 부스 없는 참가 포함.
   *  **서비스에 올린 행사만**(0101). sinceIso 뒤에 올린 행사의 참가는 생긴 때와 상관없이 넣고, createdAt은
   *  둘 중 늦은 때(올린 때)로 준다 — 안 보이던 동안 남긴 하트도 알림을 받게. */
  listParticipationsCreatedSince(sinceIso: string, today: string): Promise<NewParticipation[]>;
  /** 이 브랜드들에 남긴 모든 사용자의 브랜드 하트(잡 전용). */
  listBrandHeartsForExhibitors(exhibitorIds: string[]): Promise<BrandHeart[]>;
  /** 계정에 묶이고 끊기지 않은 기기 토큰. */
  listActivePushDevices(userIds: string[]): Promise<PushDevice[]>;
  /** 계정에 묶이고 끊기지 않은 기기가 하나라도 있는 사용자 id(새 글 알림 대상 고르기, 0103). */
  listPushUserIds(): Promise<string[]>;
  /** 내 알림 설정. 줄이 없는 종류는 빠진다(= 켜짐). */
  getNotificationPrefs(userId: string): Promise<Partial<Record<NotificationKind, boolean>>>;
  setNotificationPref(userId: string, kind: NotificationKind, enabled: boolean): Promise<void>;
  /** 이 종류를 끈 사용자(userIds 중). */
  listNotificationOptOuts(kind: NotificationKind, userIds: string[]): Promise<string[]>;
  /** 이 종류를 직접 켠 사용자(userIds 중). 기본 꺼짐인 종류(new_article, 2026-12-10 Ted)는 이 목록만 받는다. */
  listNotificationOptIns(kind: NotificationKind, userIds: string[]): Promise<string[]>;
  /** 이미 있는 dedupe_key(keys 중). 드라이런이 "새로 생길 줄"을 셀 때 쓴다. */
  listExistingNotificationKeys(keys: string[]): Promise<string[]>;
  /** 넣는다. dedupe_key가 이미 있으면 조용히 건너뛰고, 실제로 들어간 줄만 돌려준다. */
  insertNotifications(rows: NotificationInsert[]): Promise<NotificationLog[]>;
  listQueuedNotifications(kind: NotificationKind): Promise<NotificationLog[]>;
  updateNotifications(
    ids: string[],
    patch: { status: NotificationStatus; batchId?: string; sentAt?: string; error?: string | null },
  ): Promise<void>;
  /** sinceIso 뒤에 이 종류 푸시를 실제로 받은(status sent) 사용자. 하루 한 번 묶기에 쓴다. */
  listUsersSentSince(kind: NotificationKind, userIds: string[], sinceIso: string): Promise<string[]>;
  /** 알림함: 내 줄 중 sinceIso 뒤, queued 빼고, 최신순. */
  listNotifications(userId: string, sinceIso: string): Promise<NotificationLog[]>;
  /** 읽음 표시. ids가 "all"이면 안 읽은 내 줄 전부. 고친 줄 수. */
  markNotificationsRead(userId: string, ids: string[] | "all"): Promise<number>;
  getJobCursor(job: string): Promise<string | null>;
  setJobCursor(job: string, at: string): Promise<void>;
  /** 부스 하나(가벼운 조회 — 목록 컬럼 + enrichment). getBoothDetail과 달리
   *  리뷰·이벤트·웰컴키트는 안 읽는다. 반응 판정 시 확신도 대조에 쓴다. */
  getBooth(id: string): Promise<Booth | null>;
  /** 전시 스코프 취향 정확도. */
  /** N회차 정확도 곡선의 재료 — 전 사용자·전 전시의 판정 노트.
   *  루프 B의 유일한 증거라 전시로 좁히지 않는다. */
  listJudgmentsForCurve(): Promise<CurveInput[]>;

  getTasteAccuracy(
    userId: string,
    exhibitionId: string,
  ): Promise<TasteAccuracy>;
  /** verdict가 있는데 아직 방문 기록(visitedAt)이 없는 부스는 존재할 수 없다 — verdict
   *  자체가 방문 기록이다(judgment-vocabulary §3-3). 그래서 되묻기 대상은 오직
   *  "visitedAt은 있는데 verdict가 없는" 부스뿐이다(레거시 행 + 현장에서 안 누른 것).
   *  관람 마치기용, 최대 limit개. */
  listPendingRetro(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]>;
  /** interest='must'로 찍어뒀는데 아직 안 간(visitedAt 없는) 부스 — 관람 마치기에서
   *  "여기 가봤어?"로 단정 없이 묻는 두 번째 되묻기 묶음(judgment-vocabulary §7-2).
   *  최대 limit개. */
  listMustNotVisited(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]>;
  /** Every visitor memo for booths in this exhibition (boothId + memo text).
   *  Powers crowd-sourced keyword extraction for onboarding. */
  listExhibitionNotes(
    exhibitionId: string,
  ): Promise<{ boothId: string; memo: string }[]>;

  // bookmarks
  listBookmarks(userId: string, opts?: AdminRead): Promise<Bookmark[]>;
  addBookmark(userId: string, input: BookmarkInput): Promise<Bookmark>;
  removeBookmark(userId: string, input: BookmarkInput): Promise<boolean>;

  // community
  listPosts(
    exhibitionId: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<Paginated<CommunityPost>>;
  createPost(
    userId: string,
    exhibitionId: string,
    input: CommunityPostInput,
  ): Promise<CommunityPost>;
  getPost(id: string): Promise<CommunityPost | null>;
  /**
   * Delete a post only if it belongs to the given account. Returns whether a
   * row was removed, plus any attached media so the caller can clean it up.
   */
  deletePost(id: string, userId: string): Promise<DeletePostResult>;
  /**
   * Report a post for abuse. Deduped per reporter session. Once
   * REPORT_HIDE_THRESHOLD distinct sessions report it, listPosts hides it.
   */
  reportPost(
    postId: string,
    sessionId: string,
    reason?: string,
  ): Promise<ReportResult>;

  // public survey (/survey)
  /** 한 사람 한 행 — 같은 (surveyId, respondentId)면 덮어쓴다. */
  upsertSurveyResponse(input: {
    surveyId: string;
    respondentId: string;
    answers: Record<string, string | string[]>;
    comment?: string | null;
    durationMs?: number | null;
  }): Promise<SurveyResponse>;
  /** 관리자 집계용 전체 응답. 실패는 던진다(빈 배열로 위장하지 않는다). */
  listSurveyResponses(surveyId: string): Promise<SurveyResponse[]>;

  // VOC 의견(0091) — 서비스 롤 전용. /api/feedback과 /admin/voc만 부른다.
  // 표가 아직 없으면(0091 적용 전) 던지지 않고 "not-ready"를 돌려준다. 그 밖의 실패는 던진다(0건으로 위장하지 않는다).
  /** 원문은 그대로 넣는다(앞뒤 공백 자르기는 API가 한다). source는 app, status는 new. */
  insertVocFeedback(row: NewVocFeedback): Promise<"saved" | "not-ready">;
  /** 최근 것 먼저 limit건. 사람이 뺀 줄(0098 removed_at)은 빼고 준다. */
  listVocFeedback(opts: { limit: number }): Promise<VocFeedback[] | "not-ready">;
  /** 없는 id면 null. 뺀 줄도 준다. */
  getVocFeedback(id: string): Promise<VocFeedback | null | "not-ready">;
  /** AI 주제 붙이기(0098)가 아직 안 읽은 줄(뺀 줄 빼고), 오래된 것 먼저. 칸이 없으면 "not-ready". */
  listVocForTopic(limit: number): Promise<VocFeedback[] | "not-ready">;
  /**
   * 주제 붙이기 결과. tags가 비어 있을 때만 [topic]을 넣고(빈칸 채우기, 사람이 붙인 건 덮지 않음), topic_checked_at은 늘 남긴다.
   */
  setVocTopic(id: string, topic: string | null): Promise<void>;
  /** VOC에서 빼기(0098). 지우지 않고 removed_at, removed_by를 남긴다. 없는 id면 null. */
  removeVocItem(id: string, by: string): Promise<VocFeedback | null | "not-ready">;
  /** 없는 id면 null. */
  setVocFeedbackStatus(id: string, status: VocStatus): Promise<VocFeedback | null | "not-ready">;
  /**
   * 앱 밖 출처(인스타 댓글 등)를 VOC로 옮긴다(0097). 같은 (source, sourceRef)가 이미 있으면 그 줄을 created=false로 돌려준다.
   * 원문(text)은 그대로 넣는다. 0097 적용 전이면 "not-ready".
   */
  addVocItem(row: NewVocItem): Promise<{ feedback: VocFeedback; created: boolean } | "not-ready">;
  // 방문객 메일 후보(0098 voc_mail) — 우편펭귄이 현황판 연락처에 없는 메일을 넣고, 맥 워커가 가른다.
  /** 같은 슬랙 글(channel, ts)이 이미 있으면 "duplicate". 표가 없으면 "not-ready". */
  saveVocMail(m: NewVocMail): Promise<"saved" | "duplicate" | "not-ready">;
  /** AI가 아직 안 가른 메일, 오래된 것 먼저. */
  listUncheckedVocMail(limit: number): Promise<VocMail[] | "not-ready">;
  setVocMailVerdict(id: string, verdict: "visitor" | "brand" | "other"): Promise<void>;
  linkVocMailToVoc(id: string, vocFeedbackId: string): Promise<void>;
  /** VOC로 안 간 메일 가운데 before보다 먼저 받은 것을 limit개까지 센다. apply면 지운다(lib/voc/cleanup.ts). */
  deleteStaleVocMail(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready">;

  // 인스타 댓글(0097) — 서비스 롤 전용. 웹훅이 넣고, 맥 워커(worker/voc.ts)가 고르고, /admin/voc가 읽는다.
  /** 원문을 그대로 넣는다. 같은 댓글 id가 이미 있으면 "duplicate"(웹훅 재전송). 표가 없으면 "not-ready". */
  saveIgComment(c: NewIgComment): Promise<"saved" | "duplicate" | "not-ready">;
  getIgComment(commentId: string): Promise<IgComment | null | "not-ready">;
  /**
   * unchecked: AI가 아직 안 읽은 댓글, 오래된 것 먼저.
   * not-in-voc: VOC로 안 간 댓글, 최근 것 먼저(관리자 "VOC로 안 간 댓글").
   */
  listIgComments(opts: { filter: "unchecked" | "not-in-voc"; limit: number }): Promise<IgComment[] | "not-ready">;
  /** AI가 고른 결과를 남긴다(ai_checked_at = 지금). */
  setIgCommentVerdict(commentId: string, v: { verdict: "voc" | "skip"; reason: string | null }): Promise<void>;
  /** VOC로 올라간 줄을 잇는다. pickedBy는 "ai" 또는 관리자 메일. */
  linkIgCommentToVoc(commentId: string, vocFeedbackId: string, pickedBy: string): Promise<void>;
  /** VOC에서 뺀 댓글을 "VOC로 안 간 댓글"로 되돌린다(90일 지우기 대상). */
  unlinkIgComment(commentId: string): Promise<void>;
  /** VOC에서 뺀 메일의 잇기를 푼다. 메일 후보로 돌아가 90일 지우기 대상이 된다. */
  unlinkVocMail(mailId: string): Promise<void>;
  /**
   * 뺀 지 오래된 앱 밖 출처 VOC 줄을 지운다(인스타 댓글, DM, 메일, 브랜드 답장. 앱 안 의견은 뺄 수 없어 대상 아님).
   * 칸이 없으면 "not-ready".
   */
  deleteStaleRemovedVoc(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready">;
  /**
   * VOC로 안 간 댓글 가운데 before보다 먼저 받은 것을 limit개까지 센다. apply면 지운다(lib/voc/cleanup.ts).
   */
  deleteStaleIgComments(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready">;

  // analytics
  /** `userId`는 로그인 사용자 id. 취향 세그먼트 × 행동 교차 분석의 조인 키이므로
   *  로그인 상태면 반드시 함께 넘긴다(누락되면 소급 복구가 불가능하다). */
  recordAnalytics(
    sessionId: string,
    exhibitionId: string,
    input: AnalyticsEventInput,
    userId?: string | null,
  ): Promise<void>;
  analyticsHeatmap(
    exhibitionId: string,
  ): Promise<{ x: number; y: number; weight: number }[]>;
  analyticsPopular(
    exhibitionId: string,
    limit?: number,
  ): Promise<
    { boothId: string; name: string; views: number; arrivals: number }[]
  >;
  analyticsFlow(
    exhibitionId: string,
  ): Promise<{ from: string; to: string; count: number }[]>;
  analyticsConversion(
    exhibitionId: string,
  ): Promise<{ stage: string; count: number; rate: number }[]>;
  _allAnalytics?(exhibitionId: string): Promise<AnalyticsEvent[]>;
  /** 이름 붙은 앱 이벤트 묶음(0066). event_id가 이미 있으면 건너뛴다. 텔레메트리라 실패는
   *  로그만 남긴다(화면을 막지 않는다). */
  recordAppEvents(rows: AppEventRow[]): Promise<void>;
  /** 운영 콘솔 "앱 이벤트": since 이후 앱 이벤트(type app), 최신순 limit개. */
  listAppEventsSince(sinceIso: string, limit: number): Promise<AppEventBrief[]>;
  /**
   * 지표부엉이: [fromIso, toIso) 사이에 받은 앱 이벤트(type app) 전부. 페이지를 넘겨 끝까지 읽고 실패는 던진다
   * (잘린 결과를 "0건"으로 읽으면 측정 점검이 거짓 경보를 낸다). exhibitionId를 주면 그 박람회 것만.
   */
  listAppEventStats(fromIso: string, toIso: string, opts?: { exhibitionId?: string }): Promise<AppEventStat[]>;
  /** 지표부엉이: [fromIso, toIso) 사이에 만든 계정(app_user). 실패는 던진다. */
  listAccountsCreated(fromIso: string, toIso: string): Promise<NewAccount[]>;
}
