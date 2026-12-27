import { isExhibitionPublished, isMissingPublishColumn, PublishGateNotReadyError } from "@/lib/exhibition/publish";
import { isMissingVisitorInfoColumn, readVisitorInfo, VisitorInfoNotReadyError } from "@/lib/exhibition/visitor-info";
import type { AuditContext, ChangeEntry } from "@/lib/audit/diff";
import { diffFields } from "@/lib/audit/diff";
import { AUDIT_SPECS } from "@/lib/audit/entities";
import type { CurveInput } from "@/lib/memory/learning-curve";
import { uid } from "@/lib/utils";
import { inPublicRead } from "@/lib/supabase/public-read";
import { FLOORPLANS } from "@/lib/floorplans";
import { compareCardNewsBrands } from "@/lib/card-news/model";
import { carryIdentity } from "@/lib/exhibitor/merge";
import { computeJourneyFunnel } from "@/lib/admin/journey-funnel";
import { computeFlowEdges } from "@/lib/admin/flow";
import { REPORT_HIDE_THRESHOLD } from "@/lib/constants";
import { deriveValueTags } from "@/lib/values/derive";
import {
  createAnonClient,
  createBearerClient,
  createServerClient,
  createServiceClient,
  getRequestBearerToken,
} from "@/lib/supabase/server";
import { computeTasteAccuracy, type TasteAccuracy } from "@/lib/memory/taste";
import type {
  AdminRead,
  ListBoothQuery,
  Repository,
} from "@/lib/repositories/types";
import type {
  AnalyticsEvent,
  AppEventRow,
  AppEventBrief,
  AppEventStat,
  NewAccount,
  PushDevice,
  BrandHeart,
  BrandHeartSource,
  NewParticipation,
  NotificationInsert,
  NotificationKind,
  NotificationLog,
  NotificationStatus,
  UpcomingParticipation,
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
  AnalyticsType,
  Booth,
  BoothListItem,
  BoothDetail,
  BoothEnrichment,
  BoothShortSummary,
  BoothShortSummaryPatch,
  BoothValueTag,
  BoothEvent,
  Bookmark,
  BookmarkTarget,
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
  AssetTag,
  AutoTagBatch,
  BrandTag,
  BrandTagDetail,
  TagCandidate,
  TagCandidateResolution,
  TagCandidateStatus,
  TagEvidence,
  TagReviewLog,
  TagReviewQueue,
  TagReviewTarget,
  TagVerdictInput,
  TaxonomyTag,
  OpsTemplate,
  OpsTemplateInput,
  OpsTemplateStep,
  OpsFairPlan,
  OpsFairPlanPatch,
  CardNewsEpisode,
  CardNewsEpisodeBrand,
  CardNewsEpisodePatch,
  BotHeartbeat,
  NewBotHeartbeat,
  DevItemDeferral,
  TestflightBuildRow,
  CardNewsBrandPatch,
  CommunityPost,
  DeletePostResult,
  ReportResult,
  CompanionType,
  Exhibition,
  ExhibitionDetail,
  ExhibitionPublishState,
  ExhibitionVisitorInfo,
  ExhibitionTips,
  Hall,
  IssueLog,
  MovementPreference,
  Paginated,
  Review,
  RouteLeg,
  RoutePlan,
  RouteStatus,
  SharedRoute,
  User,
  OAuthIdentity,
  SignalKind,
  UserBrain,
  UserPreference,
  UserSignal,
  VisitDigest,
  VisitPurpose,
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
import { MissingTableError } from "@/lib/repositories/errors";
import { profileFieldId } from "@/lib/brands/profile";
import {
  buildReviewQueue,
  checkReplacement,
  planAddBrandTag,
  collectTagPaths,
  normalizeTagQuery,
  planVerdict,
  searchTaxonomy,
  type TaxonomySearchOpts,
} from "@/lib/tags/review";
import type { PrimaryBrandLink, TagCandidateResult, TagVerdictResult } from "@/lib/repositories/types";
import type { ExhibitorPlan, Ref } from "@/lib/exhibitor/plan";
import { moveChangeEntries, type MovePlan } from "@/lib/exhibitor/move";
import { exhibitionIdFor } from "@/lib/exhibition/id";
import { applyNoteInput, heartOf, type NoteState } from "@/lib/notes/apply";
import {
  emptyContact,
  emptyOutreach,
  emptyPermission,
  mergeContactPatch,
  mergeOutreachPatch,
  mergePermissionPatch,
} from "@/lib/brands/contact";
import type {
  AnalyticsEventInput,
  BookmarkInput,
  BoothEnrichmentPatch,
  BrandContactLogInput,
  BrandContactPatch,
  BrandOutreachPatch,
  ParticipantPermissionPatch,
  BoothInput,
  BoothNoteInput,
  CommunityPostInput,
  EventInput,
  ExhibitionInput,
  ReviewInput,
  RoutePatch,
  RoutePublishInput,
  UserPreferenceInput,
  WelcomeKitInput,
} from "@/lib/schemas";

type SupabaseClient = Awaited<ReturnType<typeof createServerClient>>;
type Row = Record<string, unknown>;

function now(): string {
  return new Date().toISOString();
}

/**
 * 쓰기 결과 게이트. PostgREST는 실패해도 예외를 던지지 않고 `{ data: null, error }`를
 * 돌려주므로, error를 안 보면 실패가 조용히 성공으로 위장된다(FK 위반·스키마 드리프트가
 * 201 응답으로 나가고 로그에도 안 남는다). 도메인 쓰기는 전부 이걸 통과시킨다.
 */
type WriteResult<T> = {
  data: T | null;
  error: { message: string; code?: string } | null;
};

/** 대상 행이 없을 수 있는 쓰기(update/delete). 에러만 던지고 미매치는 null. */
/** PostgREST의 `.in()`은 값을 전부 URL에 담는다. 전시 하나치 부스 id(서울일러스트
 *  레이션페어는 914개)를 한 번에 넣으면 요청 URL이 10KB에 가까워져 길이 상한에
 *  걸리는데, **실패해도 예외가 아니라 data:null로 돌아오므로 `?? []`가 그걸 "0건"
 *  으로 위장한다.** 쓰기의 wrote() 게이트가 막는 것과 같은 종류의 침묵이다.
 *
 *  나눠서 부르고 합친다. 그리고 어느 조각이든 에러면 던진다 — 조용히 비는 것보다
 *  시끄럽게 실패하는 편이 낫다. enrichment가 조용히 비면 로미의 근거 카드가
 *  통째로 사라지고, 인입은 그걸 "빈 칸"으로 오해해 사람이 쓴 값을 덮어쓴다. */
const IN_CHUNK = 200;
async function inChunks<T>(
  ids: string[],
  what: string,
  run: (slice: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    slices.push(ids.slice(i, i + IN_CHUNK));
  }
  // 병렬 — 순차로 돌리면 부스 900개짜리 전시에서 왕복이 5번 쌓여 방문객 지도가
  // 그만큼 느려진다(측정: 342ms → 812ms). 조각끼리 의존이 없으니 같이 던진다.
  const results = await Promise.all(slices.map((slice) => run(slice)));
  const out: T[] = [];
  for (const [i, { data, error }] of results.entries()) {
    if (error) {
      throw new Error(
        `${what} 조회 실패(조각 ${i + 1}/${slices.length}, ${ids.length}건 중): ${String(
          (error as { message?: string })?.message ?? error,
        )}`,
      );
    }
    out.push(...(data ?? []));
  }
  return out;
}

function maybeWrote<T>(res: WriteResult<T>, what: string): T | null {
  if (res.error) {
    throw new Error(
      `${what} 실패: ${res.error.message}${res.error.code ? ` (${res.error.code})` : ""}`,
    );
  }
  return res.data;
}

/** 반드시 행이 남아야 하는 쓰기(insert/upsert). */
function wrote<T>(res: WriteResult<T>, what: string): T {
  const data = maybeWrote(res, what);
  if (data == null) throw new Error(`${what} 실패: 저장된 행이 없습니다`);
  return data;
}

/** 테이블 전체를 페이지를 넘겨 끝까지 읽는다. PostgREST는 한 번에 1천 행까지만 준다 —
 *  잘린 채 돌려주면 "없음"이 "다 읽었음"으로 위장된다. 실패는 던진다(`?? []` 금지). */
async function readAll<T>(
  run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) throw new Error(`${what} 조회 실패: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

function toSurveyResponse(r: Row): SurveyResponse {
  return {
    surveyId: r.survey_id as string,
    respondentId: r.respondent_id as string,
    answers: (r.answers ?? {}) as Record<string, string | string[]>,
    comment: (r.comment as string | null) ?? null,
    durationMs: (r.duration_ms as number | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function toVocFeedback(r: Row): VocFeedback {
  return {
    id: String(r.id),
    createdAt: String(r.created_at),
    source: r.source as VocFeedback["source"],
    entry: (r.entry as VocFeedback["entry"]) ?? null,
    platform: (r.platform as VocFeedback["platform"]) ?? null,
    appVersion: (r.app_version as string | null) ?? null,
    exhibitionSlug: (r.exhibition_slug as string | null) ?? null,
    screen: (r.screen as string | null) ?? null,
    userId: (r.user_id as string | null) ?? null,
    deviceId: (r.device_id as string | null) ?? null,
    text: String(r.text ?? ""),
    status: r.status as VocStatus,
    tags: Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : [],
    // 0097 적용 전이면 칸이 없어 undefined로 온다 — null로 둔다.
    sourceRef: (r.source_ref as string | null | undefined) ?? null,
    addedBy: (r.added_by as string | null | undefined) ?? null,
    author: (r.author as string | null | undefined) ?? null,
    removedAt: (r.removed_at as string | null | undefined) ?? null,
    removedBy: (r.removed_by as string | null | undefined) ?? null,
    topicCheckedAt: (r.topic_checked_at as string | null | undefined) ?? null,
  };
}

function toVocMail(r: Row): VocMail {
  return {
    id: String(r.id),
    receivedAt: String(r.received_at),
    sender: String(r.sender ?? ""),
    subject: (r.subject as string | null) ?? null,
    body: String(r.body ?? ""),
    channel: String(r.channel ?? ""),
    ts: String(r.ts ?? ""),
    aiVerdict: (r.ai_verdict as VocMail["aiVerdict"]) ?? null,
    aiCheckedAt: (r.ai_checked_at as string | null) ?? null,
    vocFeedbackId: (r.voc_feedback_id as string | null) ?? null,
  };
}

function toIgComment(r: Row): IgComment {
  return {
    commentId: String(r.comment_id),
    mediaId: (r.media_id as string | null) ?? null,
    parentId: (r.parent_id as string | null) ?? null,
    fromId: (r.from_id as string | null) ?? null,
    fromUsername: (r.from_username as string | null) ?? null,
    text: String(r.text ?? ""),
    receivedAt: String(r.received_at),
    aiVerdict: (r.ai_verdict as IgComment["aiVerdict"]) ?? null,
    aiReason: (r.ai_reason as string | null) ?? null,
    aiCheckedAt: (r.ai_checked_at as string | null) ?? null,
    vocFeedbackId: (r.voc_feedback_id as string | null) ?? null,
    pickedBy: (r.picked_by as string | null) ?? null,
  };
}

/** 큰 배열을 나눠 넣는다(요청 본문 크기). */
async function insertChunked(
  rows: Row[],
  what: string,
  run: (slice: Row[]) => PromiseLike<WriteResult<unknown[]>>,
): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const res = await run(rows.slice(i, i + 500));
    n += (wrote(res, what) as unknown[]).length;
  }
  return n;
}

/**
 * 텔레메트리 전용. 유실돼도 사용자 요청을 깨뜨리진 않지만, `wrote`와 달리 조용히 넘기지
 * 않고 반드시 흔적을 남긴다.
 */
function loggedWrite(
  res: { error: { message: string } | null },
  what: string,
): void {
  if (res.error) console.error(`[repo] ${what} 실패: ${res.error.message}`);
}

// snake_case 키셋 페이지네이션. MockRepository.paginate 와 동일 의미.
function paginate<T extends { id: string }>(
  items: T[],
  cursor?: string,
  limit = 50,
): Paginated<T> {
  const start = cursor ? items.findIndex((i) => i.id === cursor) + 1 : 0;
  const slice = items.slice(start, start + limit);
  const nextCursor =
    start + limit < items.length ? (slice[slice.length - 1]?.id ?? null) : null;
  return { data: slice, nextCursor };
}

// --- row → 도메인 매퍼 ------------------------------------------------------

function str(v: unknown): string {
  return v == null ? "" : String(v);
}
/** Nullable text column → string | undefined (keeps optional fields absent). */
/** 마이그레이션 적용 전이라 표가 없는 에러인지(Postgres 42P01, PostgREST 스키마 캐시 PGRST205). */
function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}
/** 칸이 없는 에러인지(Postgres 42703, PostgREST 스키마 캐시 PGRST204). 0093 commit_sha 적용 전. */
function isMissingColumn(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

function mapSalesDeal(r: Row): SalesDeal {
  return {
    id: str(r.id),
    exhibitorId: r.exhibitor_id == null ? null : String(r.exhibitor_id),
    counterpart: str(r.counterpart),
    kind: str(r.kind) as SalesDeal["kind"],
    product: str(r.product) as SalesDeal["product"],
    tier: (r.tier == null ? "pilot" : String(r.tier)) as SalesDeal["tier"],
    exhibitionId: r.exhibition_id == null ? null : String(r.exhibition_id),
    stage: str(r.stage) as SalesDeal["stage"],
    stageEnteredAt: str(r.stage_entered_at ?? r.created_at),
    status: str(r.status) as SalesDeal["status"],
    lostReason: r.lost_reason == null ? null : String(r.lost_reason),
    disclosureCheckedAt: r.disclosure_checked_at == null ? null : String(r.disclosure_checked_at),
    quotedKrw: r.quoted_krw == null ? null : Number(r.quoted_krw),
    nextDueOn: r.next_due_on == null ? null : String(r.next_due_on),
    note: r.note == null ? null : String(r.note),
    createdBy: r.created_by == null ? null : String(r.created_by),
    updatedBy: r.updated_by == null ? null : String(r.updated_by),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapSalesPayment(r: Row): SalesDealPayment {
  return {
    id: str(r.id),
    dealId: str(r.deal_id),
    kind: str(r.kind) as SalesDealPayment["kind"],
    amountKrw: num(r.amount_krw),
    receivedOn: str(r.received_on),
    withholdingReceiptOn: r.withholding_receipt_on == null ? null : String(r.withholding_receipt_on),
    note: r.note == null ? null : String(r.note),
    createdBy: r.created_by == null ? null : String(r.created_by),
    createdAt: str(r.created_at),
  };
}

function isUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

function optStr(v: unknown): string | undefined {
  return v == null || v === "" ? undefined : String(v);
}
function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v ?? 0);
}
function strArr(v: unknown): string[] {
  return Array.isArray(v) ? (v as unknown[]).map((x) => String(x)) : [];
}

/** booth_enrichment 행 → BoothEnrichment(굿즈/요약/팁 + 근거 카드 저작 필드). */
function mapEnrichment(e: Row): BoothEnrichment {
  const und = (v: unknown) => (v == null ? undefined : String(v));
  const valueTags = Array.isArray(e.value_tags)
    ? (e.value_tags as Record<string, unknown>[]).map((v): BoothValueTag => ({
        slug: String(v.slug),
        strength: Number(v.strength) || 0,
      }))
    : undefined;
  const reasons =
    e.recommendation_reasons && typeof e.recommendation_reasons === "object"
      ? (e.recommendation_reasons as Record<string, string>)
      : undefined;
  return {
    goodsKeywords: strArr(e.goods_keywords),
    themeTags: strArr(e.theme_tags),
    summary: und(e.summary),
    tips: und(e.tips),
    sourceUrl: und(e.source_url),
    valueTags: valueTags?.length ? valueTags : undefined,
    roamInterpretation: und(e.roam_interpretation),
    recommendationReasons:
      reasons && Object.keys(reasons).length ? reasons : undefined,
    thingsToDo: strArr(e.things_to_do).length
      ? strArr(e.things_to_do)
      : undefined,
    timing: strArr(e.timing).length ? strArr(e.timing) : undefined,
    memoryHooks: strArr(e.memory_hooks).length
      ? strArr(e.memory_hooks)
      : undefined,
    conversationPrompts: strArr(e.conversation_prompts).length
      ? strArr(e.conversation_prompts)
      : undefined,
    confidence: und(e.confidence) as BoothEnrichment["confidence"],
  };
}

/** booth_short_summary 행(0104) → BoothShortSummary. */
function mapShortSummary(r: Row): BoothShortSummary {
  const src = optStr(r.input_source);
  return {
    boothId: str(r.booth_id),
    text: typeof r.text === "string" ? r.text : "",
    origin: r.origin === "edited" ? "edited" : "auto",
    hidden: r.hidden === true,
    tagLine: optStr(r.tag_line) ?? null,
    issues: strArr(r.issues),
    inputSource:
      src === "brand_sent" || src === "brand" || src === "summary" || src === "original" ? src : null,
    inputHash: optStr(r.input_hash) ?? null,
    generatedAt: optStr(r.generated_at) ?? null,
    updatedAt: str(r.updated_at),
    updatedBy: optStr(r.updated_by) ?? null,
  };
}

/** enrichment을 부스에 붙이고 가치 태그를 재파생(수동 valueTags 우선). */
function attachEnrichment(booth: BoothListItem, e: Row): void {
  booth.enrichment = mapEnrichment(e);
  booth.valueTags = deriveValueTags({
    categorySlugs: booth.tags,
    goodsKeywords: booth.enrichment.goodsKeywords,
    tips: booth.enrichment.tips,
    manual: booth.enrichment.valueTags,
  });
}

function mapExhibition(r: Row): Exhibition {
  return {
    id: str(r.id),
    slug: str(r.slug),
    name: str(r.name),
    venue: str(r.venue),
    description: str(r.description),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    coverImageUrl:
      r.cover_image_url == null ? undefined : String(r.cover_image_url),
    mapImageUrl: r.map_image_url == null ? undefined : String(r.map_image_url),
    // 도면이 등록된 박람회는 지도 크기를 도면에서 읽는다. DB map_width/height는 도면 없는 박람회만 쓴다(두 곳이 어긋나지 않게).
    mapWidth: FLOORPLANS[str(r.slug)]?.width ?? num(r.map_width),
    mapHeight: FLOORPLANS[str(r.slug)]?.height ?? num(r.map_height),
    tips: (r.tips ?? {}) as ExhibitionTips,
    organizerId: r.organizer_id == null ? undefined : String(r.organizer_id),
    createdAt: str(r.created_at),
    // 0101 전에는 select("*")에 칸이 없다 → undefined(예전처럼 보임). 뒤에는 null(안 올림) 또는 시각.
    ...("published_at" in r ? { publishedAt: r.published_at == null ? null : String(r.published_at) } : {}),
    // 0102 전에는 칸이 없다 → 키도 없다. 뒤에는 null(모름) 또는 관람 안내. 모양이 어긋나면 null로 읽는다.
    ...("visitor_info" in r ? { visitorInfo: readVisitorInfo(r.visitor_info) ?? null } : {}),
  };
}

function mapPublishState(r: Row): ExhibitionPublishState {
  return {
    id: str(r.id),
    publishedAt: r.published_at == null ? null : String(r.published_at),
    publishedBy: r.published_by == null ? null : String(r.published_by),
  };
}

function mapHall(r: Row): Hall {
  return {
    id: str(r.id),
    exhibitionId: str(r.exhibition_id),
    name: str(r.name),
    floor: num(r.floor),
    sort: num(r.sort),
  };
}

function mapCategory(r: Row): Category {
  return {
    id: str(r.id),
    slug: str(r.slug),
    name: str(r.name),
    color: str(r.color),
    icon: str(r.icon),
  };
}

// Columns needed to render a booth in lists / on the map / for recommendation —
// everything EXCEPT the heavy detail-only fields (long_description, images).
// Those load only on the booth detail (getBoothDetail), so list/map queries stay
// lean. mapBooth defaults the omitted fields to "" / [].
const BOOTH_LIST_COLS =
  "id,exhibition_id,hall_id,category_id,code,kind,name,company,aliases,description,images,logo_url,instagram_url,website_url,tags,x,y,popularity,created_at";

// --- 취향 태그(0083) ----------------------------------------------------------

function numOrNull(v: unknown): number | null {
  return v == null ? null : Number(v);
}

function mapTaxonomyTag(r: Row): TaxonomyTag {
  return {
    id: str(r.id),
    axis: str(r.axis) as TaxonomyTag["axis"],
    facet: (r.facet as TaxonomyTag["facet"]) ?? null,
    parentId: (r.parent_id as string | null) ?? null,
    nameKo: (r.name_ko as string | null) ?? null,
    nameEn: (r.name_en as string | null) ?? null,
    synonymsKo: strArr(r.synonyms_ko),
    source: str(r.source) as TaxonomyTag["source"],
    sourceId: (r.source_id as string | null) ?? null,
    depth: num(r.depth),
    selectable: r.selectable !== false,
    deprecatedBy: (r.deprecated_by as string | null) ?? null,
    version: str(r.version),
  };
}

function taxonomyRow(t: TaxonomyTag, at: string): Row {
  return {
    id: t.id,
    axis: t.axis,
    facet: t.facet,
    parent_id: t.parentId,
    name_ko: t.nameKo,
    name_en: t.nameEn,
    synonyms_ko: t.synonymsKo,
    source: t.source,
    source_id: t.sourceId,
    depth: t.depth,
    selectable: t.selectable,
    deprecated_by: t.deprecatedBy,
    version: t.version,
    updated_at: at,
  };
}

function mapEvidence(v: unknown): TagEvidence[] {
  return Array.isArray(v) ? (v as TagEvidence[]) : [];
}

function mapBrandTag(r: Row): BrandTag {
  return {
    id: str(r.id),
    exhibitorId: str(r.exhibitor_id),
    tagId: str(r.tag_id),
    confidence: numOrNull(r.confidence),
    evidence: mapEvidence(r.evidence),
    source: str(r.source) as BrandTag["source"],
    verdict: str(r.verdict) as BrandTag["verdict"],
    replacementTagId: (r.replacement_tag_id as string | null) ?? null,
    reviewedAt: (r.reviewed_at as string | null) ?? null,
    reviewedBy: (r.reviewed_by as string | null) ?? null,
    taxonomyVersion: (r.taxonomy_version as string | null) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapAssetTag(r: Row): AssetTag {
  return { ...mapBrandTag(r), assetId: str(r.asset_id) };
}

function mapTagCandidate(r: Row): TagCandidate {
  return {
    id: str(r.id),
    label: str(r.label),
    axis: (r.axis as TagCandidate["axis"]) ?? null,
    facet: (r.facet as TagCandidate["facet"]) ?? null,
    parentId: (r.parent_id as string | null) ?? null,
    exhibitorId: (r.exhibitor_id as string | null) ?? null,
    assetId: (r.asset_id as string | null) ?? null,
    confidence: numOrNull(r.confidence),
    evidence: mapEvidence(r.evidence),
    status: str(r.status) as TagCandidate["status"],
    mergedInto: (r.merged_into as string | null) ?? null,
    resolvedAt: (r.resolved_at as string | null) ?? null,
    resolvedBy: (r.resolved_by as string | null) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function reviewLogRow(kind: TagReviewTarget, log: Omit<TagReviewLog, "id" | "targetKind">): Row {
  return {
    id: uid("tlog"),
    target_kind: kind,
    target_id: log.targetId,
    exhibitor_id: log.exhibitorId,
    tag_id: log.tagId,
    verdict: log.verdict,
    replacement_tag_id: log.replacementTagId,
    prior_verdict: log.priorVerdict,
    prior_source: log.priorSource,
    prior_confidence: log.priorConfidence,
    actor: log.actor,
    created_at: log.createdAt,
  };
}

/** ilike 틀: 글자 사이마다 %를 넣어 띄어쓰기가 달라도 걸리게 한다. 정확한 순위는 searchTaxonomy가 다시 매긴다. */
function looseLikePattern(q: string): string {
  const chars = [...normalizeTagQuery(q)].map((c) => (/[%_\\]/.test(c) ? `\\${c}` : c));
  return `%${chars.join("%")}%`;
}

/** 브랜드 태그 판단 칸(lib/tags/review.ts VerdictPlan.patch) → 행. */
function verdictRow(patch: Pick<BrandTag, "verdict" | "replacementTagId" | "reviewedAt" | "reviewedBy">, at: string): Row {
  return {
    verdict: patch.verdict,
    replacement_tag_id: patch.replacementTagId,
    reviewed_at: patch.reviewedAt,
    reviewed_by: patch.reviewedBy,
    updated_at: at,
  };
}

/** ops_task 행 → OpsTask(0079). due_on은 date라 'YYYY-MM-DD'로 온다. */
function mapOpsTask(r: Row): OpsTask {
  return {
    id: str(r.id),
    title: str(r.title),
    dueOn: str(r.due_on).slice(0, 10),
    exhibitionId: (r.exhibition_id as string | null) ?? null,
    assignee: (r.assignee as string | null) ?? null,
    status: str(r.status) as OpsTask["status"],
    // 0081 전 행에는 칸이 없다 — 그때 줄은 전부 넣은 것이다.
    picked: r.picked !== false,
    source: str(r.source) as OpsTask["source"],
    recipeKey: (r.recipe_key as string | null) ?? null,
    slackTs: (r.slack_ts as string | null) ?? null,
    slackNo: typeof r.slack_no === "number" ? r.slack_no : null,
    doneAt: (r.done_at as string | null) ?? null,
    doneBy: (r.done_by as string | null) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

/** ops_template.steps(jsonb) → 단계. 모양이 틀린 단계는 던진다(조용히 빼면 틀이 줄어든 것처럼 보인다). */
function mapTemplateSteps(raw: unknown, id: string): OpsTemplateStep[] {
  if (!Array.isArray(raw)) throw new Error(`틀 ${id}의 단계가 배열이 아니에요`);
  return raw.map((x, i) => {
    const s = x as Partial<OpsTemplateStep>;
    if (typeof s.key !== "string" || typeof s.title !== "string" || (s.from !== "start" && s.from !== "end") || typeof s.offset !== "number") {
      throw new Error(`틀 ${id}의 ${i + 1}번째 단계 모양이 틀려요`);
    }
    const assignee = typeof s.assignee === "string" && s.assignee.trim() ? s.assignee.trim() : null;
    return { key: s.key, title: s.title, from: s.from, offset: s.offset, ...(assignee ? { assignee } : {}) };
  });
}

function mapOpsTemplate(r: Row): OpsTemplate {
  return {
    id: str(r.id),
    name: str(r.name),
    steps: mapTemplateSteps(r.steps, str(r.id)),
    isDefault: r.is_default === true,
    position: typeof r.position === "number" ? r.position : 0,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapOpsFairPlan(r: Row): OpsFairPlan {
  return {
    exhibitionId: str(r.exhibition_id),
    templateId: (r.template_id as string | null) ?? null,
    status: str(r.status) as OpsFairPlan["status"],
    skipped: Array.isArray(r.skipped) ? (r.skipped as unknown[]).filter((x): x is string => typeof x === "string") : [],
    slackTs: (r.slack_ts as string | null) ?? null,
    confirmedAt: (r.confirmed_at as string | null) ?? null,
    confirmedBy: (r.confirmed_by as string | null) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

/** card_news_episode 행 → 편(0084). 브랜드 줄은 따로 붙인다. */
function mapCardNewsEpisode(r: Row, brands: CardNewsEpisodeBrand[]): CardNewsEpisode {
  return {
    id: str(r.id),
    exhibitionId: str(r.exhibition_id),
    no: num(r.no),
    title: str(r.title),
    status: str(r.status) as CardNewsEpisode["status"],
    slideCount: numOrNull(r.slide_count),
    plannedAt: (r.planned_at as string | null) ?? null,
    // 0100 적용 전엔 칸이 없어 false로 읽는다.
    plannedTentative: r.planned_tentative === true,
    postedAt: (r.posted_at as string | null) ?? null,
    permalink: (r.permalink as string | null) ?? null,
    mediaId: (r.media_id as string | null) ?? null,
    exportDir: (r.export_dir as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    // 0110 적용 전엔 칸이 없어 undefined로 둔다(정하지 않음과 같게 읽힌다).
    ...(r.publish_via !== undefined ? { publishVia: (r.publish_via as CardNewsEpisode["publishVia"]) ?? null } : {}),
    ...(r.slides_seen_sha256 !== undefined
      ? {
          slidesSeen:
            r.slides_seen_sha256 && r.slides_seen_at
              ? { sha256: str(r.slides_seen_sha256), count: num(r.slides_seen_count), at: str(r.slides_seen_at) }
              : null,
        }
      : {}),
    // 0111 적용 전엔 칸이 없어 undefined로 둔다(화면이 알림 안 함 고르기를 숨긴다).
    ...(r.post_notify_skip !== undefined ? { postNotifySkip: r.post_notify_skip === true } : {}),
    brands,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

/** card_news_episode_brand 행(+ exhibition_participant(display_name)) → 브랜드 줄. */
function mapCardNewsBrand(r: Row): CardNewsEpisodeBrand {
  const p = r.exhibition_participant as { display_name?: string } | null | undefined;
  return {
    episodeId: str(r.episode_id),
    participantId: str(r.participant_id),
    name: p?.display_name ?? "",
    slideNo: numOrNull(r.slide_no),
    confirm: str(r.confirm) as CardNewsEpisodeBrand["confirm"],
    // 0111 적용 전엔 칸이 없어 undefined로 둔다(근거 고르기와 편 알림 기록을 숨긴다).
    ...(r.confirm_basis !== undefined ? { confirmBasis: (r.confirm_basis as CardNewsEpisodeBrand["confirmBasis"]) ?? null } : {}),
    ...(r.notified_at !== undefined
      ? { notifiedAt: (r.notified_at as string | null) ?? null, notifiedVia: (r.notified_via as CardNewsEpisodeBrand["notifiedVia"]) ?? null }
      : {}),
    note: (r.note as string | null) ?? null,
    updatedAt: str(r.updated_at),
  };
}

/** 편 고치기 → 행. 안 보낸 칸은 넣지 않는다. */
function cardNewsEpisodeRow(patch: CardNewsEpisodePatch): Row {
  const row: Row = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.slideCount !== undefined) row.slide_count = patch.slideCount;
  if (patch.plannedAt !== undefined) row.planned_at = patch.plannedAt;
  if (patch.plannedTentative !== undefined) row.planned_tentative = patch.plannedTentative;
  if (patch.postedAt !== undefined) row.posted_at = patch.postedAt;
  if (patch.permalink !== undefined) row.permalink = patch.permalink;
  if (patch.mediaId !== undefined) row.media_id = patch.mediaId;
  if (patch.exportDir !== undefined) row.export_dir = patch.exportDir;
  if (patch.note !== undefined) row.note = patch.note;
  if (patch.publishVia !== undefined) row.publish_via = patch.publishVia;
  if (patch.postNotifySkip !== undefined) row.post_notify_skip = patch.postNotifySkip;
  if (patch.slidesSeen !== undefined) {
    row.slides_seen_sha256 = patch.slidesSeen?.sha256 ?? null;
    row.slides_seen_count = patch.slidesSeen?.count ?? null;
    row.slides_seen_at = patch.slidesSeen?.at ?? null;
  }
  return row;
}

const CARD_NEWS_BRAND_COLS = "*, exhibition_participant(display_name)";

/** article 행 → Article. 날짜 칸(generated_for)은 date라 'YYYY-MM-DD'로 온다. */
function mapArticle(r: Row): Article {
  return {
    id: str(r.id),
    kind: str(r.kind) as Article["kind"],
    status: str(r.status) as Article["status"],
    title: str(r.title),
    excerpt: str(r.excerpt),
    hero: (r.hero ?? null) as Article["hero"],
    body: (Array.isArray(r.body) ? r.body : []) as Article["body"],
    sources: (Array.isArray(r.sources) ? r.sources : []) as Article["sources"],
    gate: (r.gate ?? { ok: false, writer: "", issues: ["게이트 기록 없음"], rejectedAttempts: [], checkedAt: "" }) as Article["gate"],
    subjectKey: str(r.subject_key),
    exhibitorIds: strArr(r.exhibitor_ids),
    exhibitionIds: strArr(r.exhibition_ids),
    generatedFor: str(r.generated_for).slice(0, 10),
    decidedBy: (r.decided_by as string | null) ?? null,
    decidedAt: (r.decided_at as string | null) ?? null,
    rejectReason: (r.reject_reason as string | null) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapJob(r: Row): Job {
  return {
    id: str(r.id),
    type: str(r.type),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    status: str(r.status) as Job["status"],
    runAfter: str(r.run_after),
    attempts: num(r.attempts),
    maxAttempts: num(r.max_attempts),
    lastError: r.last_error == null ? null : String(r.last_error),
    claimedBy: r.claimed_by == null ? null : String(r.claimed_by),
    claimedAt: r.claimed_at == null ? null : String(r.claimed_at),
    progress: (r.progress ?? {}) as Record<string, unknown>,
    result: (r.result ?? null) as Record<string, unknown> | null,
    createdAt: str(r.created_at),
    finishedAt: r.finished_at == null ? null : String(r.finished_at),
  };
}

function mapCandidate(r: Row): EnrichmentCandidate {
  return {
    id: str(r.id),
    boothId: str(r.booth_id),
    exhibitionId: str(r.exhibition_id),
    source: str(r.source),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    sources: (r.sources ?? []) as EnrichmentCandidate["sources"],
    confidence: num(r.confidence),
    issues: (r.issues ?? []) as EnrichmentCandidate["issues"],
    status: str(r.status) as EnrichmentCandidate["status"],
    reviewedAt: r.reviewed_at == null ? null : String(r.reviewed_at),
    reviewedBy: r.reviewed_by == null ? null : String(r.reviewed_by),
    reviewNote: r.review_note == null ? null : String(r.review_note),
    createdAt: str(r.created_at),
  };
}

/** 목록 조회 결과 매핑 — 안 가져온 두 컬럼을 **빈 값으로 지어내지 않고 뺀다.**
 *  전엔 mapBooth가 strArr(undefined)→[] 로 채워서 "값이 비었다"처럼 보였다. */
function mapBoothListItem(r: Row): BoothListItem {
  const { longDescription: _long, ...rest } = mapBooth(r);
  return rest;
}

function mapBooth(r: Row): Booth {
  const tags = strArr(r.tags);
  return {
    id: str(r.id),
    exhibitionId: str(r.exhibition_id),
    hallId: str(r.hall_id),
    categoryId: str(r.category_id),
    code: r.code == null ? undefined : String(r.code),
    kind: r.kind === "facility" ? "facility" : "exhibitor",
    name: str(r.name),
    company: str(r.company),
    aliases: r.aliases == null ? undefined : strArr(r.aliases),
    description: str(r.description),
    longDescription: str(r.long_description),
    images: strArr(r.images),
    logoUrl: r.logo_url == null ? undefined : String(r.logo_url),
    instagramUrl: r.instagram_url == null ? undefined : String(r.instagram_url),
    websiteUrl: r.website_url == null ? undefined : String(r.website_url),
    tags,
    // 가치 태그: DB 컬럼 없이 분야 tags에서 read 시 파생(seed 재생성 회피).
    // enrichment 있는 상세(getBoothDetail)는 굿즈·팁까지 반영해 더 풍부.
    valueTags: deriveValueTags({ categorySlugs: tags }),
    x: num(r.x),
    y: num(r.y),
    popularity: num(r.popularity),
    createdAt: str(r.created_at),
  };
}

function mapEvent(r: Row): BoothEvent {
  return {
    id: str(r.id),
    boothId: str(r.booth_id),
    title: str(r.title),
    description: str(r.description),
    startTime: str(r.start_time),
    endTime: str(r.end_time),
    rewardInfo: r.reward_info == null ? undefined : String(r.reward_info),
    capacity: r.capacity == null ? undefined : num(r.capacity),
    tag: r.tag == null ? undefined : String(r.tag),
    subtitle: r.subtitle == null ? undefined : String(r.subtitle),
    speaker: r.speaker == null ? undefined : String(r.speaker),
    standing: r.standing === true,
  };
}

function mapWelcomeKit(r: Row): WelcomeKit {
  return {
    boothId: str(r.booth_id),
    enabled: Boolean(r.enabled),
    name: str(r.name),
    description: str(r.description),
    imageUrl: r.image_url == null ? undefined : String(r.image_url),
    remainingCount: num(r.remaining_count),
  };
}

function mapReview(r: Row): Review {
  return {
    id: str(r.id),
    boothId: str(r.booth_id),
    userId: str(r.user_id),
    comment: str(r.comment),
    authorName: str(r.author_name),
    createdAt: str(r.created_at),
  };
}

function mapSession(r: Row): VisitorSession {
  return {
    id: str(r.id),
    exhibitionId: str(r.exhibition_id),
    createdAt: str(r.created_at),
    lastSeenAt: str(r.last_seen_at),
  };
}

function mapPreference(r: Row): UserPreference {
  return {
    sessionId: str(r.session_id),
    visitPurposes: (Array.isArray(r.visit_purposes)
      ? r.visit_purposes
      : []) as VisitPurpose[],
    interests: strArr(r.interests),
    availableMinutes: num(r.available_minutes),
    movementPreference: str(r.movement_preference) as MovementPreference,
    companionType: str(r.companion_type) as CompanionType,
    updatedAt: str(r.updated_at),
  };
}

function mapRoute(r: Row): RoutePlan {
  return {
    id: str(r.id),
    sessionId: str(r.session_id),
    userId: r.user_id == null ? undefined : String(r.user_id),
    exhibitionId: str(r.exhibition_id),
    boothIds: strArr(r.booth_ids),
    estimatedMinutes: num(r.estimated_minutes),
    legs: (Array.isArray(r.legs) ? r.legs : []) as RouteLeg[],
    scores: (r.scores ?? {}) as Record<string, number>,
    status: str(r.status) as RouteStatus,
    currentBoothId:
      r.current_booth_id == null ? undefined : String(r.current_booth_id),
    visitedBoothIds: strArr(r.visited_booth_ids),
    title: r.title == null ? undefined : String(r.title),
    isPublic: Boolean(r.is_public),
    shareId: r.share_id == null ? undefined : String(r.share_id),
    createdAt: str(r.created_at),
  };
}

function mapUser(r: Row): User {
  return {
    id: str(r.id),
    nickname: str(r.nickname),
    createdAt: str(r.created_at),
    provider: optStr(r.provider),
    email: optStr(r.email),
    avatarUrl: optStr(r.avatar_url),
  };
}

function mapIssueLog(r: Row): IssueLog {
  return {
    id: str(r.id),
    source: String(r.source) as IssueLog["source"],
    message: str(r.message),
    stack: r.stack == null ? undefined : str(r.stack),
    path: r.path == null ? undefined : str(r.path),
    digest: r.digest == null ? undefined : str(r.digest),
    userId: r.user_id == null ? undefined : str(r.user_id),
    sessionId: r.session_id == null ? undefined : str(r.session_id),
    context: (r.context as Record<string, unknown> | null) ?? undefined,
    device: r.device == null ? undefined : str(r.device),
    country: r.country == null ? undefined : str(r.country),
    city: r.city == null ? undefined : str(r.city),
    createdAt: str(r.created_at),
  };
}

function mapPushDevice(r: Row): PushDevice {
  return {
    id: str(r.id),
    token: str(r.apns_token),
    platform: "ios",
    environment: str(r.environment) as PushDevice["environment"],
    userId: r.user_id == null ? null : str(r.user_id),
    anonId: optStr(r.anon_id),
    appVersion: optStr(r.app_version),
    createdAt: str(r.created_at),
    lastSeenAt: str(r.last_seen_at),
    revokedAt: optStr(r.revoked_at),
  };
}

function mapNotification(r: Row): NotificationLog {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    kind: str(r.kind) as NotificationKind,
    title: str(r.title),
    body: str(r.body),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    dedupeKey: str(r.dedupe_key),
    batchId: optStr(r.batch_id),
    status: str(r.status) as NotificationStatus,
    error: optStr(r.error),
    createdAt: str(r.created_at),
    sentAt: optStr(r.sent_at),
    readAt: optStr(r.read_at),
  };
}

function mapBrandHeart(r: Row): BrandHeart {
  return {
    userId: str(r.user_id),
    exhibitorId: str(r.exhibitor_id),
    createdAt: str(r.created_at),
    // 0074 전에는 컬럼이 없다 — 그때까지의 줄은 전부 사용자가 직접 남긴 것이다.
    source: r.source === "booth" ? "booth" : "direct",
  };
}

function mapNote(r: Row): BoothNote {
  return {
    userId: str(r.user_id),
    boothId: str(r.booth_id),
    interest:
      r.interest == null
        ? undefined
        : (String(r.interest) as BoothNote["interest"]),
    verdict:
      r.verdict == null
        ? undefined
        : (String(r.verdict) as BoothNote["verdict"]),
    visitedAt: r.visited_at == null ? undefined : str(r.visited_at),
    visited: r.visited_at != null,
    verdictAt: r.verdict_at == null ? undefined : str(r.verdict_at),
    heartedAt: r.hearted_at == null ? undefined : str(r.hearted_at),
    heart: heartOf({
      heartedAt: r.hearted_at == null ? null : str(r.hearted_at),
      interest: (r.interest ?? null) as BoothNote["interest"] | null,
    }),
    judgedClass:
      r.judged_class == null
        ? undefined
        : (String(r.judged_class) as BoothNote["judgedClass"]),
    memo: r.memo == null ? undefined : String(r.memo),
    photos: Array.isArray(r.photos) ? r.photos.map(String) : undefined,
    updatedAt: str(r.updated_at),
  };
}

function mapBookmark(r: Row): Bookmark {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    targetType: str(r.target_type) as BookmarkTarget,
    targetId: str(r.target_id),
    createdAt: str(r.created_at),
  };
}

function mapPost(r: Row): CommunityPost {
  return {
    id: str(r.id),
    exhibitionId: str(r.exhibition_id),
    userId: str(r.user_id),
    authorName: str(r.author_name),
    body: str(r.body),
    boothId: r.booth_id == null ? undefined : String(r.booth_id),
    mediaUrl: r.media_url == null ? undefined : String(r.media_url),
    mediaType:
      r.media_type === "image" || r.media_type === "video"
        ? r.media_type
        : undefined,
    mediaPublicId:
      r.media_public_id == null ? undefined : String(r.media_public_id),
    createdAt: str(r.created_at),
  };
}

function mapAnalytics(r: Row): AnalyticsEvent {
  return {
    id: str(r.id),
    sessionId: str(r.session_id),
    userId: r.user_id == null ? undefined : String(r.user_id),
    exhibitionId: str(r.exhibition_id),
    type: str(r.type) as AnalyticsType,
    boothId: r.booth_id == null ? undefined : String(r.booth_id),
    x: r.x == null ? undefined : num(r.x),
    y: r.y == null ? undefined : num(r.y),
    meta: r.meta == null ? undefined : (r.meta as Record<string, unknown>),
    createdAt: str(r.created_at),
    name: optStr(r.name),
    platform: optStr(r.platform) as AnalyticsEvent["platform"],
    appVersion: optStr(r.app_version),
    anonId: optStr(r.anon_id),
    appSessionId: optStr(r.app_session_id),
    screenId: optStr(r.screen_id),
    clientTs: optStr(r.client_ts),
    eventId: optStr(r.event_id),
  };
}

// --- 도메인 input → row (snake_case) ---------------------------------------

function exhibitionToRow(input: Partial<ExhibitionInput>): Row {
  const row: Row = {};
  if (input.slug !== undefined) row.slug = input.slug;
  if (input.name !== undefined) row.name = input.name;
  if (input.venue !== undefined) row.venue = input.venue;
  if (input.description !== undefined) row.description = input.description;
  if (input.startDate !== undefined) row.start_date = input.startDate;
  if (input.endDate !== undefined) row.end_date = input.endDate;
  if (input.coverImageUrl !== undefined)
    row.cover_image_url = input.coverImageUrl;
  if (input.mapImageUrl !== undefined) row.map_image_url = input.mapImageUrl;
  if (input.mapWidth !== undefined) row.map_width = input.mapWidth;
  if (input.mapHeight !== undefined) row.map_height = input.mapHeight;
  if (input.tips !== undefined) row.tips = input.tips;
  return row;
}

/**
 * **undefined인 필드는 페이로드에서 통째로 뺀다.** PostgREST upsert는 실린
 * 컬럼만 ON CONFLICT DO UPDATE 하므로, 빼면 기존 값이 그대로 남는다.
 *
 * 예전엔 roamInterpretation·sourceUrl만 이렇게 다뤘는데, 그 사이 초안 승인
 * 경로가 `schema.partial()`로 페이로드를 만들면서 사고가 났다 — Zod의
 * partial()은 default()를 막지 않아서, 안 보낸 summary가 ""로 채워져 들어와
 * 운영 부스의 요약을 지웠다(2026-09-06, change_log로 복구). 호출부마다
 * 조심하는 대신 쓰기 경로가 막는다.
 */
function enrichmentRow(boothId: string, input: BoothEnrichmentPatch): Row {
  const row: Row = { booth_id: boothId };
  const put = (col: string, v: unknown, emptyToNull = false) => {
    if (v === undefined) return;
    row[col] = emptyToNull ? v || null : v;
  };
  put("summary", input.summary);
  put("value_tags", input.valueTags);
  put("recommendation_reasons", input.recommendationReasons);
  put("things_to_do", input.thingsToDo);
  put("timing", input.timing);
  put("memory_hooks", input.memoryHooks);
  put("roam_interpretation", input.roamInterpretation, true);
  put("source_url", input.sourceUrl, true);
  return row;
}

function boothToRow(input: Partial<BoothInput>): Row {
  const row: Row = {};
  if (input.exhibitionId !== undefined) row.exhibition_id = input.exhibitionId;
  if (input.hallId !== undefined) row.hall_id = input.hallId;
  if (input.categoryId !== undefined) row.category_id = input.categoryId;
  if (input.code !== undefined) row.code = input.code;
  if (input.kind !== undefined) row.kind = input.kind;
  if (input.name !== undefined) row.name = input.name;
  if (input.company !== undefined) row.company = input.company;
  if (input.description !== undefined) row.description = input.description;
  if (input.longDescription !== undefined)
    row.long_description = input.longDescription;
  if (input.images !== undefined) row.images = input.images;
  if (input.logoUrl !== undefined) row.logo_url = input.logoUrl;
  if (input.instagramUrl !== undefined) row.instagram_url = input.instagramUrl;
  if (input.websiteUrl !== undefined) row.website_url = input.websiteUrl;
  if (input.tags !== undefined) row.tags = input.tags;
  // 매퍼에 빠져 있어서 인입이 보낸 별칭이 생성·채움 양쪽에서 성공 응답과 함께
  // 버려졌다(2026-10-01). 필드를 BoothInput에 더하면 여기도 더한다.
  if (input.aliases !== undefined) row.aliases = input.aliases;
  if (input.x !== undefined) row.x = input.x;
  if (input.y !== undefined) row.y = input.y;
  if (input.popularity !== undefined) row.popularity = input.popularity;
  return row;
}

function eventToRow(input: Partial<EventInput>): Row {
  const row: Row = {};
  if (input.boothId !== undefined) row.booth_id = input.boothId;
  if (input.title !== undefined) row.title = input.title;
  if (input.description !== undefined) row.description = input.description;
  if (input.startTime !== undefined) row.start_time = input.startTime;
  if (input.endTime !== undefined) row.end_time = input.endTime;
  if (input.rewardInfo !== undefined) row.reward_info = input.rewardInfo;
  if (input.capacity !== undefined) row.capacity = input.capacity;
  return row;
}

export class SupabaseRepository implements Repository {
  readonly mode = "supabase" as const;

  /**
   * 기본은 anon 키다 — 방문객 요청은 Supabase JWT 브릿지로 세션을 달고 오므로
   * 0041의 owner-scoped RLS가 "자기 것만"을 지켜준다. 그 방어선은 그대로 둔다.
   *
   * asAdmin은 그 반대편이다. 운영 콘솔은 Supabase Auth 세션이 아니라 자체 코드
   * 게이트(requireAdmin)라 auth.uid()가 null이고, 0041 이후 app_user·booth_note·
   * user_signal_log·user_brain을 anon으로 읽으면 정책이 아무것도 매칭하지 못해
   * **에러 없이 0행**이 돌아온다(analytics_event는 애초에 select 정책이 없다).
   * PostgREST가 이걸 실패로 안 던지고 `data ?? []`가 흡수하는 탓에 관리자 화면이
   * "데이터가 전부 사라진 것처럼" 비었다 — 쓰기 쪽 wrote() 규약과 같은 함정이다.
   * 인가는 라우트에서 이미 끝났으니 그 뒤 읽기는 RLS 대신 이 클라이언트로 한다.
   */
  private async db(asAdmin = false): Promise<SupabaseClient> {
    // 워커는 요청 컨텍스트가 없다. createServerClient가 Next의 cookies()를 부르는데
    // 맨 Node에선 "cookies was called outside a request scope"로 죽는다(첫 잡에서
    // 실제로 겪음). 워커는 신뢰된 백엔드 프로세스라 서비스 롤이 맞는 자세이고,
    // 이건 우회가 아니라 그 사실을 코드에 적는 것이다.
    if (asAdmin || process.env.ROAM_WORKER === "1") return createServiceClient();
    // 공개 화면 캐시 안(lib/supabase/public-read.ts): 요청 쿠키와 헤더를 읽지 않는다. 읽으면 화면이 요청마다 렌더된다.
    if (inPublicRead()) return createAnonClient();
    // iOS는 Supabase 세션을 쿠키가 아니라 Bearer 헤더로 들고 온다 — 그 토큰으로
    // 접근해야 auth.uid()가 풀려 owner-scoped RLS가 의도대로 통과한다(안 그러면
    // 에러 없이 0행). 웹(쿠키 세션)은 기존 경로 그대로.
    const bearer = await getRequestBearerToken();
    return bearer ? createBearerClient(bearer) : createServerClient();
  }

  /**
   * 사용자 소유 테이블(app_user·booth_note·user_signal_log·user_brain) 전용.
   *
   * iOS는 Bearer로 오니 그 토큰으로 접근해 0041의 owner-scoped RLS가 계속
   * "자기 것만" 경계를 그어준다. **웹은 Supabase 세션이 아예 없다** — 신원은
   * 우리가 발급한 `roam_user` 쿠키이고, anon 클라이언트에선 `auth.uid()`가 항상
   * null이라 정책이 아무것도 매칭하지 못해 읽기는 에러 없이 0행, 쓰기는 42501이
   * 된다. 구글 로그인이 정확히 이걸로 죽었고(2026-09-09) 노트·브레인도 같은
   * 이유로 웹에서 조용히 비어 있었다. 0041 주석의 "repository는 항상
   * service-role로 접근한다"는 전제가 사실이 아니었다.
   *
   * 서비스 롤로 바꿔도 0041이 막으려던 것 — 브라우저 번들에 박힌 anon 키로
   * REST를 직접 때리는 경로 — 은 그대로 막힌다. 그건 anon 키의 정책이지 서버가
   * 쓰는 키의 정책이 아니다. 웹의 소유권 검사는 라우트의 getCurrentUser()가 한다.
   */
  private async userDb(asAdmin = false): Promise<SupabaseClient> {
    if (asAdmin || process.env.ROAM_WORKER === "1") return createServiceClient();
    // 공개 화면 캐시 안: Bearer가 없는 웹 요청과 같은 클라이언트(헤더를 읽지 않는다).
    if (inPublicRead()) return createServiceClient();
    const bearer = await getRequestBearerToken();
    return bearer ? createBearerClient(bearer) : createServiceClient();
  }

  // --- exhibitions ---------------------------------------------------------

  async listExhibitions(opts?: {
    cursor?: string;
    limit?: number;
    includeUnpublished?: boolean;
  }): Promise<Paginated<Exhibition>> {
    const db = await this.db();
    const { data } = await db
      .from("exhibition")
      .select("*")
      .order("id", { ascending: true });
    // 행사는 스무 줄 안팎이라 거르기는 여기서 한다. select("*")라 0101 전에도 깨지지 않는다(칸이 없으면 다 보임).
    const list = (data ?? [])
      .map(mapExhibition)
      .filter((e) => opts?.includeUnpublished || isExhibitionPublished(e));
    return paginate(list, opts?.cursor, opts?.limit);
  }

  async getExhibition(
    slug: string,
    opts?: { includeUnpublished?: boolean },
  ): Promise<ExhibitionDetail | null> {
    const db = await this.db();
    const { data: ex } = await db
      .from("exhibition")
      .select("*")
      .eq("slug", slug)
      .maybeSingle();
    if (!ex) return null;
    const exhibition = mapExhibition(ex as Row);
    if (!opts?.includeUnpublished && !isExhibitionPublished(exhibition)) return null;
    // 홀, 카테고리, 부스 카테고리는 행사 id만 있으면 되니 같이 묻는다(2026-12-19, 지도 첫 진입 왕복 하나 줄임).
    // 멀티 전시: 카테고리는 전역 테이블이라 이 전시 부스가 실제 쓰는 것만 노출
    // (다른 전시 카테고리가 온보딩·필터에 새는 것 방지). MockRepository와 동일.
    const [{ data: halls }, { data: categories }, { data: boothCats }] = await Promise.all([
      db
        .from("hall")
        .select("*")
        .eq("exhibition_id", exhibition.id)
        .order("sort", { ascending: true }),
      db.from("category").select("*"),
      db.from("booth").select("category_id").eq("exhibition_id", exhibition.id),
    ]);
    const usedCatIds = new Set(
      (boothCats ?? []).map((r) => (r as { category_id: string }).category_id),
    );
    return {
      exhibition,
      halls: (halls ?? []).map(mapHall),
      categories: (categories ?? [])
        .map(mapCategory)
        .filter((c) => usedCatIds.has(c.id)),
    };
  }

  async getExhibitionIdBySlug(slug: string): Promise<string | null> {
    const db = await this.db();
    const { data } = await db
      .from("exhibition")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    return (data as { id: string } | null)?.id ?? null;
  }

  async openExhibitionIds(exhibitionIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(exhibitionIds)];
    if (ids.length === 0) return new Set();
    const db = await this.db();
    // 한 번에 묻는다(2026-12-25): 행사 줄마다 지도에 놓인 부스 한 줄만 붙여 온다(PostgREST 임베드 limit은 부모마다 걸린다).
    // 예전엔 행사마다 쿼리 하나였다(홈 스무 곳이면 스무 번). 부스를 다 읽어 세면 1천 행 상한에 잘려서 한 줄씩만 본다.
    // 조건: (편의시설 아님) AND (좌표가 0,0 아님). kind는 비어 있을 수 있다. 두 or를 and 하나로 묶어 한 칸에 보낸다.
    const { data, error } = await db
      .from("exhibition")
      .select("id, booth(id)")
      .in("id", ids)
      .or("and(or(kind.is.null,kind.neq.facility),or(x.neq.0,y.neq.0))", { referencedTable: "booth" })
      .limit(1, { referencedTable: "booth" });
    // 임베드가 거절되면(관계 이름이 바뀌는 등) 예전처럼 행사마다 묻는다. 느려질 뿐 문은 같게 닫힌다.
    const placed = error
      ? await this.placedExhibitionIdsOneByOne(db, ids)
      : ((data ?? []) as { id: string; booth: unknown[] | null }[])
          .filter((r) => (r.booth ?? []).length > 0)
          .map((r) => r.id);
    // 열 수 있음 = 올렸고 지도에 부스가 있음(0101). 안 올린 행사는 지도가 있어도 방문객에게 열리지 않는다.
    const published = await this.publishedExhibitionIds(placed);
    return new Set(placed.filter((id) => published.has(id)));
  }

  /** openExhibitionIds의 예전 방식(행사마다 한 줄). 임베드 쿼리가 거절됐을 때만 쓴다. */
  private async placedExhibitionIdsOneByOne(db: SupabaseClient, ids: string[]): Promise<string[]> {
    const results = await Promise.all(
      ids.map(async (id) => {
        const { data, error } = await db
          .from("booth")
          .select("id")
          .eq("exhibition_id", id)
          .or("kind.is.null,kind.neq.facility")
          .or("x.neq.0,y.neq.0")
          .limit(1);
        if (error) throw new Error(`행사 열림 조회 실패(${id}): ${error.message}`);
        return (data ?? []).length > 0 ? id : null;
      }),
    );
    return results.filter((id): id is string => id !== null);
  }

  /**
   * 0101(exhibition.published_at)이 들어왔나. 들어온 뒤로는 다시 묻지 않고, 아직이면 1분 뒤에 다시 묻는다
   * (Ted가 SQL Editor로 적용하면 재배포 없이 1분 안에 문이 닫힌다). 그 밖의 읽기 실패는 던진다.
   */
  private publishColumn: { ready: boolean; at: number } | null = null;
  private async publishColumnReady(): Promise<boolean> {
    const c = this.publishColumn;
    if (c && (c.ready || Date.now() - c.at < 60_000)) return c.ready;
    const db = createServiceClient();
    const { error } = await db.from("exhibition").select("published_at").limit(1);
    if (error && !isMissingPublishColumn(error)) throw new Error(`행사 노출 칸 확인 실패: ${error.message}`);
    this.publishColumn = { ready: !error, at: Date.now() };
    return !error;
  }

  async publishedExhibitionIds(exhibitionIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(exhibitionIds)];
    if (ids.length === 0) return new Set();
    if (!(await this.publishColumnReady())) return new Set(ids);
    const db = createServiceClient();
    const rows = await inChunks<Row>(ids, "행사 노출", (slice) =>
      db.from("exhibition").select("id").in("id", slice).not("published_at", "is", null),
    );
    return new Set(rows.map((r) => str(r.id)));
  }

  async listExhibitionPublishStates(): Promise<ExhibitionPublishState[] | null> {
    if (!(await this.publishColumnReady())) return null;
    const db = createServiceClient();
    const { data, error } = await db.from("exhibition").select("id, published_at, published_by");
    if (error) throw new Error(`행사 노출 상태 조회 실패: ${error.message}`);
    return ((data ?? []) as Row[]).map(mapPublishState);
  }

  async setExhibitionPublished(
    id: string,
    published: boolean,
    actor: string,
  ): Promise<{ before: ExhibitionPublishState; after: ExhibitionPublishState } | null> {
    if (!(await this.publishColumnReady())) throw new PublishGateNotReadyError();
    const db = createServiceClient();
    const { data: cur, error } = await db
      .from("exhibition")
      .select("id, published_at, published_by")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`행사 노출 상태 조회 실패: ${error.message}`);
    if (!cur) return null;
    const before = mapPublishState(cur as Row);
    if ((before.publishedAt !== null) === published) return { before, after: before };
    const patch = published
      ? { published_at: now(), published_by: actor }
      : { published_at: null, published_by: actor };
    const res = await db
      .from("exhibition")
      .update(patch)
      .eq("id", id)
      .select("id, published_at, published_by")
      .maybeSingle();
    const row = maybeWrote(res, published ? "행사 서비스에 올리기" : "행사 서비스에서 내리기");
    return row ? { before, after: mapPublishState(row as Row) } : null;
  }

  async setExhibitionVisitorInfo(
    id: string,
    info: ExhibitionVisitorInfo | null,
  ): Promise<{ before: ExhibitionVisitorInfo | null; after: ExhibitionVisitorInfo | null } | null> {
    const db = createServiceClient();
    const { data: cur, error } = await db.from("exhibition").select("id, visitor_info").eq("id", id).maybeSingle();
    if (error) {
      if (isMissingVisitorInfoColumn(error)) throw new VisitorInfoNotReadyError();
      throw new Error(`관람 안내 조회 실패: ${error.message}`);
    }
    if (!cur) return null;
    const before = readVisitorInfo((cur as Row).visitor_info) ?? null;
    const res = await db
      .from("exhibition")
      .update({ visitor_info: info })
      .eq("id", id)
      .select("id, visitor_info")
      .maybeSingle();
    const row = maybeWrote(res, "관람 안내 저장");
    return row ? { before, after: readVisitorInfo((row as Row).visitor_info) ?? null } : null;
  }

  // 전시 쓰기 3종도 admin 콘솔 전용 — createBooth 주석과 같은 이유로 서비스 롤.
  async createExhibition(input: ExhibitionInput): Promise<Exhibition> {
    const db = createServiceClient();
    const row = {
      id: exhibitionIdFor(input.slug),
      created_at: now(),
      ...exhibitionToRow(input),
    };
    const res = await db.from("exhibition").insert(row).select("*").single();
    return mapExhibition(wrote(res, "행사 생성") as Row);
  }

  async updateExhibition(
    id: string,
    input: Partial<ExhibitionInput>,
  ): Promise<Exhibition | null> {
    const db = createServiceClient();
    const res = await db
      .from("exhibition")
      .update(exhibitionToRow(input))
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "행사 수정");
    return data ? mapExhibition(data as Row) : null;
  }

  async deleteExhibition(id: string): Promise<boolean> {
    const db = createServiceClient();
    const { error, count } = await db
      .from("exhibition")
      .delete({ count: "exact" })
      .eq("id", id);
    return !error && (count ?? 0) > 0;
  }

  // --- booths --------------------------------------------------------------

  async listBooths(
    slug: string,
    query?: ListBoothQuery,
  ): Promise<Paginated<BoothListItem>> {
    const db = await this.db();
    const { data: ex } = await db
      .from("exhibition")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (!ex) return { data: [], nextCursor: null };
    const exId = String((ex as Row).id);
    let q = db.from("booth").select(BOOTH_LIST_COLS).eq("exhibition_id", exId);
    if (query?.hallId) q = q.eq("hall_id", query.hallId);
    if (query?.categoryId) q = q.eq("category_id", query.categoryId);
    // 검색은 서버(ilike)로 — 부스가 많으면(예: SIF 913) fetch-all 후 JS 필터는
    // PostgREST 기본 row 제한에 걸려 일부만 걸러진다. 이름·상호를 DB에서 직접 매칭.
    if (query?.q) {
      // PostgREST .or() 안의 ilike 와일드카드는 %가 아니라 * (raw 필터 문법).
      // 필터 구분자를 깨는 문자는 공백 처리.
      const term = query.q.replace(/[%*,()]/g, " ").trim();
      if (term) q = q.or(`name.ilike.*${term}*,company.ilike.*${term}*`);
    }
    const { data } = await q;
    const list = (data ?? [])
      .map(mapBooth)
      .sort((a, b) => b.popularity - a.popularity || a.id.localeCompare(b.id));
    return paginate(list, query?.cursor, query?.limit);
  }

  async listBoothsByExhibitionId(
    exhibitionId: string,
    opts?: { service?: boolean },
  ): Promise<BoothListItem[]> {
    // service: 요청 쿠키를 읽지 않는 클라이언트로 읽는다. 요청 밖 캐시(lib/exhibition/map-booths.ts)가 쓴다.
    // 부스와 저작 정보는 공개 읽기 표라 어느 클라이언트로 읽어도 같은 줄이 온다.
    const db = await this.db(opts?.service === true);
    // 부스와 저작 정보를 같이 묻는다(2026-12-19). 저작 정보는 부스 id 대신 행사로 걸러(booth!inner)
    // 부스 응답을 기다리지 않는다. 왕복 두 번이 한 번 시간으로 준다.
    const [{ data }, enrichByExhibition] = await Promise.all([
      db.from("booth").select(BOOTH_LIST_COLS).eq("exhibition_id", exhibitionId),
      db
        .from("booth_enrichment")
        .select("*, booth!inner(exhibition_id)")
        .eq("booth.exhibition_id", exhibitionId),
    ]);
    const booths = (data ?? []).map(mapBoothListItem);
    // 근거 카드·추천에 쓰이는 enrichment를 붙인다(피드 경로). 조인 조회가 실패하면 예전처럼 부스 id로 다시 묻는다
    // ("저작 정보 없음"으로 위장하지 않는다. inChunks는 실패하면 던진다).
    const enrichRows = enrichByExhibition.error
      ? await inChunks<Row>(
          booths.map((b) => b.id),
          "부스 저작 정보",
          (slice) =>
            db.from("booth_enrichment").select("*").in("booth_id", slice),
        )
      : ((enrichByExhibition.data ?? []) as Row[]);
    const byId = new Map(
      enrichRows.map((e) => [String(e.booth_id), e]),
    );
    for (const b of booths) {
      const e = byId.get(b.id);
      if (e) attachEnrichment(b, e);
    }
    return booths;
  }

  async listBoothsFull(exhibitionId: string): Promise<Booth[]> {
    const db = await this.db();
    // select("*") — BOOTH_LIST_COLS는 images·long_description을 뺀다. 인입이
    // 그걸로 읽으면 그 두 필드를 늘 빈 칸으로 보고 조용히 덮어쓴다.
    const { data, error } = await db
      .from("booth")
      .select("*")
      .eq("exhibition_id", exhibitionId);
    if (error) throw new Error(`인입용 부스 조회 실패: ${error.message}`);
    const booths = (data ?? []).map(mapBooth);
    const enrichRows = await inChunks<Row>(
      booths.map((b) => b.id),
      "부스 저작 정보",
      (slice) => db.from("booth_enrichment").select("*").in("booth_id", slice),
    );
    const byId = new Map(enrichRows.map((e) => [String(e.booth_id), e]));
    for (const b of booths) {
      const e = byId.get(b.id);
      if (e) attachEnrichment(b, e);
    }
    return booths;
  }

  async getBoothDetail(id: string): Promise<BoothDetail | null> {
    const db = await this.db();
    const { data: boothRow } = await db
      .from("booth")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!boothRow) return null;
    const booth = mapBooth(boothRow as Row);
    // category / reviews / welcome kit / events are independent once we have the
    // booth — fetch them together (one round-trip wall-clock) instead of four
    // sequential queries, which made the booth detail noticeably slow to open.
    const [
      { data: catRow },
      { data: reviewRows },
      { data: kitRow },
      { data: eventRows },
      { data: enrichRow },
    ] = await Promise.all([
      db.from("category").select("*").eq("id", booth.categoryId).maybeSingle(),
      db.from("review").select("*").eq("booth_id", id),
      db.from("welcome_kit").select("*").eq("booth_id", id).maybeSingle(),
      db.from("event").select("*").eq("booth_id", id),
      db.from("booth_enrichment").select("*").eq("booth_id", id).maybeSingle(),
    ]);

    // 수동 주입 추가정보(있으면)를 부스에 붙여 상세에서 노출 + 가치 태그 재파생.
    if (enrichRow) attachEnrichment(booth, enrichRow as Row);

    const reviews = (reviewRows ?? [])
      .map(mapReview)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const count = reviews.length;
    return {
      booth,
      category: mapCategory((catRow ?? {}) as Row),
      welcomeKit: kitRow ? mapWelcomeKit(kitRow as Row) : undefined,
      events: (eventRows ?? [])
        .map(mapEvent)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
      reviews,
      reviewSummary: { count },
    };
  }

  // 부스 쓰기 3종은 관리자 콘솔 전용(호출부는 /api/booths·[id] 뿐, requireAdmin으로
  // 이미 서버측 인가를 마친다) — anon 키(this.db())가 아니라 서비스 롤로 쓴다.
  // anon 키로 쓰면 booth 테이블 RLS가 방문객 세션엔 쓰기를 안 줘서 조용히 0행으로
  // 끝나고(PostgREST는 그걸 에러로 안 던진다), 위 update가 null을 돌려줘 라우트가
  // "부스를 못 찾음"으로 오인해 404를 냈다(createServiceClient 주석 참고).
  async createHall(exhibitionId: string, name: string): Promise<Hall> {
    const db = createServiceClient();
    const { count } = await db
      .from("hall")
      .select("id", { count: "exact", head: true })
      .eq("exhibition_id", exhibitionId);
    const res = await db
      .from("hall")
      .insert({
        id: uid("hall"),
        exhibition_id: exhibitionId,
        name,
        floor: 1,
        sort: count ?? 0,
      })
      .select("*")
      .single();
    const r = wrote(res, "홀 생성") as Row;
    return {
      id: str(r.id),
      exhibitionId: str(r.exhibition_id),
      name: str(r.name),
      floor: num(r.floor),
      sort: num(r.sort),
    };
  }

  async createCategory(input: {
    slug: string;
    name: string;
    color?: string;
    icon?: string;
  }): Promise<Category> {
    const db = createServiceClient();
    const res = await db
      .from("category")
      .insert({
        id: uid("cat"),
        slug: input.slug,
        name: input.name,
        color: input.color ?? "#6b7280",
        icon: input.icon ?? "tag",
      })
      .select("*")
      .single();
    const r = wrote(res, "카테고리 생성") as Row;
    return {
      id: str(r.id),
      slug: str(r.slug),
      name: str(r.name),
      color: str(r.color),
      icon: str(r.icon),
    };
  }

  async createBooth(input: BoothInput): Promise<Booth> {
    const db = createServiceClient();
    const row = { id: uid("booth"), created_at: now(), ...boothToRow(input) };
    const res = await db.from("booth").insert(row).select("*").single();
    return mapBooth(wrote(res, "부스 생성") as Row);
  }

  async createBooths(inputs: BoothInput[]): Promise<Booth[]> {
    if (inputs.length === 0) return [];
    const db = createServiceClient();
    const t = now();
    const rows = inputs.map((input) => ({ id: uid("booth"), created_at: t, ...boothToRow(input) }));
    // 줄마다 실린 칸이 다르다(boothToRow는 undefined를 뺀다). 여러 줄을 한 번에 넣으면 PostgREST는
    // 빠진 칸을 null로 넣는다 — defaultToNull: false로 DB 기본값을 쓰게 한다(createBooth 한 줄과 같은 결과).
    const res = await db.from("booth").insert(rows, { defaultToNull: false }).select("*");
    const byId = new Map((wrote(res, "부스 생성") as Row[]).map((r) => [str(r.id), r]));
    return rows.map((r) => {
      const saved = byId.get(r.id);
      if (!saved) throw new Error(`부스 생성 실패: ${r.id}가 돌아오지 않았어요`);
      return mapBooth(saved);
    });
  }

  async updateBooth(
    id: string,
    input: Partial<BoothInput>,
    audit?: AuditContext,
  ): Promise<Booth | null> {
    const db = createServiceClient();
    if (audit) {
      // before를 저장소가 직접 읽는다. select("*") — 목록 조회는 images·
      // long_description을 빼기 때문에 그걸로 읽으면 그 필드가 늘 "빈 칸에서
      // 채워짐"으로 기록된다(2026-09-06 인입에서 실제로 겪은 함정).
      const { data: prev } = await db
        .from("booth")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (prev) {
        await this.recordChange({
          entity: "booth",
          entityId: id,
          scopeId: str((prev as Row).exhibition_id),
          source: audit.source,
          actor: audit.actor,
          reason: audit.reason,
          fieldDiffs: diffFields(
            mapBooth(prev as Row) as unknown as Record<string, unknown>,
            input as Record<string, unknown>,
            AUDIT_SPECS.booth.fields,
          ),
        });
      }
    }
    const res = await db
      .from("booth")
      .update(boothToRow(input))
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "부스 수정");
    return data ? mapBooth(data as Row) : null;
  }

  async loadExhibitorGraph(): Promise<ExhibitorGraph> {
    const db = createServiceClient();
    const [ex, pa, bp, lc] = await Promise.all([
      readAll<Row>((a, b) => db.from("exhibitor").select("id,canonical_name,instagram_url,website_url,aliases,metadata").order("id").range(a, b), "참가사"),
      readAll<Row>((a, b) => db.from("exhibition_participant").select("id,exhibitor_id,exhibition_id,display_name,aliases").order("id").range(a, b), "참가 사실"),
      readAll<Row>((a, b) => db.from("booth_participant").select("booth_id,participant_id,role").order("booth_id").range(a, b), "부스 배정"),
      readAll<Row>((a, b) => db.from("exhibitor_link_candidate").select("booth_id,participant_id,exhibitor_id,status").order("id").range(a, b), "연결 후보"),
    ]);
    return {
      exhibitors: ex.map((r) => ({
        id: str(r.id),
        canonicalName: str(r.canonical_name),
        instagramUrl: optStr(r.instagram_url),
        websiteUrl: optStr(r.website_url),
        aliases: strArr(r.aliases),
        brandKeys: strArr(((r.metadata ?? {}) as Row).brandKeys),
      })),
      participants: pa.map((r) => ({
        id: str(r.id),
        exhibitorId: str(r.exhibitor_id),
        exhibitionId: str(r.exhibition_id),
        displayName: str(r.display_name),
        aliases: strArr(r.aliases),
      })),
      assignments: bp.map((r) => ({
        boothId: str(r.booth_id),
        participantId: str(r.participant_id),
        role: r.role === "co_exhibitor" ? "co_exhibitor" : "primary",
      })),
      candidates: lc.map((r) => ({
        boothId: optStr(r.booth_id) ?? null,
        participantId: optStr(r.participant_id) ?? null,
        exhibitorId: str(r.exhibitor_id),
        status: str(r.status),
      })),
    };
  }

  async applyExhibitorPlan(plan: ExhibitorPlan) {
    const db = createServiceClient();
    const exId = new Map(plan.exhibitors.map((e) => [e.key, uid("exr")]));
    const ptId = new Map(plan.participants.map((p) => [p.key, uid("xpt")]));
    const resolveEx = (r: Ref) => ("existing" in r ? r.existing : exId.get(r.new)!);
    const resolvePt = (r: Ref) => ("existing" in r ? r.existing : ptId.get(r.new)!);
    const t = now();
    const exhibitors = await insertChunked(
      plan.exhibitors.map((e) => ({
        id: exId.get(e.key),
        // 0040: slug not null unique. 한글 이름에서 파생하면 겹치고 깨진다 — id를 쓴다.
        slug: exId.get(e.key),
        canonical_name: e.canonicalName,
        instagram_url: e.instagramUrl ?? null,
        website_url: e.websiteUrl ?? null,
        // 아래 셋은 늘 값을 준다. 여러 줄을 한 번에 넣을 때 PostgREST는 어느 한 줄에라도 있는 칸을
        // 모든 줄에 채우고, 빠진 줄은 기본값이 아니라 null로 넣는다(not null 위반, 2026-11-10 운영에서 남).
        legal_name: e.legalName ?? null,
        aliases: e.aliases ?? [],
        metadata: e.metadata ?? {},
        created_at: t,
        updated_at: t,
      })),
      "참가사 생성",
      (rows) => db.from("exhibitor").insert(rows).select("id"),
    );
    const participants = await insertChunked(
      plan.participants.map((p) => ({
        id: ptId.get(p.key),
        exhibition_id: p.exhibitionId,
        exhibitor_id: resolveEx(p.exhibitorRef),
        display_name: p.displayName,
        // 위와 같은 이유로 늘 값을 준다.
        aliases: p.aliases ?? [],
        source_urls: p.sourceUrls ?? [],
        metadata: p.metadata ?? {},
        created_at: t,
        updated_at: t,
      })),
      "참가 사실 생성",
      (rows) => db.from("exhibition_participant").insert(rows).select("id"),
    );
    const assignments = await insertChunked(
      plan.assignments.map((a) => ({
        booth_id: a.boothId,
        participant_id: resolvePt(a.participantRef),
        role: a.role,
        created_at: t,
      })),
      "부스 배정",
      (rows) => db.from("booth_participant").insert(rows).select("booth_id"),
    );
    // 같은 짝은 한 번만 — 다시 돌려도 중복이 안 생긴다. 판단 단위는 출전이다(0073 unique(participant_id, exhibitor_id)).
    // 부스는 붙은 정보일 뿐이라 brands.v1 후보는 booth_id가 null이다. 출전을 못 푼 옛 모양(부스만)은 0057 unique로 거른다.
    const candidateParticipant = new Map<string, string>();
    for (const a of plan.assignments)
      if (a.role === "primary" && !candidateParticipant.has(a.boothId)) {
        const id = resolvePt(a.participantRef);
        if (id) candidateParticipant.set(a.boothId, id);
      }
    const candidateRows = plan.candidates.map((c) => ({
      id: uid("xlc"),
      booth_id: c.boothId ?? null,
      participant_id: resolvePt(c.participantRef) ?? (c.boothId ? candidateParticipant.get(c.boothId) : undefined) ?? null,
      exhibitor_id: resolveEx(c.target),
      reason: c.reason,
      created_at: t,
    }));
    let candidates = 0;
    for (const [rows, onConflict] of [
      [candidateRows.filter((r) => r.participant_id), "participant_id,exhibitor_id"],
      [candidateRows.filter((r) => !r.participant_id), "booth_id,exhibitor_id"],
    ] as const) {
      for (let i = 0; i < rows.length; i += 500) {
        const res = await db
          .from("exhibitor_link_candidate")
          .upsert(rows.slice(i, i + 500), { onConflict, ignoreDuplicates: true })
          .select("id");
        candidates += (maybeWrote(res, "연결 후보") ?? []).length;
      }
    }
    return {
      exhibitors,
      participants,
      assignments,
      candidates,
      ids: { exhibitors: Object.fromEntries(exId), participants: Object.fromEntries(ptId) },
    };
  }

  async exhibitorHistory(exhibitionId: string, userId: string | null): Promise<Record<string, BoothBrandMemory>> {
    const db = createServiceClient();
    const { data: cur, error: e0 } = await db.from("exhibition").select("start_date").eq("id", exhibitionId).maybeSingle();
    if (e0) throw new Error(`행사 조회 실패: ${e0.message}`);
    const curStart = str((cur as Row | null)?.start_date);
    const mineParts = await readAll<Row>(
      (a, b) => db.from("exhibition_participant").select("id,exhibitor_id,display_name").eq("exhibition_id", exhibitionId).order("id").range(a, b),
      "참가 사실",
    );
    if (mineParts.length === 0) return {};
    const partById = new Map(mineParts.map((p) => [str(p.id), p]));
    const asg = await inChunks<Row>([...partById.keys()], "부스 배정", (slice) =>
      db.from("booth_participant").select("booth_id,participant_id").eq("role", "primary").in("participant_id", slice),
    );
    const exIds = [...new Set(mineParts.map((p) => str(p.exhibitor_id)))];
    const others = await inChunks<Row>(exIds, "다른 회차 참가", (slice) =>
      db
        .from("exhibition_participant")
        .select("exhibitor_id,display_name,exhibition_id,exhibition:exhibition_id(name,start_date)")
        .in("exhibitor_id", slice)
        .neq("exhibition_id", exhibitionId),
    );
    // 피드 근거 문장("지난 회차 {이름}")이 읽는다. 서비스에 안 올린 행사(0101)는 이름이 새지 않게 뺀다.
    const published = await this.publishedExhibitionIds(others.map((o) => str(o.exhibition_id)));
    // 참가사마다 **이전** 회차 중 가장 최근 하나.
    const pastByEx = new Map<string, { exhibition: string; name: string; start: string }>();
    for (const o of others) {
      if (!published.has(str(o.exhibition_id))) continue;
      const ex = (o.exhibition ?? {}) as Row;
      const start = str(ex.start_date);
      if (!start || (curStart && start >= curStart)) continue;
      const prev = pastByEx.get(str(o.exhibitor_id));
      if (!prev || start > prev.start) pastByEx.set(str(o.exhibitor_id), { exhibition: str(ex.name), name: str(o.display_name), start });
    }
    // 이 사용자의 긍정 반응 — 끌림·꼭(관심) 또는 가봄 좋았음. 부정은 말하지 않는다.
    const mineByEx = new Map<string, { exhibition: string; name: string; kind: "must" | "curious" | "good"; at: string }>();
    if (userId) {
      const judged = await inChunks<Row>(exIds, "참가사별 판단 이력", (slice) =>
        db
          .from("user_exhibitor_judgment_history")
          .select("exhibitor_id,exhibition_id,exhibition_name,participant_name,interest,verdict,updated_at")
          .eq("user_id", userId)
          .in("exhibitor_id", slice)
          .neq("exhibition_id", exhibitionId),
      );
      const judgedPublished = await this.publishedExhibitionIds(judged.map((j) => str(j.exhibition_id)));
      for (const j of judged) {
        if (!judgedPublished.has(str(j.exhibition_id))) continue;
        const kind = j.verdict === "good" ? "good" : !j.verdict && (j.interest === "must" || j.interest === "curious") ? (j.interest as "must" | "curious") : null;
        if (!kind) continue;
        const at = str(j.updated_at);
        const prev = mineByEx.get(str(j.exhibitor_id));
        if (!prev || at > prev.at) mineByEx.set(str(j.exhibitor_id), { exhibition: str(j.exhibition_name), name: str(j.participant_name), kind, at });
      }
    }
    const out: Record<string, BoothBrandMemory> = {};
    for (const a of asg) {
      const part = partById.get(str(a.participant_id));
      if (!part) continue;
      const ex = str(part.exhibitor_id);
      const past = pastByEx.get(ex);
      const mine = mineByEx.get(ex);
      if (!past && !mine) continue;
      out[str(a.booth_id)] = {
        currentName: str(part.display_name),
        ...(past ? { past: { exhibition: past.exhibition, name: past.name } } : {}),
        ...(mine ? { mine: { exhibition: mine.exhibition, name: mine.name, kind: mine.kind } } : {}),
      };
    }
    return out;
  }

  async boothAppearances(boothId: string): Promise<BoothAppearance[]> {
    const db = createServiceClient();
    const { data: asg, error } = await db
      .from("booth_participant")
      .select("participant:participant_id(exhibitor_id,exhibition_id)")
      .eq("booth_id", boothId)
      .eq("role", "primary")
      .maybeSingle();
    if (error) throw new Error(`부스 배정 조회 실패: ${error.message}`);
    const part = ((asg as Row | null)?.participant ?? null) as Row | null;
    if (!part) return [];
    const others = await readAll<Row>(
      (a, b) =>
        db
          .from("exhibition_participant")
          .select("id,display_name,exhibition:exhibition_id(id,name,start_date),booth_participant(booth_id,role,booth:booth_id(code))")
          .eq("exhibitor_id", str(part.exhibitor_id))
          .neq("exhibition_id", str(part.exhibition_id))
          .order("id")
          .range(a, b),
      "다른 회차 참가",
    );
    // 방문객 부스 화면이 읽는다. 서비스에 안 올린 행사(0101)의 참가는 보이지 않는다.
    const published = await this.publishedExhibitionIds(others.map((o) => str(((o.exhibition ?? {}) as Row).id)));
    const out: BoothAppearance[] = [];
    for (const o of others) {
      const ex = (o.exhibition ?? {}) as Row;
      if (!published.has(str(ex.id))) continue;
      for (const bp of (o.booth_participant ?? []) as Row[]) {
        if (bp.role !== "primary") continue;
        out.push({
          exhibitionName: str(ex.name),
          startDate: str(ex.start_date),
          displayName: str(o.display_name),
          boothId: str(bp.booth_id),
          boothCode: optStr(((bp.booth ?? {}) as Row).code),
        });
      }
    }
    return out.sort((a, b) => b.startDate.localeCompare(a.startDate));
  }

  async listExhibitorLinkCandidates(status = "pending"): Promise<ExhibitorLinkCandidate[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (a, b) => db.from("exhibitor_link_candidate").select("*").eq("status", status).order("created_at").range(a, b),
      "연결 후보",
    );
    return rows.map(mapLinkCandidate);
  }

  async countExhibitorLinkCandidates(status = "pending"): Promise<number> {
    // head:true는 없는 표에도 에러를 안 낸다(CLAUDE.md). 한 줄만 읽으면서 count를 받아 실패를 드러낸다.
    const db = createServiceClient();
    const { count, error } = await db
      .from("exhibitor_link_candidate")
      .select("id", { count: "exact" })
      .eq("status", status)
      .limit(1);
    if (error) throw new Error(`연결 후보 세기 실패: ${error.message}`);
    if (count === null) throw new Error("연결 후보 세기 실패: count 없음");
    return count;
  }

  async decideExhibitorLinkCandidate(
    id: string,
    decision: "approved" | "rejected",
    actor: string | null,
  ): Promise<ExhibitorLinkCandidate | null> {
    const db = createServiceClient();
    const { data: cand, error } = await db.from("exhibitor_link_candidate").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`연결 후보 조회 실패: ${error.message}`);
    if (!cand || (cand as Row).status !== "pending") return cand ? mapLinkCandidate(cand as Row) : null;
    const c = cand as Row;
    if (decision === "approved") {
      // 그 출전이 지금 속한 브랜드(from)를 대상(to)에 통째로 합친다 — 모든 회차.
      // 출전은 후보의 participant_id(0062, 0063이 채움)가 먼저고, 없으면 부스의 대표 배정으로 찾는다.
      let participantId = optStr(c.participant_id) ?? null;
      if (!participantId) {
        if (!optStr(c.booth_id)) throw new Error("이 후보는 출전도 부스도 가리키지 않아요");
        const { data: asg, error: e1 } = await db
          .from("booth_participant").select("participant_id").eq("booth_id", str(c.booth_id)).eq("role", "primary").maybeSingle();
        if (e1) throw new Error(`부스 배정 조회 실패: ${e1.message}`);
        if (!asg) throw new Error("이 부스는 아직 참가사에 배정되지 않았습니다 — 백필부터");
        participantId = str((asg as Row).participant_id);
      }
      const { data: fromP, error: e2 } = await db
        .from("exhibition_participant").select("exhibitor_id").eq("id", participantId).single();
      if (e2) throw new Error(`참가 사실 조회 실패: ${e2.message}`);
      const from = str((fromP as Row).exhibitor_id);
      const to = str(c.exhibitor_id);
      if (from !== to) await this.mergeExhibitor(from, to);
    }
    const res = await db
      .from("exhibitor_link_candidate")
      .update({ status: decision, reviewed_at: now(), reviewed_by: actor })
      .eq("id", id)
      .select("*")
      .single();
    return mapLinkCandidate(wrote(res, "연결 후보 판단") as Row);
  }

  async moveParticipation(plan: MovePlan, audit: AuditContext): Promise<{ exhibitorId: string; participantId: string }> {
    const db = createServiceClient();
    const P = plan.participantId;
    // 0. 계획을 세운 뒤 바뀌지 않았나 — 참가의 브랜드와 부스 배정. 다르면 아무것도 쓰지 않는다.
    const { data: cur, error: e0 } = await db.from("exhibition_participant").select("exhibitor_id").eq("id", P).maybeSingle();
    if (e0) throw new Error(`참가 조회 실패: ${e0.message}`);
    if (!cur || str((cur as Row).exhibitor_id) !== plan.from.exhibitorId) throw new Error("참가의 브랜드가 그사이 바뀌었어요. 새로 고친 뒤 다시 해 주세요");
    const { data: asg, error: e1 } = await db.from("booth_participant").select("booth_id").eq("participant_id", P);
    if (e1) throw new Error(`부스 배정 조회 실패: ${e1.message}`);
    const now0 = new Set(((asg ?? []) as Row[]).map((r) => str(r.booth_id)));
    const planned = new Set([...plan.boothIds, ...plan.keptBoothIds]);
    if (now0.size !== planned.size || [...planned].some((id) => !now0.has(id)))
      throw new Error("참가의 부스가 그사이 바뀌었어요. 새로 고친 뒤 다시 해 주세요");
    // merge는 P를 지운다. 카드뉴스 편 줄(0084)은 on delete cascade라 먼저 옮기는데, 같은 편에 남는 참가도 있으면 옮길 수 없다.
    let episodes: string[] = [];
    if (plan.action === "merge") {
      const { data: eps, error: e2 } = await db.from("card_news_episode_brand").select("episode_id,participant_id").in("participant_id", [P, plan.into!.participantId]);
      if (e2 && !isMissingTable(e2)) throw new Error(`카드뉴스 편 조회 실패: ${e2.message}`);
      const rows = (eps ?? []) as Row[];
      episodes = rows.filter((r) => r.participant_id === P).map((r) => str(r.episode_id));
      const both = episodes.filter((id) => rows.some((r) => r.participant_id === plan.into!.participantId && r.episode_id === id));
      if (both.length) throw new Error(`두 참가가 같은 카드뉴스 편(${both.join(", ")})에 들어 있어요. 편에서 하나를 빼고 다시 해 주세요`);
    }

    // 1. 대상 브랜드와 참가(필요하면 만든다).
    let exhibitorId: string;
    if ("new" in plan.target) {
      const made = await this.applyExhibitorPlan({
        exhibitors: [
          {
            key: "new:move",
            canonicalName: plan.target.new.name,
            instagramUrl: plan.target.new.instagramUrl,
            websiteUrl: plan.target.new.websiteUrl,
            metadata: { movedFrom: { participantId: P, exhibitorId: plan.from.exhibitorId } },
          },
        ],
        participants: [],
        assignments: [],
        candidates: [],
      });
      exhibitorId = made.ids.exhibitors["new:move"];
    } else exhibitorId = plan.target.exhibitorId;

    let participantId: string;
    if (plan.action === "reassign") {
      wrote(
        await db.from("exhibition_participant").update({ exhibitor_id: exhibitorId, updated_at: now() }).eq("id", P).eq("exhibitor_id", plan.from.exhibitorId).select("id"),
        "참가 옮기기",
      );
      participantId = P;
    } else {
      if (plan.into) participantId = plan.into.participantId;
      else {
        const made = await this.applyExhibitorPlan({
          exhibitors: [],
          participants: [
            {
              key: "new:split",
              exhibitorRef: { existing: exhibitorId },
              exhibitionId: plan.exhibitionId,
              displayName: plan.newParticipantName ?? plan.displayName,
              metadata: { splitFrom: P },
            },
          ],
          assignments: [],
          candidates: [],
        });
        participantId = made.ids.participants["new:split"];
      }
      // 2. 부스 배정을 옮긴다. 지우고 다시 넣지 않고 고친다 — 중간에 실패해도 부스가 브랜드 없이 남지 않는다.
      if (plan.boothIds.length) {
        const moved = maybeWrote(
          await db.from("booth_participant").update({ participant_id: participantId }).eq("participant_id", P).in("booth_id", plan.boothIds).select("booth_id"),
          "부스 배정 옮기기",
        );
        if ((moved ?? []).length !== plan.boothIds.length) throw new Error("부스 배정을 다 옮기지 못했어요. 새로 고친 뒤 다시 해 주세요");
      }
      if (plan.action === "merge") {
        if (episodes.length)
          maybeWrote(
            await db.from("card_news_episode_brand").update({ participant_id: participantId, updated_at: now() }).eq("participant_id", P).select("episode_id"),
            "카드뉴스 편 줄 옮기기",
          );
        // 출전 칸(0061)과 허락(0062)은 지우면 cascade로 사라지거나(칸) 막힌다(허락) — 먼저 옮긴다. mergeExhibitor와 같은 순서.
        await this.moveProfileFields({ participantId: P }, { participantId });
        if (await this.hasParticipantOutreach()) await this.moveOutreach("move_participant_permission", P, participantId);
        maybeWrote(await db.from("exhibition_participant").delete().eq("id", P).select("id"), "옮긴 참가 정리");
      }
    }

    // 3. 대기 후보 닫기(사람이 방금 정한 것).
    for (const c of plan.closeCandidates)
      maybeWrote(
        await db
          .from("exhibitor_link_candidate")
          .update({ status: c.status, reviewed_at: now(), reviewed_by: audit.actor ?? null })
          .eq("participant_id", c.participantId)
          .eq("exhibitor_id", c.exhibitorId)
          .eq("status", "pending")
          .select("id"),
        "연결 후보 닫기",
      );

    const done = { exhibitorId, participantId };
    await this.recordChanges(moveChangeEntries(plan, done, audit));
    return done;
  }

  // --- 브랜드 컨택(0061) ---------------------------------------------------
  // 운영자 화면만 읽고 쓴다. 정책이 없어 anon으로는 0행이니 전부 서비스 롤.

  async listBrandContacts(opts?: { exhibitionId?: string }): Promise<BrandContact[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>((a, b) => {
      let q = db.from("brand_contact").select("*");
      if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
      return q.order("booth_id").range(a, b);
    }, "브랜드 컨택");
    return rows.map(mapBrandContact);
  }

  async getBrandContact(boothId: string): Promise<BrandContact | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("brand_contact").select("*").eq("booth_id", boothId).maybeSingle();
    if (error) throw new Error(`브랜드 컨택 조회 실패: ${error.message}`);
    return data ? mapBrandContact(data as Row) : null;
  }

  async upsertBrandContact(
    boothId: string,
    patch: BrandContactPatch,
    actor: string | null,
  ): Promise<BrandContact | null> {
    const db = createServiceClient();
    const { data: booth, error } = await db.from("booth").select("id,exhibition_id").eq("id", boothId).maybeSingle();
    if (error) throw new Error(`부스 조회 실패: ${error.message}`);
    if (!booth) return null;
    const at = now();
    // 체크리스트는 기존 완료 시각과 합쳐야 해서 읽고 쓴다. 운영자 한두 명이 쓰는
    // 화면이라 경합은 감수한다(마지막 저장이 이긴다).
    const prev = (await this.getBrandContact(boothId)) ?? emptyContact(boothId, str((booth as Row).exhibition_id), at);
    const next = mergeContactPatch(prev, patch, actor, at);
    const res = await db
      .from("brand_contact")
      .upsert(brandContactRow(next), { onConflict: "booth_id" })
      .select("*")
      .single();
    return mapBrandContact(wrote(res, "브랜드 컨택 저장") as Row);
  }

  async listBrandContactLogs(boothId: string): Promise<BrandContactLog[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (a, b) =>
        db.from("brand_contact_log").select("*").eq("booth_id", boothId).order("occurred_at", { ascending: false }).range(a, b),
      "브랜드 컨택 로그",
    );
    return rows.map(mapBrandContactLog);
  }

  async listBrandContactLogsForBooths(boothIds: string[]): Promise<BrandContactLog[]> {
    const db = createServiceClient();
    // 조각 하나(부스 200곳)의 기록이 1천 줄을 넘을 수 있다 — 조각 안에서도 끝까지 읽는다.
    const rows = await inChunks<Row>([...new Set(boothIds)], "브랜드 컨택 로그", async (slice) => ({
      data: await readAll<Row>(
        (a, b) => db.from("brand_contact_log").select("*").in("booth_id", slice).order("id").range(a, b),
        "브랜드 컨택 로그",
      ),
      error: null,
    }));
    return rows.map(mapBrandContactLog);
  }

  // --- 연락 목표 모양(정규화 초안 STEP 1: brand_outreach, participant_permission, brand_outreach_log) ---
  // ⚠️ 운영에 아직 없는 테이블이다. hasParticipantOutreach()가 true일 때만 부른다(outreach-store.ts).
  // 칸 이름은 초안(docs/schema-normalization 브랜치 supabase/migrations/_draft/participant-rekey.draft.sql)을 따른다.

  async hasParticipantOutreach(): Promise<boolean> {
    if (participantOutreachReady) return true;
    // head:true 카운트는 없는 테이블에도 에러를 안 낸다(CLAUDE.md) — 행을 읽어 본다.
    const db = createServiceClient();
    const { error } = await db.from("participant_permission").select("participant_id").limit(1);
    // 있을 때만 기억한다. 없으면 다음 요청에 다시 본다(적용 뒤 재배포 없이도 넘어가게).
    if (!error) participantOutreachReady = true;
    return participantOutreachReady;
  }

  async listParticipantPermissions(exhibitionId: string): Promise<ParticipantPermission[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (a, b) => db.from("participant_permission").select("*").eq("exhibition_id", exhibitionId).order("participant_id").range(a, b),
      "출전 허락",
    );
    return rows.map(mapPermission);
  }

  async upsertParticipantPermission(
    participantId: string,
    patch: ParticipantPermissionPatch,
    actor: string | null,
  ): Promise<ParticipantPermission | null> {
    const db = createServiceClient();
    const { data: p, error } = await db.from("exhibition_participant").select("id,exhibition_id").eq("id", participantId).maybeSingle();
    if (error) throw new Error(`출전 조회 실패: ${error.message}`);
    if (!p) return null;
    const at = now();
    const { data: cur, error: e2 } = await db.from("participant_permission").select("*").eq("participant_id", participantId).maybeSingle();
    if (e2) throw new Error(`출전 허락 조회 실패: ${e2.message}`);
    const prev = cur ? mapPermission(cur as Row) : emptyPermission(participantId, str((p as Row).exhibition_id), at);
    const next = mergePermissionPatch(prev, patch, actor, at);
    const res = await db
      .from("participant_permission")
      .upsert(
        {
          participant_id: next.participantId,
          exhibition_id: next.exhibitionId,
          status: next.status,
          sent_at: next.sentAt,
          reply: next.reply,
          allowed_use: next.allowedUse,
          photo_source: next.photoSource,
          text_source: next.textSource,
          notes: next.notes,
          checklist: next.checklist,
          updated_by: next.updatedBy,
          created_at: next.createdAt,
          updated_at: next.updatedAt,
        },
        { onConflict: "participant_id" },
      )
      .select("*")
      .single();
    return mapPermission(wrote(res, "출전 허락 저장") as Row);
  }

  async listBrandOutreach(exhibitorIds: string[]): Promise<BrandOutreach[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>([...new Set(exhibitorIds)], "브랜드 연락처", (slice) =>
      db.from("brand_outreach").select("*").in("exhibitor_id", slice),
    );
    return rows.map(mapOutreach);
  }

  async upsertBrandOutreach(exhibitorId: string, patch: BrandOutreachPatch, actor: string | null): Promise<BrandOutreach | null> {
    const db = createServiceClient();
    const { data: ex, error } = await db.from("exhibitor").select("id").eq("id", exhibitorId).maybeSingle();
    if (error) throw new Error(`브랜드 조회 실패: ${error.message}`);
    if (!ex) return null;
    const at = now();
    const { data: cur, error: e2 } = await db.from("brand_outreach").select("*").eq("exhibitor_id", exhibitorId).maybeSingle();
    if (e2) throw new Error(`브랜드 연락처 조회 실패: ${e2.message}`);
    const next = mergeOutreachPatch(cur ? mapOutreach(cur as Row) : emptyOutreach(exhibitorId, at), patch, actor, at);
    const res = await db
      .from("brand_outreach")
      .upsert(
        {
          exhibitor_id: next.exhibitorId,
          channel: next.channel,
          handle: next.handle,
          do_not_contact: next.doNotContact,
          notes: next.notes,
          updated_by: next.updatedBy,
          created_at: next.createdAt,
          updated_at: next.updatedAt,
        },
        { onConflict: "exhibitor_id" },
      )
      .select("*")
      .single();
    return mapOutreach(wrote(res, "브랜드 연락처 저장") as Row);
  }

  async listBrandOutreachLogs(exhibitorIds: string[]): Promise<BrandOutreachLog[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>([...new Set(exhibitorIds)], "브랜드 VOC", async (slice) => ({
      data: await readAll<Row>(
        (a, b) => db.from("brand_outreach_log").select("*").in("exhibitor_id", slice).order("id").range(a, b),
        "브랜드 VOC",
      ),
      error: null,
    }));
    return rows.map(mapOutreachLog);
  }

  async addBrandOutreachLog(
    input: BrandContactLogInput & { exhibitorId: string; participantId?: string | null },
    actor: string | null,
  ): Promise<BrandOutreachLog | null> {
    const db = createServiceClient();
    const { data: ex, error } = await db.from("exhibitor").select("id").eq("id", input.exhibitorId).maybeSingle();
    if (error) throw new Error(`브랜드 조회 실패: ${error.message}`);
    if (!ex) return null;
    if (input.participantId) {
      const { data: p, error: e2 } = await db.from("exhibition_participant").select("exhibitor_id").eq("id", input.participantId).maybeSingle();
      if (e2) throw new Error(`출전 조회 실패: ${e2.message}`);
      if (!p || str((p as Row).exhibitor_id) !== input.exhibitorId) throw new Error("출전이 그 브랜드의 것이 아니에요");
    }
    const at = now();
    const res = await db
      .from("brand_outreach_log")
      .insert({
        id: uid("bol"),
        exhibitor_id: input.exhibitorId,
        participant_id: input.participantId ?? null,
        direction: input.direction,
        kind: input.kind,
        channel: input.channel ?? null,
        summary: input.summary,
        actor,
        occurred_at: input.occurredAt ?? at,
        created_at: at,
      })
      .select("*")
      .single();
    return mapOutreachLog(wrote(res, "브랜드 VOC 저장") as Row);
  }

  async addBrandContactLog(
    boothId: string,
    input: BrandContactLogInput,
    actor: string | null,
  ): Promise<BrandContactLog | null> {
    const db = createServiceClient();
    // 로그는 brand_contact(booth_id)를 FK로 가리킨다 — 행이 없으면 빈 행을 먼저 둔다.
    if (!(await this.getBrandContact(boothId))) {
      const made = await this.upsertBrandContact(boothId, {}, actor);
      if (!made) return null;
    }
    const at = now();
    const res = await db
      .from("brand_contact_log")
      .insert({
        id: uid("bcl"),
        booth_id: boothId,
        direction: input.direction,
        kind: input.kind,
        channel: input.channel ?? null,
        summary: input.summary,
        actor,
        occurred_at: input.occurredAt ?? at,
        created_at: at,
      })
      .select("*")
      .single();
    return mapBrandContactLog(wrote(res, "브랜드 컨택 로그 저장") as Row);
  }

  /** from 참가사를 to에 합친다. 같은 회차에 to의 참가 사실이 이미 있으면 부스 배정을
   *  그쪽으로 옮기고 from의 참가 사실은 지운다. 없으면 참가 사실의 주인을 바꾼다. */
  private async mergeExhibitor(from: string, to: string): Promise<void> {
    const db = createServiceClient();
    // 연락 테이블(0062)은 on delete restrict다 — 지우기 전에 옮긴다. 테이블이 없으면(STEP 1 전) 건너뛴다.
    const outreach = await this.hasParticipantOutreach();
    const { data: fromPs, error } = await db.from("exhibition_participant").select("id,exhibition_id").eq("exhibitor_id", from);
    if (error) throw new Error(`참가 사실 조회 실패: ${error.message}`);
    for (const p of (fromPs ?? []) as Row[]) {
      const { data: same, error: e } = await db
        .from("exhibition_participant").select("id").eq("exhibitor_id", to).eq("exhibition_id", str(p.exhibition_id)).maybeSingle();
      if (e) throw new Error(`참가 사실 조회 실패: ${e.message}`);
      if (same) {
        maybeWrote(
          await db.from("booth_participant").update({ participant_id: str((same as Row).id) }).eq("participant_id", str(p.id)).select("booth_id"),
          "부스 배정 이동",
        );
        // 출전 칸(0061)도 옮긴다 — 참가 사실을 지우면 cascade로 사라진다.
        await this.moveProfileFields({ participantId: str(p.id) }, { participantId: str((same as Row).id) });
        if (outreach) await this.moveOutreach("move_participant_permission", str(p.id), str((same as Row).id));
        maybeWrote(await db.from("exhibition_participant").delete().eq("id", str(p.id)).select("id"), "참가 사실 정리");
      } else {
        wrote(
          await db.from("exhibition_participant").update({ exhibitor_id: to, updated_at: now() }).eq("id", str(p.id)).select("id"),
          "참가 사실 이동",
        );
      }
    }
    // from을 겨눈 다른 후보는 대상이 사라지니 정리한다.
    maybeWrote(
      await db.from("exhibitor_link_candidate").update({ status: "superseded", reviewed_at: now() }).eq("exhibitor_id", from).eq("status", "pending").select("id"),
      "연결 후보 정리",
    );
    // 브랜드 칸(0061)을 옮긴 뒤에 지운다 — 먼저 지우면 cascade로 사라진다.
    await this.moveProfileFields({ exhibitorId: from }, { exhibitorId: to });
    if (outreach) await this.moveOutreach("move_brand_outreach", from, to);
    // 브랜드 하트(0068)는 cascade라 지우기 전에 옮긴다.
    await this.moveBrandHearts(from, to);
    // 이름과 파일 키(brands.v1 metadata.brandKeys)를 대상에 남긴다. 키를 잃으면 같은 brands.v1 파일을
    // 다시 올릴 때 이 브랜드를 못 찾아 새로 만들고 참가도 하나 더 생긴다(2026-11-20).
    const { data: pair, error: pe } = await db.from("exhibitor").select("id,canonical_name,aliases,metadata").in("id", [from, to]);
    if (pe) throw new Error(`참가사 조회 실패: ${pe.message}`);
    const fromRow = ((pair ?? []) as Row[]).find((r) => r.id === from);
    const toRow = ((pair ?? []) as Row[]).find((r) => r.id === to);
    if (fromRow && toRow) {
      const carried = carryIdentity(
        { canonicalName: str(fromRow.canonical_name), aliases: strArr(fromRow.aliases), metadata: (fromRow.metadata ?? {}) as Row },
        { canonicalName: str(toRow.canonical_name), aliases: strArr(toRow.aliases), metadata: (toRow.metadata ?? {}) as Row },
      );
      if (carried)
        wrote(
          await db.from("exhibitor").update({ aliases: carried.aliases, metadata: carried.metadata, updated_at: now() }).eq("id", to).select("id"),
          "참가사 이름과 파일 키 옮기기",
        );
    }
    maybeWrote(await db.from("exhibitor").delete().eq("id", from).select("id"), "참가사 정리");
  }

  /** 합칠 때 브랜드 하트 옮기기. 이미 to에 하트가 있는 사람은 하나로 합친다.
   *  0068 적용 전(표 없음)이면 옮길 것도 없으니 건너뛴다. */
  private async moveBrandHearts(from: string, to: string): Promise<void> {
    const db = createServiceClient();
    const { data, error } = await db.from("brand_heart").select("*").eq("exhibitor_id", from);
    if (error) {
      if (isMissingTable(error)) return;
      throw new Error(`브랜드 하트 조회 실패: ${error.message}`);
    }
    const rows = (data ?? []) as Row[];
    if (rows.length === 0) return;
    loggedWrite(
      await db.from("brand_heart").upsert(
        // source(0074)는 있을 때만 옮긴다 — 적용 전이면 컬럼이 없다.
        rows.map((r) => ({
          user_id: str(r.user_id),
          exhibitor_id: to,
          created_at: str(r.created_at),
          ...(r.source !== undefined ? { source: str(r.source) } : {}),
        })),
        { onConflict: "user_id,exhibitor_id", ignoreDuplicates: true },
      ),
      "브랜드 하트 이동",
    );
    maybeWrote(await db.from("brand_heart").delete().eq("exhibitor_id", from).select("user_id"), "브랜드 하트 정리");
  }

  /** 합칠 때 연락 옮기기 — SQL 함수(0062) 한 번으로 한 트랜잭션. 규칙은 함수 주석, mock은 같은 일을 한다. */
  private async moveOutreach(fn: "move_participant_permission" | "move_brand_outreach", from: string, to: string): Promise<void> {
    const { error } = await createServiceClient().rpc(fn, { p_from: from, p_to: to });
    if (error) throw new Error(`연락 이동 실패(${fn}): ${error.message}`);
  }

  /**
   * 합칠 때 칸 옮기기 — SQL 함수 move_brand_profile_fields(0061) 한 번으로 한 트랜잭션에
   * 묶는다. 대상에 없는 칸만 새 id로 넣고 from 칸은 전부 지운다(planFieldMerge와 같은 규칙,
   * mock은 그 함수로 같은 일을 한다). 예전처럼 넣기와 지우기를 따로 부르면 중간에 실패할 때
   * 칸이 일부만 옮겨진다.
   */
  private async moveProfileFields(from: ProfileSubject, to: ProfileSubject): Promise<void> {
    const kind = "exhibitorId" in from ? "ex" : "pt";
    const fromId = "exhibitorId" in from ? from.exhibitorId : from.participantId;
    const toId = "exhibitorId" in to ? to.exhibitorId : to.participantId;
    const db = createServiceClient();
    const { error } = await db.rpc("move_brand_profile_fields", { p_kind: kind, p_from: fromId, p_to: toId });
    if (error) throw new Error(`프로필 칸 이동 실패: ${error.message}`);
  }

  // --- 브랜드 프로필 칸(0061) ----------------------------------------------

  async listProfileFields(q?: { exhibitorIds?: string[]; participantIds?: string[] }): Promise<ProfileField[]> {
    const db = createServiceClient();
    if (!q) {
      const rows = await readAll<Row>(
        (a, b) => db.from("brand_profile_field").select("*").order("id").range(a, b),
        "프로필 칸",
      );
      return rows.map(mapProfileField);
    }
    const [ex, pt] = await Promise.all([
      inChunks<Row>(q.exhibitorIds ?? [], "브랜드 칸", (slice) =>
        db.from("brand_profile_field").select("*").in("exhibitor_id", slice),
      ),
      inChunks<Row>(q.participantIds ?? [], "출전 칸", (slice) =>
        db.from("brand_profile_field").select("*").in("participant_id", slice),
      ),
    ]);
    return [...ex, ...pt].map(mapProfileField);
  }

  async upsertProfileField(input: {
    subject: ProfileSubject;
    field: string;
    value: unknown;
    sources: string[];
    status: ProfileFieldStatus;
    actor: string | null;
  }): Promise<ProfileField | null> {
    const db = createServiceClient();
    const s = input.subject;
    const { data: owner, error } =
      "exhibitorId" in s
        ? await db.from("exhibitor").select("id").eq("id", s.exhibitorId).maybeSingle()
        : await db.from("exhibition_participant").select("id").eq("id", s.participantId).maybeSingle();
    if (error) throw new Error(`프로필 대상 조회 실패: ${error.message}`);
    if (!owner) return null;
    const at = now();
    const res = await db
      .from("brand_profile_field")
      .upsert(
        {
          ...profileFieldRow(
            {
              id: profileFieldId(s, input.field),
              field: input.field,
              value: input.value,
              sources: input.sources,
              status: input.status,
              verifiedAt: at,
              actor: input.actor,
            },
            s,
          ),
          updated_at: at,
        },
        { onConflict: "id" },
      )
      .select("*")
      .single();
    return mapProfileField(wrote(res, "프로필 칸 저장") as Row);
  }

  async upsertProfileFields(
    inputs: Parameters<SupabaseRepository["upsertProfileField"]>[0][],
  ): Promise<(ProfileField | null)[]> {
    if (inputs.length === 0) return [];
    const db = createServiceClient();
    // 대상이 있는지 한 번에 본다(upsertProfileField가 칸마다 하던 조회).
    const exIds = [...new Set(inputs.flatMap((i) => ("exhibitorId" in i.subject ? [i.subject.exhibitorId] : [])))];
    const ptIds = [...new Set(inputs.flatMap((i) => ("participantId" in i.subject ? [i.subject.participantId] : [])))];
    const [ex, pt] = await Promise.all([
      inChunks<Row>(exIds, "프로필 대상(브랜드)", (slice) => db.from("exhibitor").select("id").in("id", slice)),
      inChunks<Row>(ptIds, "프로필 대상(출전)", (slice) => db.from("exhibition_participant").select("id").in("id", slice)),
    ]);
    const owners = new Set([...ex, ...pt].map((r) => str(r.id)));
    const ownerOf = (s: ProfileSubject) => ("exhibitorId" in s ? s.exhibitorId : s.participantId);
    const at = now();
    const rows = inputs
      .filter((i) => owners.has(ownerOf(i.subject)))
      .map((i) => ({
        ...profileFieldRow(
          {
            id: profileFieldId(i.subject, i.field),
            field: i.field,
            value: i.value,
            sources: i.sources,
            status: i.status,
            verifiedAt: at,
            actor: i.actor,
          },
          i.subject,
        ),
        updated_at: at,
      }));
    const saved = new Map<string, ProfileField>();
    for (let i = 0; i < rows.length; i += 500) {
      const res = await db.from("brand_profile_field").upsert(rows.slice(i, i + 500), { onConflict: "id" }).select("*");
      for (const r of wrote(res, "프로필 칸 저장") as Row[]) saved.set(str(r.id), mapProfileField(r));
    }
    return inputs.map((i) => saved.get(profileFieldId(i.subject, i.field)) ?? null);
  }

  async listPrimaryBrandLinks(boothIds: string[]): Promise<Record<string, PrimaryBrandLink>> {
    const db = createServiceClient();
    // 브랜드 이름은 같은 문장 안의 조인으로 읽는다(2026-12-13) — 목록 500곳에도 조회가 늘지 않는다.
    const rows = await inChunks<Row>(boothIds, "부스 대표 브랜드", (slice) =>
      db
        .from("booth_participant")
        .select(
          "booth_id, participant_id, participant:participant_id(exhibitor_id, display_name, aliases, exhibitor:exhibitor_id(canonical_name, legal_name, aliases))",
        )
        .eq("role", "primary")
        .in("booth_id", slice),
    );
    const out: Record<string, PrimaryBrandLink> = {};
    for (const r of rows) {
      const participant = (r.participant ?? null) as Row | null;
      const exhibitorId = optStr(participant?.exhibitor_id);
      if (!exhibitorId) continue;
      const link: PrimaryBrandLink = { exhibitorId, participantId: str(r.participant_id) };
      const exhibitor = (participant?.exhibitor ?? null) as Row | null;
      const name = optStr(exhibitor?.canonical_name);
      if (name) link.exhibitorName = name;
      const brandNames = [
        optStr(exhibitor?.legal_name),
        ...strArr(exhibitor?.aliases),
        optStr(participant?.display_name),
        ...strArr(participant?.aliases),
      ].filter((x): x is string => !!x);
      if (brandNames.length) link.brandNames = [...new Set(brandNames)];
      out[str(r.booth_id)] = link;
    }
    return out;
  }

  async listBoothShortSummaries(boothIds: string[]): Promise<BoothShortSummary[]> {
    const ids = [...new Set(boothIds)];
    if (ids.length === 0) return [];
    const db = createServiceClient();
    const slices: string[][] = [];
    for (let i = 0; i < ids.length; i += IN_CHUNK) slices.push(ids.slice(i, i + IN_CHUNK));
    const results = await Promise.all(slices.map((slice) => db.from("booth_short_summary").select("*").in("booth_id", slice)));
    const out: BoothShortSummary[] = [];
    for (const { data, error } of results) {
      // 표가 없으면(0104 적용 전) 빈 목록으로 위장하지 않고 알린다. 부스 API는 잡아서 분류 이름으로 물러선다.
      if (isMissingTable(error)) throw new MissingTableError("booth_short_summary", error?.code);
      if (error) throw new Error(`부스 짧은 요약 조회 실패: ${error.message}`);
      out.push(...((data ?? []) as Row[]).map(mapShortSummary));
    }
    return out;
  }

  async saveBoothShortSummary(
    boothId: string,
    patch: BoothShortSummaryPatch,
    audit: AuditContext,
  ): Promise<BoothShortSummary> {
    const db = createServiceClient();
    const prevRes = await db.from("booth_short_summary").select("*").eq("booth_id", boothId).maybeSingle();
    if (isMissingTable(prevRes.error)) throw new MissingTableError("booth_short_summary", prevRes.error?.code);
    if (prevRes.error) throw new Error(`부스 짧은 요약 읽기 실패: ${prevRes.error.message}`);
    const prev = prevRes.data ? mapShortSummary(prevRes.data as Row) : null;
    // undefined인 칸은 페이로드에서 뺀다 — upsert는 실린 칸만 갈아끼운다(upsertBoothEnrichment와 같은 규칙).
    const row: Record<string, unknown> = { booth_id: boothId, updated_at: new Date().toISOString(), updated_by: audit.actor ?? null };
    const put = (col: string, v: unknown) => {
      if (v !== undefined) row[col] = v;
    };
    put("text", patch.text);
    put("origin", patch.origin);
    put("hidden", patch.hidden);
    put("tag_line", patch.tagLine);
    put("issues", patch.issues);
    put("input_source", patch.inputSource);
    put("input_hash", patch.inputHash);
    put("generated_at", patch.generatedAt);
    const res = await db.from("booth_short_summary").upsert(row, { onConflict: "booth_id" }).select("*").single();
    const saved = mapShortSummary(wrote(res, "부스 짧은 요약 저장") as Row);
    const { data: booth } = await db.from("booth").select("exhibition_id").eq("id", boothId).maybeSingle();
    await this.recordChange({
      entity: "booth_short_summary",
      entityId: boothId,
      scopeId: booth ? str((booth as Row).exhibition_id) : null,
      source: audit.source,
      actor: audit.actor,
      reason: audit.reason,
      fieldDiffs: diffFields(
        prev as unknown as Record<string, unknown> | null,
        saved as unknown as Record<string, unknown>,
        AUDIT_SPECS.booth_short_summary.fields,
      ),
    });
    return saved;
  }

  async upsertProfileFieldIfUnchanged(
    input: {
      subject: ProfileSubject;
      field: string;
      value: unknown;
      sources: string[];
      status: ProfileFieldStatus;
      actor: string | null;
    },
    expected: Pick<ProfileField, "status" | "updatedAt"> | null,
  ): Promise<{ ok: true; field: ProfileField } | { ok: false; reason: "changed" | "no-subject" }> {
    const db = createServiceClient();
    const s = input.subject;
    const { data: owner, error } =
      "exhibitorId" in s
        ? await db.from("exhibitor").select("id").eq("id", s.exhibitorId).maybeSingle()
        : await db.from("exhibition_participant").select("id").eq("id", s.participantId).maybeSingle();
    if (error) throw new Error(`프로필 대상 조회 실패: ${error.message}`);
    if (!owner) return { ok: false, reason: "no-subject" };
    const at = now();
    const id = profileFieldId(s, input.field);
    const row = {
      ...profileFieldRow(
        { id, field: input.field, value: input.value, sources: input.sources, status: input.status, verifiedAt: at, actor: input.actor },
        s,
      ),
      updated_at: at,
    };
    // 조건은 DB가 한 문장 안에서 본다 — 읽기와 쓰기 사이에 사람이 고친 칸은 0행으로 끝난다.
    // - 행이 없었으면: insert ... on conflict do nothing(ignoreDuplicates). 그사이 누가 만들었으면 0행.
    // - 있었으면: update ... where id = ? and status = <읽은 상태> and updated_at = <읽은 시각>.
    const res = expected
      ? await db
          .from("brand_profile_field")
          .update(row)
          .eq("id", id)
          .eq("status", expected.status)
          .eq("updated_at", expected.updatedAt)
          .select("*")
      : await db.from("brand_profile_field").upsert(row, { onConflict: "id", ignoreDuplicates: true }).select("*");
    const rows = (maybeWrote(res, "프로필 칸 조건부 저장") as Row[] | null) ?? [];
    return rows.length ? { ok: true, field: mapProfileField(rows[0]) } : { ok: false, reason: "changed" };
  }

  async getBrandIntroFieldForBooth(boothId: string): Promise<ProfileField | null> {
    const db = createServiceClient();
    const { data: asg, error } = await db
      .from("booth_participant")
      .select("participant:participant_id(exhibitor_id)")
      .eq("booth_id", boothId)
      .eq("role", "primary")
      .maybeSingle();
    if (error) throw new Error(`부스 배정 조회 실패: ${error.message}`);
    const exhibitorId = optStr((((asg as Row | null)?.participant ?? null) as Row | null)?.exhibitor_id);
    if (!exhibitorId) return null;
    const { data, error: e2 } = await db
      .from("brand_profile_field")
      .select("*")
      .eq("id", profileFieldId({ exhibitorId }, "intro"))
      .maybeSingle();
    if (e2) throw new Error(`브랜드 소개 조회 실패: ${e2.message}`);
    return data ? mapProfileField(data as Row) : null;
  }

  async listBrandPhotoSources(
    links: { exhibitorId: string; participantId: string }[],
  ): Promise<{ photos: Record<string, ProfileField>; permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }> }> {
    const db = createServiceClient();
    const fieldIds = [...new Set(links.map((l) => profileFieldId({ exhibitorId: l.exhibitorId }, "photos")))];
    const participantIds = [...new Set(links.map((l) => l.participantId))];
    // 실패는 throw(inChunks) — "사진 없음"으로 위장하지 않는다. 화면 쪽(lib/brands/booth-photos.ts)이 받아서 접는다.
    const [fields, perms] = await Promise.all([
      inChunks<Row>(fieldIds, "브랜드 사진 칸", (slice) => db.from("brand_profile_field").select("*").in("id", slice)),
      inChunks<Row>(participantIds, "출전 허락", (slice) =>
        db.from("participant_permission").select("participant_id,status,allowed_use").in("participant_id", slice),
      ),
    ]);
    const photos: Record<string, ProfileField> = {};
    for (const r of fields) {
      const f = mapProfileField(r);
      if (f.exhibitorId) photos[f.exhibitorId] = f;
    }
    const permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }> = {};
    for (const r of perms)
      permissions[str(r.participant_id)] = {
        status: str(r.status) as BrandContactStatus,
        allowedUse: Array.isArray(r.allowed_use) ? (r.allowed_use as unknown[]).map(String) : [],
      };
    return { photos, permissions };
  }

  async deleteProfileField(subject: ProfileSubject, field: string): Promise<boolean> {
    const db = createServiceClient();
    const rows = maybeWrote(
      await db.from("brand_profile_field").delete().eq("id", profileFieldId(subject, field)).select("id"),
      "프로필 칸 비우기",
    );
    return (rows?.length ?? 0) > 0;
  }

  async createEnrichmentCandidates(
    rows: Omit<EnrichmentCandidate, "id" | "createdAt" | "status">[],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const db = createServiceClient();
    // .select()를 붙여야 저장된 행이 돌아온다 — 없으면 wrote()가 성공을 "저장된
    // 행이 없음"으로 오판한다(파일럿에서 실제로 9건이 들어갔는데 500이 났다).
    const res = await db
      .from("enrichment_candidate")
      .insert(
      rows.map((r) => ({
        id: uid("cand"),
        booth_id: r.boothId,
        exhibition_id: r.exhibitionId,
        source: r.source,
        payload: r.payload,
        sources: r.sources,
        confidence: r.confidence,
        issues: r.issues,
        created_at: now(),
      })),
      )
      .select("id");
    const saved = wrote(res, "초안 적재") as unknown[];
    return saved.length;
  }

  async listEnrichmentCandidates(opts?: {
    exhibitionId?: string;
    boothId?: string;
    boothIds?: string[];
    status?: EnrichmentCandidate["status"];
    limit?: number;
  }): Promise<EnrichmentCandidate[]> {
    const db = await this.db(true);
    let q = db
      .from("enrichment_candidate")
      .select("*")
      // 신뢰도 높은 것부터 — 검수자가 쉬운 것부터 치우고 어려운 것에 시간을 쓴다.
      .order("confidence", { ascending: false })
      .limit(opts?.limit ?? 100);
    if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
    if (opts?.boothId) q = q.eq("booth_id", opts.boothId);
    if (opts?.boothIds?.length) q = q.in("booth_id", opts.boothIds);
    if (opts?.status) q = q.eq("status", opts.status);
    const { data, error } = await q;
    if (error) throw new Error(`초안 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapCandidate(r as Row));
  }

  async getEnrichmentCandidate(id: string): Promise<EnrichmentCandidate | null> {
    const db = await this.db(true);
    const { data } = await db
      .from("enrichment_candidate")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return data ? mapCandidate(data as Row) : null;
  }

  async regradeCandidate(
    id: string,
    confidence: number,
    issues: EnrichmentCandidate["issues"],
  ): Promise<void> {
    const db = createServiceClient();
    const res = await db
      .from("enrichment_candidate")
      .update({ confidence, issues })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    maybeWrote(res, "초안 재채점");
  }

  async supersedePendingCandidates(boothIds: string[]): Promise<number> {
    if (boothIds.length === 0) return 0;
    const db = createServiceClient();
    const rows = await inChunks<Row>(boothIds, "이전 초안 내리기", (slice) =>
      db
        .from("enrichment_candidate")
        .update({ status: "superseded" })
        .eq("status", "pending")
        .in("booth_id", slice)
        .select("id"),
    );
    return rows.length;
  }

  async setCandidateStatus(
    id: string,
    status: EnrichmentCandidate["status"],
    reviewedBy?: string | null,
    note?: string | null,
  ): Promise<void> {
    const db = createServiceClient();
    const res = await db
      .from("enrichment_candidate")
      .update({
        status,
        reviewed_at: now(),
        reviewed_by: reviewedBy ?? null,
        ...(note !== undefined ? { review_note: note } : {}),
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    maybeWrote(res, "초안 검수 결과 저장");
  }

  async enqueueJob(input: {
    type: string;
    payload?: Record<string, unknown>;
    runAfter?: string;
    maxAttempts?: number;
  }): Promise<Job> {
    const db = createServiceClient();
    const res = await db
      .from("job")
      .insert({
        id: uid("job"),
        type: input.type,
        payload: input.payload ?? {},
        run_after: input.runAfter ?? now(),
        max_attempts: input.maxAttempts ?? 3,
        created_at: now(),
      })
      .select("*")
      .single();
    return mapJob(wrote(res, "잡 등록") as Row);
  }

  /**
   * ⚠️ 반드시 RPC를 쓴다. select→update 두 번으로 집으면 워커 둘이 같은 잡을
   * 집는다 — `for update skip locked`는 SQL 함수 안에서만 가능하다(0052).
   */
  async claimJob(worker: string, types?: string[]): Promise<Job | null> {
    const db = createServiceClient();
    const { data, error } = await db.rpc("claim_job", {
      p_worker: worker,
      p_types: types?.length ? types : null,
    });
    if (error) throw new Error(`잡 집기 실패: ${error.message}`);
    const rows = (data ?? []) as Row[];
    return rows.length ? mapJob(rows[0]) : null;
  }

  async updateJobProgress(
    id: string,
    progress: Record<string, unknown>,
  ): Promise<void> {
    const db = createServiceClient();
    // 진행 표시는 자주 갱신된다. 실패해도 잡 자체를 멈출 이유는 없다.
    const res = await db.from("job").update({ progress }).eq("id", id);
    loggedWrite(res, "잡 진행 갱신");
  }

  async finishJob(
    id: string,
    outcome:
      | { ok: true; result?: Record<string, unknown> }
      | { ok: false; error: string; retryAfterMs?: number },
  ): Promise<void> {
    const db = createServiceClient();
    if (outcome.ok) {
      const res = await db
        .from("job")
        .update({
          status: "done",
          result: outcome.result ?? null,
          finished_at: now(),
        })
        .eq("id", id)
        .select("id")
        .maybeSingle();
      maybeWrote(res, "잡 완료");
      return;
    }
    // 재시도 여지가 남았는지는 현재 attempts로 판단한다 — claim이 이미 +1 했다.
    const { data: cur } = await db
      .from("job")
      .select("attempts, max_attempts")
      .eq("id", id)
      .maybeSingle();
    const attempts = cur ? num((cur as Row).attempts) : 99;
    const maxAttempts = cur ? num((cur as Row).max_attempts) : 0;
    const retry = attempts < maxAttempts;
    const res = await db
      .from("job")
      .update({
        status: retry ? "queued" : "failed",
        last_error: outcome.error,
        claimed_by: null,
        run_after: retry
          ? new Date(Date.now() + (outcome.retryAfterMs ?? 0)).toISOString()
          : undefined,
        finished_at: retry ? null : now(),
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    maybeWrote(res, "잡 실패 기록");
  }

  async requeueStaleJobs(olderThan = "30 minutes"): Promise<number> {
    const db = createServiceClient();
    const { data, error } = await db.rpc("requeue_stale_jobs", {
      p_older_than: olderThan,
    });
    if (error) throw new Error(`잡 회수 실패: ${error.message}`);
    return Number(data ?? 0);
  }

  async listJobs(opts?: {
    status?: Job["status"];
    type?: string;
    limit?: number;
  }): Promise<Job[]> {
    const db = await this.db(true);
    let q = db
      .from("job")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(opts?.limit ?? 50);
    if (opts?.status) q = q.eq("status", opts.status);
    if (opts?.type) q = q.eq("type", opts.type);
    const { data, error } = await q;
    if (error) throw new Error(`잡 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapJob(r as Row));
  }

  // 아티클(0070) — 서비스 롤 전용(정책 없음 = anon 차단). 공개 API도 이 길로 approved만 읽는다.
  async listArticles(opts?: { status?: ArticleStatus[]; limit?: number }): Promise<Article[]> {
    const db = createServiceClient();
    let q = db
      .from("article")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(opts?.limit ?? 200);
    if (opts?.status) q = q.in("status", opts.status);
    const { data, error } = await q;
    // 실패를 빈 목록으로 돌리지 않는다 — "초안 없음"과 "표 없음"이 같아 보이면 안 된다(CLAUDE.md).
    if (error) throw new Error(`아티클 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapArticle(r as Row));
  }

  async getArticle(id: string): Promise<Article | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("article").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`아티클 조회 실패: ${error.message}`);
    return data ? mapArticle(data as Row) : null;
  }

  async createArticle(input: ArticleInput): Promise<Article | null> {
    const db = createServiceClient();
    const at = now();
    const res = await db
      .from("article")
      .insert({
        id: uid("art"),
        kind: input.kind,
        status: "draft",
        title: input.title,
        excerpt: input.excerpt,
        hero: input.hero,
        body: input.body,
        sources: input.sources,
        gate: input.gate,
        subject_key: input.subjectKey,
        exhibitor_ids: input.exhibitorIds,
        exhibition_ids: input.exhibitionIds,
        generated_for: input.generatedFor,
        created_at: at,
        updated_at: at,
      })
      .select("*")
      .single();
    // 23505 = 같은 주제의 draft나 approved가 이미 있다(article_open_subject_uq).
    if (res.error?.code === "23505") return null;
    return mapArticle(wrote(res, "아티클 저장") as Row);
  }

  async decideArticle(
    id: string,
    decision: { status: "approved" | "rejected"; actor: string | null; reason?: string | null },
  ): Promise<
    | { ok: true; article: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "not-draft"; article: Article }
  > {
    const db = createServiceClient();
    const at = now();
    // status = 'draft' 조건이 compare-and-set이다. 두 번 눌러도 한 번만 바뀐다.
    const res = await db
      .from("article")
      .update({
        status: decision.status,
        decided_by: decision.actor,
        decided_at: at,
        reject_reason: decision.status === "rejected" ? (decision.reason ?? null) : null,
        updated_at: at,
      })
      .eq("id", id)
      .eq("status", "draft")
      .select("*");
    const rows = maybeWrote(res, "아티클 결정") as Row[] | null;
    if (rows && rows.length > 0) return { ok: true, article: mapArticle(rows[0]) };
    const cur = await this.getArticle(id);
    if (!cur) return { ok: false, reason: "not-found" };
    return { ok: false, reason: "not-draft", article: cur };
  }

  async reopenArticle(id: string): Promise<
    | { ok: true; article: Article; before: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "already-draft" | "subject-taken"; article: Article }
  > {
    const cur = await this.getArticle(id);
    if (!cur) return { ok: false, reason: "not-found" };
    if (cur.status === "draft") return { ok: false, reason: "already-draft", article: cur };
    const db = createServiceClient();
    // status = 읽은 상태일 때만 바꾼다(compare-and-set). 그 사이 다른 사람이 되돌렸으면 0행.
    const res = await db
      .from("article")
      .update({ status: "draft", decided_by: null, decided_at: null, reject_reason: null, updated_at: now() })
      .eq("id", id)
      .eq("status", cur.status)
      .select("*");
    // 23505 = 같은 주제의 draft나 approved가 이미 있다(article_open_subject_uq).
    if (res.error?.code === "23505") return { ok: false, reason: "subject-taken", article: cur };
    const rows = maybeWrote(res, "아티클 되돌리기") as Row[] | null;
    if (rows && rows.length > 0) return { ok: true, article: mapArticle(rows[0]), before: cur };
    const again = await this.getArticle(id);
    if (!again) return { ok: false, reason: "not-found" };
    return { ok: false, reason: "already-draft", article: again };
  }

  // 운영 할 일(0079) — 서비스 롤 전용(정책 없음 = anon 차단).
  async listOpsTasks(opts?: {
    status?: OpsTaskStatus[];
    dueOnOrBefore?: string;
    dueOnOrAfter?: string;
    exhibitionId?: string;
    slackTs?: string;
    limit?: number;
  }): Promise<OpsTask[]> {
    const db = createServiceClient();
    let q = db
      .from("ops_task")
      .select("*")
      .order("due_on", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(opts?.limit ?? 500);
    if (opts?.status) q = q.in("status", opts.status);
    if (opts?.dueOnOrBefore) q = q.lte("due_on", opts.dueOnOrBefore);
    if (opts?.dueOnOrAfter) q = q.gte("due_on", opts.dueOnOrAfter);
    if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
    if (opts?.slackTs) q = q.eq("slack_ts", opts.slackTs);
    const { data, error } = await q;
    // "할 일 없음"과 "표 없음(0079 전)"이 같아 보이면 안 된다.
    if (error) throw new Error(`할 일 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapOpsTask(r as Row));
  }

  async getOpsTask(id: string): Promise<OpsTask | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("ops_task").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`할 일 조회 실패: ${error.message}`);
    return data ? mapOpsTask(data as Row) : null;
  }

  async createOpsTasks(inputs: OpsTaskInput[]): Promise<OpsTask[]> {
    if (inputs.length === 0) return [];
    const db = createServiceClient();
    const at = now();
    const rows = inputs.map((i) => ({
      id: uid("task"),
      title: i.title,
      due_on: i.dueOn,
      exhibition_id: i.exhibitionId ?? null,
      assignee: i.assignee ?? null,
      status: i.status ?? "open",
      // 0081의 칸. open 줄엔 보내지 않는다 — 0081 전 DB에서도 지금처럼 만들어지게(제안은 0081이 있어야 한다).
      ...(i.status === "proposed" ? { picked: i.picked ?? true } : {}),
      source: i.source,
      recipe_key: i.recipeKey ?? null,
      slack_ts: i.slackTs ?? null,
      slack_no: i.slackNo ?? null,
      created_at: at,
      updated_at: at,
    }));
    // (박람회, 추천 열쇠)가 이미 있으면 건너뛴다(ops_task_recipe_uq). 건너뛴 행은 data에 안 온다.
    const res = await db
      .from("ops_task")
      .upsert(rows, { onConflict: "exhibition_id,recipe_key", ignoreDuplicates: true })
      .select("*");
    const data = maybeWrote(res, "할 일 저장") as Row[] | null;
    return (data ?? []).map(mapOpsTask);
  }

  async updateOpsTask(id: string, patch: OpsTaskPatch, actor?: string | null): Promise<OpsTask | null> {
    const db = createServiceClient();
    const at = now();
    const row: Row = { updated_at: at };
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.dueOn !== undefined) row.due_on = patch.dueOn;
    if (patch.exhibitionId !== undefined) row.exhibition_id = patch.exhibitionId;
    if (patch.assignee !== undefined) row.assignee = patch.assignee;
    if (patch.slackTs !== undefined) row.slack_ts = patch.slackTs;
    if (patch.slackNo !== undefined) row.slack_no = patch.slackNo;
    if (patch.picked !== undefined) row.picked = patch.picked;
    if (patch.status !== undefined) {
      row.status = patch.status;
      row.done_at = patch.status === "done" ? at : null;
      row.done_by = patch.status === "done" ? (actor ?? null) : null;
    }
    const res = await db.from("ops_task").update(row).eq("id", id).select("*");
    const rows = maybeWrote(res, "할 일 고치기") as Row[] | null;
    return rows && rows.length > 0 ? mapOpsTask(rows[0]) : null;
  }

  // 취향 태그(0083) — 서비스 롤 전용(정책 없음 = anon 차단).
  async upsertTaxonomyTags(tags: TaxonomyTag[]): Promise<number> {
    if (tags.length === 0) return 0;
    const db = createServiceClient();
    const at = now();
    // 깊이 순으로 나눠 넣는다 — 부모(parent_id FK)가 먼저 있어야 한다.
    const rows = [...tags].sort((a, b) => a.depth - b.depth).map((t) => taxonomyRow(t, at));
    return insertChunked(rows, "태그 데이터베이스 넣기", (slice) =>
      db.from("taxonomy_tag").upsert(slice, { onConflict: "id" }).select("id"),
    );
  }

  async getTaxonomyTags(ids: string[]): Promise<TaxonomyTag[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>([...new Set(ids)], "태그", (slice) =>
      db.from("taxonomy_tag").select("*").in("id", slice),
    );
    return rows.map(mapTaxonomyTag);
  }

  async searchTaxonomyTags(opts: TaxonomySearchOpts): Promise<TaxonomyTag[]> {
    if (!normalizeTagQuery(opts.q)) return [];
    const db = createServiceClient();
    let q = db.from("taxonomy_tag").select("*").ilike("search_text", looseLikePattern(opts.q)).order("depth").limit(300);
    if (opts.axis) q = q.eq("axis", opts.axis);
    if (opts.facet) q = q.eq("facet", opts.facet);
    if (!opts.includeDeprecated) q = q.is("deprecated_by", null);
    q = q.eq("selectable", true);
    const { data, error } = await q;
    if (error) throw new Error(`태그 찾기 실패: ${error.message}`);
    return searchTaxonomy((data ?? []).map((r) => mapTaxonomyTag(r as Row)), opts);
  }

  async saveAutoTags(batch: AutoTagBatch): Promise<{ brandTags: number; assetTags: number; candidates: number }> {
    for (const t of batch.brandTags) if (t.evidence.length === 0) throw new Error("자동 태그 저장 실패: 근거 없는 태그예요");
    for (const c of batch.candidates) if (c.assetId && !c.exhibitorId) throw new Error("자동 태그 저장 실패: 사진 후보엔 브랜드가 있어야 해요");
    const db = createServiceClient();
    const at = now();
    const base = { source: "auto", verdict: "pending", taxonomy_version: batch.taxonomyVersion, created_at: at, updated_at: at };
    // 이미 있는 (브랜드, 태그)와 (사진, 태그)는 건너뛴다 — 사람이 "아님"으로 고른 줄을 덮지 않는다.
    const brandTags = await insertChunked(
      batch.brandTags.map((t) => ({ ...base, id: uid("btag"), exhibitor_id: t.exhibitorId, tag_id: t.tagId, confidence: t.confidence, evidence: t.evidence })),
      "브랜드 태그 저장",
      (slice) => db.from("brand_tag").upsert(slice, { onConflict: "exhibitor_id,tag_id", ignoreDuplicates: true }).select("id"),
    );
    const assetTags = await insertChunked(
      batch.assetTags.map((t) => ({ ...base, id: uid("atag"), exhibitor_id: t.exhibitorId, asset_id: t.assetId, tag_id: t.tagId, confidence: t.confidence, evidence: t.evidence })),
      "사진 태그 저장",
      (slice) => db.from("asset_tag").upsert(slice, { onConflict: "asset_id,tag_id", ignoreDuplicates: true }).select("id"),
    );
    const candidates = await insertChunked(
      batch.candidates.map((c) => ({
        id: uid("tcand"),
        label: c.label,
        axis: c.axis ?? null,
        facet: c.facet ?? null,
        parent_id: c.parentId ?? null,
        exhibitor_id: c.exhibitorId ?? null,
        asset_id: c.assetId ?? null,
        confidence: c.confidence ?? null,
        evidence: c.evidence,
        status: "pending",
        created_at: at,
        updated_at: at,
      })),
      "태그 후보 저장",
      (slice) => db.from("tag_candidate").insert(slice).select("id"),
    );
    return { brandTags, assetTags, candidates };
  }

  async clearPendingAutoTags(exhibitorId: string): Promise<{ brandTags: number; assetTags: number; candidates: number }> {
    const db = createServiceClient();
    const del = async (label: string, q: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>) => {
      const { data, error } = await q;
      if (error) throw new Error(`${label} 지우기 실패: ${error.message}`);
      return data?.length ?? 0;
    };
    const brandTags = await del(
      "안 본 브랜드 태그",
      db.from("brand_tag").delete().eq("exhibitor_id", exhibitorId).eq("source", "auto").eq("verdict", "pending").select("id"),
    );
    const assetTags = await del(
      "안 본 사진 태그",
      db.from("asset_tag").delete().eq("exhibitor_id", exhibitorId).eq("source", "auto").eq("verdict", "pending").select("id"),
    );
    const candidates = await del(
      "안 본 태그 후보",
      db.from("tag_candidate").delete().eq("exhibitor_id", exhibitorId).eq("status", "pending").select("id"),
    );
    return { brandTags, assetTags, candidates };
  }

  /** 박람회 참가 브랜드(표기 이름). 실패는 던진다. */
  private async tagParticipants(exhibitionId: string): Promise<{ exhibitorId: string; displayName: string }[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (a, b) =>
        db.from("exhibition_participant").select("id,exhibitor_id,display_name").eq("exhibition_id", exhibitionId).order("id").range(a, b),
      "참가 사실",
    );
    return rows.map((r) => ({ exhibitorId: str(r.exhibitor_id), displayName: str(r.display_name) }));
  }

  async listTagReviewQueue(exhibitionId: string): Promise<TagReviewQueue> {
    const db = createServiceClient();
    const participants = await this.tagParticipants(exhibitionId);
    const ids = [...new Set(participants.map((p) => p.exhibitorId))];
    const [brandTags, assetTags, candidates] = await Promise.all([
      inChunks<Row>(ids, "브랜드 태그", (slice) =>
        db.from("brand_tag").select("exhibitor_id,verdict,confidence,reviewed_at").in("exhibitor_id", slice).limit(10000),
      ),
      inChunks<Row>(ids, "사진 태그", (slice) =>
        db.from("asset_tag").select("exhibitor_id,verdict,confidence,reviewed_at").in("exhibitor_id", slice).limit(10000),
      ),
      inChunks<Row>(ids, "태그 후보", (slice) =>
        db.from("tag_candidate").select("exhibitor_id,status").eq("status", "pending").in("exhibitor_id", slice).limit(10000),
      ),
    ]);
    const tagRow = (r: Row) => ({
      exhibitorId: str(r.exhibitor_id),
      verdict: str(r.verdict) as BrandTag["verdict"],
      confidence: numOrNull(r.confidence),
      reviewedAt: (r.reviewed_at as string | null) ?? null,
    });
    return buildReviewQueue({
      exhibitionId,
      participants,
      brandTags: brandTags.map(tagRow),
      assetTags: assetTags.map(tagRow),
      candidates: candidates.map((r) => ({ exhibitorId: str(r.exhibitor_id), status: "pending" as const })),
    });
  }

  async listBrandTags(opts?: { exhibitorIds?: string[] }): Promise<BrandTag[]> {
    const db = createServiceClient();
    if (opts?.exhibitorIds) {
      const ids = [...new Set(opts.exhibitorIds)];
      // 조각마다 브랜드 200곳이라 한 번에 1천 줄을 넘을 수 있다. 조각 안에서도 끝까지 읽는다.
      const rows = await inChunks<Row>(ids, "브랜드 태그", async (slice) => {
        try {
          const data = await readAll<Row>((a, b) => db.from("brand_tag").select("*").in("exhibitor_id", slice).order("id").range(a, b), "브랜드 태그");
          return { data, error: null };
        } catch (e) {
          return { data: null, error: e };
        }
      });
      return rows.map(mapBrandTag);
    }
    const rows = await readAll<Row>((a, b) => db.from("brand_tag").select("*").order("id").range(a, b), "브랜드 태그");
    return rows.map(mapBrandTag);
  }

  async countBrandsWithPendingTags(): Promise<number> {
    const db = createServiceClient();
    const read = (table: "brand_tag" | "asset_tag") =>
      readAll<Row>((a, b) => db.from(table).select("exhibitor_id").eq("verdict", "pending").order("id").range(a, b), "안 본 태그");
    const [b, a] = await Promise.all([read("brand_tag"), read("asset_tag")]);
    return new Set([...b, ...a].map((r) => str(r.exhibitor_id))).size;
  }

  async getBrandTagDetail(exhibitorId: string, exhibitionId?: string): Promise<BrandTagDetail | null> {
    const db = createServiceClient();
    const ex = await db.from("exhibitor").select("id,canonical_name").eq("id", exhibitorId).maybeSingle();
    if (ex.error) throw new Error(`브랜드 조회 실패: ${ex.error.message}`);
    if (!ex.data) return null;
    const [bt, at, cand, part] = await Promise.all([
      db.from("brand_tag").select("*").eq("exhibitor_id", exhibitorId).order("created_at"),
      db.from("asset_tag").select("*").eq("exhibitor_id", exhibitorId).order("created_at"),
      db.from("tag_candidate").select("*").eq("exhibitor_id", exhibitorId).order("created_at"),
      exhibitionId
        ? db
            .from("exhibition_participant")
            .select("id,exhibition_id,display_name")
            .eq("exhibitor_id", exhibitorId)
            .eq("exhibition_id", exhibitionId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    for (const [what, r] of [["브랜드 태그", bt], ["사진 태그", at], ["태그 후보", cand], ["참가 사실", part]] as const) {
      if (r.error) throw new Error(`${what} 조회 실패: ${r.error.message}`);
    }
    const brandTags = (bt.data ?? []).map((r) => mapBrandTag(r as Row));
    const assetTags = (at.data ?? []).map((r) => mapAssetTag(r as Row));
    let participation: BrandTagDetail["participation"] = null;
    const p = part.data as Row | null;
    if (p) {
      const bp = await db.from("booth_participant").select("booth_id").eq("participant_id", str(p.id));
      if (bp.error) throw new Error(`부스 연결 조회 실패: ${bp.error.message}`);
      const boothIds = (bp.data ?? []).map((r) => str((r as Row).booth_id));
      const booths = await inChunks<Row>(boothIds, "부스", (slice) => db.from("booth").select("id,code").in("id", slice));
      participation = {
        participantId: str(p.id),
        exhibitionId: str(p.exhibition_id),
        displayName: str(p.display_name),
        boothCodes: booths.map((b) => str(b.code)).filter(Boolean).sort(),
      };
    }
    const used = [...brandTags, ...assetTags].flatMap((t) => [t.tagId, t.replacementTagId]).filter((x): x is string => !!x);
    const tags = await this.getTaxonomyTags(used);
    const byId = new Map(tags.map((t) => [t.id, t]));
    const paths = await collectTagPaths(tags, (ids) => this.getTaxonomyTags(ids));
    const withTag = <T extends BrandTag>(t: T) => ({
      ...t,
      tag: byId.get(t.tagId) ?? null,
      replacementTag: t.replacementTagId ? (byId.get(t.replacementTagId) ?? null) : null,
    });
    return {
      exhibitor: { id: str((ex.data as Row).id), name: str((ex.data as Row).canonical_name) },
      participation,
      brandTags: brandTags.map(withTag),
      assetTags: assetTags.map(withTag),
      candidates: (cand.data ?? []).map((r) => mapTagCandidate(r as Row)),
      paths,
    };
  }

  private async applyTagVerdict<T extends BrandTag>(
    table: "brand_tag" | "asset_tag",
    map: (r: Row) => T,
    id: string,
    input: TagVerdictInput,
    actor: string | null,
  ): Promise<TagVerdictResult<T>> {
    const db = createServiceClient();
    const cur = await db.from(table).select("*").eq("id", id).maybeSingle();
    if (cur.error) throw new Error(`태그 조회 실패: ${cur.error.message}`);
    if (!cur.data) return { ok: false, reason: "not-found" };
    const row = map(cur.data as Row);
    if (input.verdict === "replace") {
      const [target] = await this.getTaxonomyTags([input.tagId]);
      const check = checkReplacement(row, target ?? null);
      if (!check.ok) return { ok: false, reason: "bad-tag", code: check.code, message: check.message };
    }
    const at = now();
    const plan = planVerdict(row, input, actor, at);
    const res = await db.from(table).update(verdictRow(plan.patch, at)).eq("id", id).select("*");
    const rows = maybeWrote(res, "태그 판단 저장") as Row[] | null;
    if (!rows || rows.length === 0) return { ok: false, reason: "not-found" };
    // 기록은 도메인 쓰기다 — "아님"을 남기는 것이 이 표의 목적이라 실패하면 던진다.
    wrote(await db.from("tag_review_log").insert(reviewLogRow(table, plan.log)).select("id"), "태그 검토 기록");
    return { ok: true, tag: map(rows[0]) };
  }

  async setBrandTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<BrandTag>> {
    return this.applyTagVerdict("brand_tag", mapBrandTag, id, input, actor);
  }

  async setAssetTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<AssetTag>> {
    return this.applyTagVerdict("asset_tag", mapAssetTag, id, input, actor);
  }

  async addBrandTag(exhibitorId: string, tagId: string, actor: string | null): Promise<TagVerdictResult<BrandTag>> {
    const db = createServiceClient();
    const ex = await db.from("exhibitor").select("id").eq("id", exhibitorId).maybeSingle();
    if (ex.error) throw new Error(`브랜드 조회 실패: ${ex.error.message}`);
    if (!ex.data) return { ok: false, reason: "not-found" };
    const [target] = await this.getTaxonomyTags([tagId]);
    const cur = await db.from("brand_tag").select("*").eq("exhibitor_id", exhibitorId);
    if (cur.error) throw new Error(`브랜드 태그 조회 실패: ${cur.error.message}`);
    const plan = planAddBrandTag((cur.data ?? []).map((r) => mapBrandTag(r as Row)), target ?? null);
    if (plan.kind === "error") return { ok: false, reason: "bad-tag", code: plan.code, message: plan.message };
    if (plan.kind === "keep") return { ok: true, tag: plan.row };
    if (plan.kind === "mark-correct") return this.setBrandTagVerdict(plan.row.id, { verdict: "correct" }, actor);
    const at = now();
    const res = await db
      .from("brand_tag")
      .insert({
        id: uid("btag"),
        exhibitor_id: exhibitorId,
        tag_id: target!.id,
        confidence: null,
        evidence: [],
        source: "human",
        verdict: "correct",
        replacement_tag_id: null,
        reviewed_at: at,
        reviewed_by: actor,
        taxonomy_version: target!.version,
        created_at: at,
        updated_at: at,
      })
      .select("*");
    const row = mapBrandTag((wrote(res, "브랜드 태그 더하기") as Row[])[0]);
    // 기록도 도메인 쓰기다. 사람이 더한 태그는 자동 태깅이 놓친 것이라 학습(lib/tags/learning/quality.ts)이 읽는다.
    wrote(
      await db
        .from("tag_review_log")
        .insert(
          reviewLogRow("brand_tag", {
            targetId: row.id,
            exhibitorId,
            tagId: row.tagId,
            verdict: "correct",
            replacementTagId: null,
            priorVerdict: null,
            priorSource: null,
            priorConfidence: null,
            actor,
            createdAt: at,
          }),
        )
        .select("id"),
      "태그 검토 기록",
    );
    return { ok: true, tag: row };
  }

  async listTagCandidates(opts?: { status?: TagCandidateStatus[]; exhibitionId?: string; limit?: number }): Promise<TagCandidate[]> {
    const db = createServiceClient();
    const limit = opts?.limit ?? 500;
    const build = () => {
      let q = db.from("tag_candidate").select("*").order("created_at", { ascending: true }).limit(limit);
      if (opts?.status) q = q.in("status", opts.status);
      return q;
    };
    if (opts?.exhibitionId) {
      const ids = [...new Set((await this.tagParticipants(opts.exhibitionId)).map((p) => p.exhibitorId))];
      const rows = await inChunks<Row>(ids, "태그 후보", (slice) => build().in("exhibitor_id", slice));
      return rows
        .map(mapTagCandidate)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit);
    }
    const { data, error } = await build();
    if (error) throw new Error(`태그 후보 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapTagCandidate(r as Row));
  }

  async resolveTagCandidate(id: string, resolution: TagCandidateResolution, actor: string | null): Promise<TagCandidateResult> {
    const db = createServiceClient();
    const cur = await db.from("tag_candidate").select("*").eq("id", id).maybeSingle();
    if (cur.error) throw new Error(`태그 후보 조회 실패: ${cur.error.message}`);
    if (!cur.data) return { ok: false, reason: "not-found" };
    const c = mapTagCandidate(cur.data as Row);
    if (c.status !== "pending") return { ok: false, reason: "already-resolved", candidate: c };
    let target: TaxonomyTag | null = null;
    if (resolution.action === "merge") {
      [target] = await this.getTaxonomyTags([resolution.tagId]);
      if (!target) return { ok: false, reason: "bad-tag", code: "NOT_FOUND", message: "태그 데이터베이스에 없는 태그예요" };
      if (target.deprecatedBy) return { ok: false, reason: "bad-tag", code: "CONFLICT", message: "더 쓰지 않는 태그예요. 대체 태그를 골라 주세요" };
      if (!target.selectable) return { ok: false, reason: "bad-tag", code: "CONFLICT", message: "묶음용 태그라 붙일 수 없어요. 아래 단계 태그를 골라 주세요" };
    }
    const at = now();
    const status = resolution.action === "accept" ? "accepted" : resolution.action === "reject" ? "rejected" : "merged";
    // pending일 때만 바꾼다(compare-and-set). 두 사람이 같이 눌러도 한 번만 처리된다.
    const res = await db
      .from("tag_candidate")
      .update({ status, merged_into: target?.id ?? null, resolved_at: at, resolved_by: actor, updated_at: at })
      .eq("id", id)
      .eq("status", "pending")
      .select("*");
    const rows = maybeWrote(res, "태그 후보 처리") as Row[] | null;
    if (!rows || rows.length === 0) {
      const again = await db.from("tag_candidate").select("*").eq("id", id).maybeSingle();
      if (again.error) throw new Error(`태그 후보 조회 실패: ${again.error.message}`);
      return again.data ? { ok: false, reason: "already-resolved", candidate: mapTagCandidate(again.data as Row) } : { ok: false, reason: "not-found" };
    }
    if (target && c.exhibitorId) {
      // 후보가 나온 브랜드나 사진에 합친 태그를 사람 태그(맞음)로 붙인다. 이미 있으면 그 줄을 맞음으로 바꾼다
      // (upsert로 덮으면 id와 처음 낸 쪽까지 바뀐다).
      const table = c.assetId ? "asset_tag" : "brand_tag";
      let existing = db.from(table).select("id").eq("tag_id", target.id);
      existing = c.assetId ? existing.eq("asset_id", c.assetId) : existing.eq("exhibitor_id", c.exhibitorId);
      const found = await existing.maybeSingle();
      if (found.error) throw new Error(`합칠 태그 조회 실패: ${found.error.message}`);
      const human = { verdict: "correct", replacement_tag_id: null, reviewed_at: at, reviewed_by: actor, updated_at: at };
      if (found.data) {
        wrote(await db.from(table).update(human).eq("id", str((found.data as Row).id)).select("id"), "합친 태그 저장");
      } else {
        wrote(
          await db
            .from(table)
            .insert({
              id: uid(c.assetId ? "atag" : "btag"),
              exhibitor_id: c.exhibitorId,
              ...(c.assetId ? { asset_id: c.assetId } : {}),
              tag_id: target.id,
              evidence: c.evidence,
              source: "human",
              taxonomy_version: target.version,
              created_at: at,
              ...human,
            })
            .select("id"),
          "합친 태그 저장",
        );
      }
    }
    wrote(
      await db
        .from("tag_review_log")
        .insert(
          reviewLogRow("tag_candidate", {
            targetId: c.id,
            exhibitorId: c.exhibitorId,
            tagId: null,
            verdict: status,
            replacementTagId: target?.id ?? null,
            priorVerdict: "pending",
            priorSource: "auto",
            priorConfidence: c.confidence,
            actor,
            createdAt: at,
          }),
        )
        .select("id"),
      "태그 검토 기록",
    );
    return { ok: true, candidate: mapTagCandidate(rows[0]) };
  }

  async deleteOpsTask(id: string): Promise<boolean> {
    const db = createServiceClient();
    const res = await db.from("ops_task").delete().eq("id", id).select("id");
    const rows = maybeWrote(res, "할 일 지우기") as Row[] | null;
    return !!rows && rows.length > 0;
  }

  // 할 일 틀과 박람회별 제안(0081) — 서비스 롤 전용.
  async listOpsTemplates(): Promise<OpsTemplate[]> {
    const db = createServiceClient();
    const { data, error } = await db
      .from("ops_template")
      .select("*")
      .order("position", { ascending: true })
      .order("name", { ascending: true });
    // "틀 0개"와 "표 없음(0081 전)"이 같아 보이면 안 된다.
    if (error) throw new Error(`틀 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapOpsTemplate(r as Row));
  }

  async getOpsTemplate(id: string): Promise<OpsTemplate | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("ops_template").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`틀 조회 실패: ${error.message}`);
    return data ? mapOpsTemplate(data as Row) : null;
  }

  /** 기본 틀은 하나뿐(ops_template_default_uq). 새 기본을 켜기 전에 다른 틀의 기본을 끈다. */
  private async clearDefaultTemplate(exceptId: string | null): Promise<void> {
    const db = createServiceClient();
    let q = db.from("ops_template").update({ is_default: false, updated_at: now() }).eq("is_default", true);
    if (exceptId) q = q.neq("id", exceptId);
    maybeWrote(await q.select("id"), "기본 틀 끄기");
  }

  async createOpsTemplate(input: OpsTemplateInput): Promise<OpsTemplate> {
    const db = createServiceClient();
    if (input.isDefault) await this.clearDefaultTemplate(null);
    let position = input.position;
    if (position === undefined) {
      const { data, error } = await db.from("ops_template").select("position").order("position", { ascending: false }).limit(1);
      if (error) throw new Error(`틀 조회 실패: ${error.message}`);
      position = data && data.length ? Number((data[0] as Row).position) + 1 : 0;
    }
    const at = now();
    const res = await db
      .from("ops_template")
      .insert({ id: uid("tpl"), name: input.name, steps: input.steps, is_default: input.isDefault ?? false, position, created_at: at, updated_at: at })
      .select("*");
    const rows = wrote(res, "틀 만들기") as Row[];
    return mapOpsTemplate(rows[0]);
  }

  async updateOpsTemplate(id: string, input: Partial<OpsTemplateInput>): Promise<OpsTemplate | null> {
    const db = createServiceClient();
    if (input.isDefault) await this.clearDefaultTemplate(id);
    const row: Row = { updated_at: now() };
    if (input.name !== undefined) row.name = input.name;
    if (input.steps !== undefined) row.steps = input.steps;
    if (input.isDefault !== undefined) row.is_default = input.isDefault;
    if (input.position !== undefined) row.position = input.position;
    const res = await db.from("ops_template").update(row).eq("id", id).select("*");
    const rows = maybeWrote(res, "틀 고치기") as Row[] | null;
    return rows && rows.length > 0 ? mapOpsTemplate(rows[0]) : null;
  }

  async deleteOpsTemplate(id: string): Promise<boolean> {
    const db = createServiceClient();
    const res = await db.from("ops_template").delete().eq("id", id).select("id");
    const rows = maybeWrote(res, "틀 지우기") as Row[] | null;
    return !!rows && rows.length > 0;
  }

  async getOpsFairPlan(exhibitionId: string): Promise<OpsFairPlan | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("ops_fair_plan").select("*").eq("exhibition_id", exhibitionId).maybeSingle();
    if (error) throw new Error(`할 일 제안 조회 실패: ${error.message}`);
    return data ? mapOpsFairPlan(data as Row) : null;
  }

  async listOpsFairPlans(): Promise<OpsFairPlan[]> {
    const db = createServiceClient();
    const { data, error } = await db.from("ops_fair_plan").select("*").limit(1000);
    if (error) throw new Error(`할 일 제안 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => mapOpsFairPlan(r as Row));
  }

  async saveOpsFairPlan(exhibitionId: string, patch: OpsFairPlanPatch): Promise<OpsFairPlan> {
    const db = createServiceClient();
    const at = now();
    const cur = await this.getOpsFairPlan(exhibitionId);
    const row: Row = { updated_at: at };
    if (patch.templateId !== undefined) row.template_id = patch.templateId;
    if (patch.skipped !== undefined) row.skipped = patch.skipped;
    if (patch.slackTs !== undefined) row.slack_ts = patch.slackTs;
    if (patch.status !== undefined && patch.status !== cur?.status) {
      row.status = patch.status;
      row.confirmed_at = patch.status === "confirmed" ? at : null;
      row.confirmed_by = patch.status === "confirmed" ? (patch.confirmedBy ?? null) : null;
    }
    if (!cur) {
      const res = await db
        .from("ops_fair_plan")
        .insert({ exhibition_id: exhibitionId, status: "proposed", skipped: [], created_at: at, ...row })
        .select("*");
      return mapOpsFairPlan((wrote(res, "할 일 제안 만들기") as Row[])[0]);
    }
    const res = await db.from("ops_fair_plan").update(row).eq("exhibition_id", exhibitionId).select("*");
    const rows = wrote(res, "할 일 제안 고치기") as Row[];
    if (!rows.length) throw new Error("할 일 제안 고치기 실패: 행이 없어요");
    return mapOpsFairPlan(rows[0]);
  }

  // 인스타 카드뉴스 편(0084) — 서비스 롤 전용(정책 없음 = anon 차단).
  private async cardNewsBrandsFor(episodeIds: string[]): Promise<Map<string, CardNewsEpisodeBrand[]>> {
    const out = new Map<string, CardNewsEpisodeBrand[]>();
    if (episodeIds.length === 0) return out;
    const db = createServiceClient();
    const { data, error } = await db.from("card_news_episode_brand").select(CARD_NEWS_BRAND_COLS).in("episode_id", episodeIds);
    // "브랜드 0곳"과 "표 없음(0084 전)"이 같아 보이면 안 된다.
    if (error) throw new Error(`카드뉴스 브랜드 조회 실패: ${error.message}`);
    for (const r of (data ?? []) as Row[]) {
      const b = mapCardNewsBrand(r);
      out.set(b.episodeId, [...(out.get(b.episodeId) ?? []), b]);
    }
    for (const list of out.values()) list.sort(compareCardNewsBrands);
    return out;
  }

  async recordBotHeartbeat(row: NewBotHeartbeat): Promise<void> {
    const base = {
      bot: row.bot,
      kind: row.kind,
      ok: row.ok,
      summary: row.summary,
      error: row.error?.slice(0, 400) ?? null,
      host: row.host,
      started_at: row.startedAt,
      ...(row.finishedAt ? { finished_at: row.finishedAt } : {}),
    };
    const insert = (payload: Row) => createServiceClient().from("bot_heartbeat").insert(payload);
    let res = await insert(row.commitSha ? { ...base, commit_sha: row.commitSha } : base);
    // 0093(commit_sha 칸) 적용 전이면 칸 없이 한 번 더 쓴다. 실행 기록이 칸 하나 때문에 끊기지 않게.
    if (row.commitSha && res.error && isMissingColumn(res.error)) res = await insert(base);
    loggedWrite(res, "봇 실행 기록");
  }

  async listBotHeartbeats(opts: { since: string; limit?: number; bot?: string; kind?: BotHeartbeat["kind"] }): Promise<BotHeartbeat[]> {
    // PostgREST는 한 번에 1천 줄까지만 준다. limit을 크게 줘도 말없이 잘리니 range로 끝까지 넘겨 읽는다(readAll).
    // 순서는 finished_at, id로 고정해 쪽 사이에 줄이 빠지거나 겹치지 않게 한다. limit은 읽을 최대 줄 수다.
    const max = opts.limit ?? 2000;
    const rows = await readAll<Row>((from, to) => {
      if (from >= max) return Promise.resolve({ data: [], error: null });
      let q = createServiceClient().from("bot_heartbeat").select("*").gte("finished_at", opts.since);
      if (opts.bot) q = q.eq("bot", opts.bot);
      if (opts.kind) q = q.eq("kind", opts.kind);
      return q.order("finished_at", { ascending: false }).order("id", { ascending: true }).range(from, Math.min(to, max - 1));
    }, "봇 실행 기록");
    return rows.slice(0, max).map((r) => ({
      id: r.id as string,
      bot: r.bot as string,
      kind: r.kind as BotHeartbeat["kind"],
      ok: r.ok as boolean,
      summary: (r.summary as string | null) ?? null,
      error: (r.error as string | null) ?? null,
      host: (r.host as string | null) ?? null,
      startedAt: (r.started_at as string | null) ?? null,
      finishedAt: r.finished_at as string,
      commitSha: (r.commit_sha as string | null | undefined) ?? null,
    }));
  }

  async listCardNewsEpisodes(opts?: { exhibitionId?: string }): Promise<CardNewsEpisode[]> {
    const db = createServiceClient();
    let q = db
      .from("card_news_episode")
      .select("*")
      .order("exhibition_id", { ascending: true })
      .order("no", { ascending: true })
      .limit(1000);
    if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
    const { data, error } = await q;
    if (error) throw new Error(`카드뉴스 편 조회 실패: ${error.message}`);
    const rows = (data ?? []) as Row[];
    const brands = await this.cardNewsBrandsFor(rows.map((r) => str(r.id)));
    return rows.map((r) => mapCardNewsEpisode(r, brands.get(str(r.id)) ?? []));
  }

  async getCardNewsEpisode(id: string): Promise<CardNewsEpisode | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("card_news_episode").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`카드뉴스 편 조회 실패: ${error.message}`);
    if (!data) return null;
    const brands = await this.cardNewsBrandsFor([id]);
    return mapCardNewsEpisode(data as Row, brands.get(id) ?? []);
  }

  async upsertCardNewsEpisode(exhibitionId: string, no: number, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode> {
    const db = createServiceClient();
    const at = now();
    const { data: cur, error } = await db
      .from("card_news_episode")
      .select("id")
      .eq("exhibition_id", exhibitionId)
      .eq("no", no)
      .maybeSingle();
    if (error) throw new Error(`카드뉴스 편 조회 실패: ${error.message}`);
    if (cur) {
      const updated = await this.updateCardNewsEpisode(str((cur as Row).id), patch);
      if (!updated) throw new Error("카드뉴스 편 고치기 실패: 행이 없어요");
      return updated;
    }
    if (!patch.title) throw new Error("카드뉴스 편 저장 실패: 새 편엔 제목이 있어야 해요");
    const res = await db
      .from("card_news_episode")
      .insert({ id: uid("cne"), exhibition_id: exhibitionId, no, created_at: at, updated_at: at, ...cardNewsEpisodeRow(patch) })
      .select("*");
    return mapCardNewsEpisode((wrote(res, "카드뉴스 편 만들기") as Row[])[0], []);
  }

  async updateCardNewsEpisode(id: string, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode | null> {
    const db = createServiceClient();
    const res = await db
      .from("card_news_episode")
      .update({ ...cardNewsEpisodeRow(patch), updated_at: now() })
      .eq("id", id)
      .select("*");
    const rows = maybeWrote(res, "카드뉴스 편 고치기") as Row[] | null;
    if (!rows || rows.length === 0) return null;
    const brands = await this.cardNewsBrandsFor([id]);
    return mapCardNewsEpisode(rows[0], brands.get(id) ?? []);
  }

  async upsertCardNewsEpisodeBrand(
    episodeId: string,
    participantId: string,
    patch: CardNewsBrandPatch,
  ): Promise<CardNewsEpisodeBrand | null> {
    const db = createServiceClient();
    const { data: ep, error } = await db.from("card_news_episode").select("id").eq("id", episodeId).maybeSingle();
    if (error) throw new Error(`카드뉴스 편 조회 실패: ${error.message}`);
    if (!ep) return null;
    const row: Row = { episode_id: episodeId, participant_id: participantId, updated_at: now() };
    if (patch.slideNo !== undefined) row.slide_no = patch.slideNo;
    if (patch.confirm !== undefined) row.confirm = patch.confirm;
    // 0111 칸은 보낸 때만 싣는다(적용 전에 다른 칸을 고칠 때 "칸 없음"으로 실패하지 않게).
    if (patch.confirmBasis !== undefined) row.confirm_basis = patch.confirmBasis;
    if (patch.notifiedAt !== undefined) row.notified_at = patch.notifiedAt;
    if (patch.notifiedVia !== undefined) row.notified_via = patch.notifiedVia;
    if (patch.note !== undefined) row.note = patch.note;
    // 있는 줄이면 보낸 칸만 바뀐다(upsert는 보낸 열만 덮는다). 새 줄의 빠진 칸은 DB 기본값.
    const res = await db
      .from("card_news_episode_brand")
      .upsert(row, { onConflict: "episode_id,participant_id" })
      .select(CARD_NEWS_BRAND_COLS);
    return mapCardNewsBrand((wrote(res, "카드뉴스 브랜드 저장") as Row[])[0]);
  }

  async deleteCardNewsEpisode(id: string): Promise<boolean> {
    // 브랜드 줄, 검사, 미리보기, 승인 줄은 FK on delete cascade(0084, 0086, 0092)로 같이 지워진다.
    const res = await createServiceClient().from("card_news_episode").delete().eq("id", id).select("id");
    const rows = maybeWrote(res, "카드뉴스 편 지우기") as Row[] | null;
    return !!rows && rows.length > 0;
  }

  async deleteCardNewsEpisodeBrand(episodeId: string, participantId: string): Promise<boolean> {
    const res = await createServiceClient()
      .from("card_news_episode_brand")
      .delete()
      .eq("episode_id", episodeId)
      .eq("participant_id", participantId)
      .select("episode_id");
    const rows = maybeWrote(res, "카드뉴스 브랜드 줄 빼기") as Row[] | null;
    return !!rows && rows.length > 0;
  }

  async recordChange(entry: ChangeEntry): Promise<void> {
    if (Object.keys(entry.fieldDiffs).length === 0) return; // 바뀐 게 없으면 안 남긴다
    const db = createServiceClient();
    const res = await db.from("change_log").insert({
      id: uid("chg"),
      entity: entry.entity,
      entity_id: entry.entityId,
      scope_id: entry.scopeId ?? null,
      source: entry.source,
      actor: entry.actor ?? null,
      field_diffs: entry.fieldDiffs,
      reason: entry.reason ?? null,
      created_at: now(),
    });
    // 이력 실패가 도메인 쓰기를 막으면 900부스 인입이 통째로 멈춘다. 대신 반드시
    // 로그에 남긴다 — 조용히 사라지면 원장이 있는 의미가 없다.
    loggedWrite(res, "변경 이력 적재");
  }

  async recordChanges(entries: ChangeEntry[]): Promise<void> {
    const t = now();
    const rows = entries
      .filter((e) => Object.keys(e.fieldDiffs).length > 0)
      .map((entry) => ({
        id: uid("chg"),
        entity: entry.entity,
        entity_id: entry.entityId,
        scope_id: entry.scopeId ?? null,
        source: entry.source,
        actor: entry.actor ?? null,
        field_diffs: entry.fieldDiffs,
        reason: entry.reason ?? null,
        created_at: t,
      }));
    const db = createServiceClient();
    for (let i = 0; i < rows.length; i += 500) {
      const res = await db.from("change_log").insert(rows.slice(i, i + 500));
      loggedWrite(res, "변경 이력 적재");
    }
  }

  async listChanges(opts?: {
    id?: string;
    entity?: string;
    entityId?: string;
    scopeId?: string;
    limit?: number;
  }): Promise<ChangeRecord[]> {
    const db = await this.db();
    let q = db
      .from("change_log")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(opts?.limit ?? 100);
    if (opts?.id) q = q.eq("id", opts.id);
    if (opts?.entity) q = q.eq("entity", opts.entity);
    if (opts?.entityId) q = q.eq("entity_id", opts.entityId);
    if (opts?.scopeId) q = q.eq("scope_id", opts.scopeId);
    const { data, error } = await q;
    if (error) throw new Error(`변경 이력 조회 실패: ${error.message}`);
    return (data ?? []).map((row) => {
      const r = row as Row;
      return {
        id: str(r.id),
        entity: str(r.entity),
        entityId: str(r.entity_id),
        scopeId: r.scope_id == null ? null : String(r.scope_id),
        source: str(r.source),
        actor: r.actor == null ? null : String(r.actor),
        fieldDiffs: (r.field_diffs ?? {}) as ChangeRecord["fieldDiffs"],
        reason: r.reason == null ? null : String(r.reason),
        createdAt: str(r.created_at),
      };
    });
  }

  // 영업 건(0087) — 서비스 롤 전용(정책 없음 = anon 차단). 표가 없으면 MissingTableError(빈 목록으로 위장하지 않는다).
  async listSalesDeals(opts?: { exhibitorId?: string }): Promise<SalesDeal[]> {
    const db = createServiceClient();
    let q = db.from("sales_deal").select("*").order("created_at", { ascending: false }).limit(500);
    if (opts?.exhibitorId) q = q.eq("exhibitor_id", opts.exhibitorId);
    const { data, error } = await q;
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("sales_deal", error.code);
      throw new Error(`영업 건 조회 실패: ${error.message}`);
    }
    return (data ?? []).map((r) => mapSalesDeal(r as Row));
  }

  async getSalesDeal(id: string): Promise<SalesDeal | null> {
    if (!isUuid(id)) return null;
    const db = createServiceClient();
    const { data, error } = await db.from("sales_deal").select("*").eq("id", id).maybeSingle();
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("sales_deal", error.code);
      throw new Error(`영업 건 조회 실패: ${error.message}`);
    }
    return data ? mapSalesDeal(data as Row) : null;
  }

  async createSalesDeal(input: SalesDealInput, actor: string | null): Promise<SalesDeal> {
    const db = createServiceClient();
    const at = now();
    const res = await db
      .from("sales_deal")
      .insert({
        exhibitor_id: input.exhibitorId,
        counterpart: input.counterpart,
        kind: input.kind,
        product: input.product,
        tier: input.tier,
        exhibition_id: input.exhibitionId,
        stage: "contact",
        stage_entered_at: at,
        status: "open",
        next_due_on: input.nextDueOn,
        note: input.note,
        created_by: actor,
        updated_by: actor,
        created_at: at,
        updated_at: at,
      })
      .select("*");
    if (isMissingTable(res.error)) throw new MissingTableError("sales_deal", res.error?.code);
    return mapSalesDeal((wrote(res, "영업 건 넣기") as Row[])[0]);
  }

  async updateSalesDeal(
    id: string,
    patch: SalesDealPatch,
    opts: { actor: string | null; expectUpdatedAt?: string },
  ): Promise<SalesDeal | null> {
    if (!isUuid(id)) return null;
    const db = createServiceClient();
    const row: Row = { updated_at: now(), updated_by: opts.actor };
    if (patch.stage !== undefined) row.stage = patch.stage;
    if (patch.stageEnteredAt !== undefined) row.stage_entered_at = patch.stageEnteredAt;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.lostReason !== undefined) row.lost_reason = patch.lostReason;
    if (patch.disclosureCheckedAt !== undefined) row.disclosure_checked_at = patch.disclosureCheckedAt;
    let q = db.from("sales_deal").update(row).eq("id", id);
    if (opts.expectUpdatedAt) q = q.eq("updated_at", opts.expectUpdatedAt);
    const res = await q.select("*");
    if (isMissingTable(res.error)) throw new MissingTableError("sales_deal", res.error?.code);
    const rows = maybeWrote(res, "영업 건 고치기") as Row[] | null;
    return rows && rows.length > 0 ? mapSalesDeal(rows[0]) : null;
  }

  async listSalesDealPayments(opts?: { dealId?: string }): Promise<SalesDealPayment[]> {
    const db = createServiceClient();
    let q = db.from("sales_deal_payment").select("*").order("received_on", { ascending: true }).limit(2000);
    if (opts?.dealId) {
      if (!isUuid(opts.dealId)) return [];
      q = q.eq("deal_id", opts.dealId);
    }
    const { data, error } = await q;
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("sales_deal_payment", error.code);
      throw new Error(`받은 돈 조회 실패: ${error.message}`);
    }
    return (data ?? []).map((r) => mapSalesPayment(r as Row));
  }

  async addSalesDealPayment(input: SalesDealPaymentInput, actor: string | null): Promise<SalesDealPayment> {
    const db = createServiceClient();
    const res = await db
      .from("sales_deal_payment")
      .insert({
        deal_id: input.dealId,
        kind: input.kind,
        amount_krw: input.amountKrw,
        received_on: input.receivedOn,
        withholding_receipt_on: input.withholdingReceiptOn,
        note: input.note,
        created_by: actor,
        created_at: now(),
      })
      .select("*");
    if (isMissingTable(res.error)) throw new MissingTableError("sales_deal_payment", res.error?.code);
    return mapSalesPayment((wrote(res, "받은 돈 넣기") as Row[])[0]);
  }

  async deleteSalesDealPayment(id: string): Promise<boolean> {
    if (!isUuid(id)) return false;
    const db = createServiceClient();
    const res = await db.from("sales_deal_payment").delete().eq("id", id).select("id");
    if (isMissingTable(res.error)) throw new MissingTableError("sales_deal_payment", res.error?.code);
    const rows = maybeWrote(res, "받은 돈 지우기") as Row[] | null;
    return !!rows && rows.length > 0;
  }

  // 관리자 역할 표(0089) — 서비스 롤 전용. 표가 없으면 MissingTableError.
  async listDevItemDeferrals(): Promise<DevItemDeferral[]> {
    const { data, error } = await createServiceClient().from("dev_item_deferral").select("*");
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("dev_item_deferral", error.code);
      throw new Error(`미룸 표 조회 실패: ${error.message}`);
    }
    return (data ?? []).map((r) => {
      const x = r as Row;
      return {
        itemKey: str(x.item_key),
        label: x.label == null ? null : String(x.label),
        deferredBy: x.deferred_by == null ? null : String(x.deferred_by),
        deferredAt: str(x.deferred_at),
      };
    });
  }

  async setDevItemDeferral(itemKey: string, deferred: boolean, input: { label: string | null; actor: string | null }): Promise<void> {
    const db = createServiceClient();
    const { error } = deferred
      ? await db
          .from("dev_item_deferral")
          .upsert({ item_key: itemKey, label: input.label, deferred_by: input.actor, deferred_at: now() }, { onConflict: "item_key" })
      : await db.from("dev_item_deferral").delete().eq("item_key", itemKey);
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("dev_item_deferral", error.code);
      throw new Error(`미룸 저장 실패: ${error.message}`);
    }
  }

  async recordTestflightBuilds(rows: (Omit<TestflightBuildRow, "recordedAt"> & { host: string | null })[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { data, error } = await createServiceClient()
      .from("testflight_build")
      .upsert(
        rows.map((b) => ({ id: b.id, build: b.build, version: b.version, uploaded_at: b.uploadedAt, host: b.host })),
        { onConflict: "id", ignoreDuplicates: true },
      )
      .select("id");
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("testflight_build", error.code);
      throw new Error(`TestFlight 빌드 저장 실패: ${error.message}`);
    }
    return (data ?? []).length;
  }

  async latestTestflightBuild(): Promise<TestflightBuildRow | null> {
    const { data, error } = await createServiceClient()
      .from("testflight_build")
      .select("*")
      .order("uploaded_at", { ascending: false })
      .limit(1);
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("testflight_build", error.code);
      throw new Error(`TestFlight 빌드 조회 실패: ${error.message}`);
    }
    const x = (data ?? [])[0] as Row | undefined;
    if (!x) return null;
    return {
      id: str(x.id),
      build: str(x.build),
      version: x.version == null ? null : String(x.version),
      uploadedAt: str(x.uploaded_at),
      recordedAt: str(x.recorded_at),
    };
  }

  async tableExists(table: string): Promise<boolean> {
    // head:true 카운트는 없는 표에도 에러를 안 낸다(CLAUDE.md). 줄을 하나 읽어 본다.
    const { error } = await createServiceClient().from(table).select("*").limit(1);
    if (!error) return true;
    if (isMissingTable(error)) return false;
    throw new Error(`표 확인 실패(${table}): ${error.message}`);
  }

  async listAdminRoles(): Promise<AdminRoleRow[]> {
    const db = createServiceClient();
    const { data, error } = await db.from("admin_role").select("*");
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("admin_role", error.code);
      throw new Error(`역할 표 조회 실패: ${error.message}`);
    }
    return (data ?? []).map((r) => {
      const x = r as Row;
      return {
        email: str(x.email),
        role: str(x.role) as AdminRoleKey,
        updatedBy: x.updated_by == null ? null : String(x.updated_by),
        updatedAt: str(x.updated_at),
      };
    });
  }

  async listAdminPermissionOverrides(): Promise<AdminPermissionOverride[]> {
    const db = createServiceClient();
    const { data, error } = await db.from("admin_permission_override").select("*");
    if (error) {
      if (isMissingTable(error)) throw new MissingTableError("admin_permission_override", error.code);
      throw new Error(`권한 덮어쓰기 조회 실패: ${error.message}`);
    }
    return (data ?? []).map((r) => {
      const x = r as Row;
      return {
        email: str(x.email),
        permission: str(x.permission) as AdminPermissionKey,
        allow: x.allow === true,
        setBy: x.set_by == null ? null : String(x.set_by),
        setAt: str(x.set_at),
      };
    });
  }

  async setAdminRole(email: string, role: AdminRoleKey | null, actor: string | null): Promise<void> {
    const db = createServiceClient();
    const key = email.trim().toLowerCase();
    const res =
      role === null
        ? await db.from("admin_role").delete().eq("email", key).select("email")
        : await db
            .from("admin_role")
            .upsert({ email: key, role, created_by: actor, updated_by: actor, updated_at: now() }, { onConflict: "email" })
            .select("email");
    if (isMissingTable(res.error)) throw new MissingTableError("admin_role", res.error?.code);
    maybeWrote(res, "역할 저장");
  }

  async setAdminPermissionOverride(
    email: string,
    permission: AdminPermissionKey,
    allow: boolean | null,
    actor: string | null,
  ): Promise<void> {
    const db = createServiceClient();
    const key = email.trim().toLowerCase();
    const res =
      allow === null
        ? await db.from("admin_permission_override").delete().eq("email", key).eq("permission", permission).select("email")
        : await db
            .from("admin_permission_override")
            .upsert({ email: key, permission, allow, set_by: actor, set_at: now() }, { onConflict: "email,permission" })
            .select("email");
    if (isMissingTable(res.error)) throw new MissingTableError("admin_permission_override", res.error?.code);
    maybeWrote(res, "권한 덮어쓰기 저장");
  }

  async upsertBoothEnrichment(
    boothId: string,
    input: BoothEnrichmentPatch,
    audit?: AuditContext,
  ): Promise<void> {
    const db = createServiceClient();
    if (audit) {
      // before를 저장소가 직접 읽는다. 호출부가 넘기게 하면 낡거나 빠진 값을
      // 그대로 이력에 적게 되고, 그건 없는 이력보다 나쁘다.
      const { data: prev } = await db
        .from("booth_enrichment")
        .select("*")
        .eq("booth_id", boothId)
        .maybeSingle();
      const { data: booth } = await db
        .from("booth")
        .select("exhibition_id")
        .eq("id", boothId)
        .maybeSingle();
      await this.recordChange({
        entity: "booth_enrichment",
        entityId: boothId,
        scopeId: booth ? str((booth as Row).exhibition_id) : null,
        source: audit.source,
        actor: audit.actor,
        reason: audit.reason,
        fieldDiffs: diffFields(
          prev ? (mapEnrichment(prev as Row) as unknown as Record<string, unknown>) : null,
          input as unknown as Record<string, unknown>,
          AUDIT_SPECS.booth_enrichment.fields,
        ),
      });
    }
    // undefined인 칸은 페이로드에서 뺀다(enrichmentRow 주석).
    const res = await db
      .from("booth_enrichment")
      .upsert(enrichmentRow(boothId, input), { onConflict: "booth_id" })
      .select("booth_id")
      .single();
    wrote(res, "부스 저작 정보 저장");
  }

  async insertBoothEnrichments(items: { boothId: string; input: BoothEnrichmentPatch }[]): Promise<void> {
    const db = createServiceClient();
    const rows = items.map(({ boothId, input }) => enrichmentRow(boothId, input));
    for (let i = 0; i < rows.length; i += 500) {
      // 줄마다 실린 칸이 다르다. defaultToNull: false로 빠진 칸은 null이 아니라 DB 기본값으로 넣는다.
      // upsert가 아니라 insert다 — upsert에 이 설정을 쓰면 있는 줄의 빠진 칸이 기본값으로 덮인다.
      const res = await db
        .from("booth_enrichment")
        .insert(rows.slice(i, i + 500), { defaultToNull: false })
        .select("booth_id");
      wrote(res, "부스 저작 정보 저장");
    }
  }

  async deleteBooth(id: string): Promise<boolean> {
    const db = createServiceClient();
    const { error, count } = await db
      .from("booth")
      .delete({ count: "exact" })
      .eq("id", id);
    return !error && (count ?? 0) > 0;
  }

  // --- categories / halls --------------------------------------------------

  async listCategories(): Promise<Category[]> {
    const db = await this.db();
    const { data } = await db.from("category").select("*");
    return (data ?? []).map(mapCategory);
  }

  async listHalls(exhibitionId: string): Promise<Hall[]> {
    const db = await this.db();
    const { data } = await db
      .from("hall")
      .select("*")
      .eq("exhibition_id", exhibitionId)
      .order("sort", { ascending: true });
    return (data ?? []).map(mapHall);
  }

  // --- events --------------------------------------------------------------

  async listEvents(
    slug: string,
    opts?: { boothId?: string; from?: string; to?: string },
  ): Promise<BoothEvent[]> {
    const db = await this.db();
    const { data: ex } = await db
      .from("exhibition")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (!ex) return [];
    const exId = String((ex as Row).id);
    const { data: boothRows } = await db
      .from("booth")
      .select("id")
      .eq("exhibition_id", exId);
    const boothIds = new Set(
      (boothRows ?? []).map((b) => String((b as Row).id)),
    );
    const { data: eventRows } = await db.from("event").select("*");
    let list = (eventRows ?? [])
      .map(mapEvent)
      .filter((e) => boothIds.has(e.boothId));
    if (opts?.boothId) list = list.filter((e) => e.boothId === opts.boothId);
    if (opts?.from) list = list.filter((e) => e.endTime >= opts.from!);
    if (opts?.to) list = list.filter((e) => e.startTime <= opts.to!);
    return list.sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  // 이벤트 쓰기 3종도 부스 쓰기(createBooth 주석 참고)와 같은 이유로 서비스 롤을
  // 쓴다 — admin 콘솔 전용이고, anon 키(this.db())로 쓰면 event 테이블 RLS가
  // 막아 "네트워크 오류"로 보이는 조용한 실패가 난다(2026-08-13 admin 이벤트
  // 저장 실패 회귀).
  async createEvent(input: EventInput): Promise<BoothEvent> {
    const db = createServiceClient();
    const row = { id: uid("ev"), ...eventToRow(input) };
    const res = await db.from("event").insert(row).select("*").single();
    return mapEvent(wrote(res, "이벤트 생성") as Row);
  }

  async updateEvent(
    id: string,
    input: Partial<EventInput>,
  ): Promise<BoothEvent | null> {
    const db = createServiceClient();
    const res = await db
      .from("event")
      .update(eventToRow(input))
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "이벤트 수정");
    return data ? mapEvent(data as Row) : null;
  }

  async deleteEvent(id: string): Promise<boolean> {
    const db = createServiceClient();
    const { error, count } = await db
      .from("event")
      .delete({ count: "exact" })
      .eq("id", id);
    return !error && (count ?? 0) > 0;
  }

  // --- welcome kit ---------------------------------------------------------

  async getWelcomeKit(boothId: string): Promise<WelcomeKit | null> {
    const db = await this.db();
    const { data } = await db
      .from("welcome_kit")
      .select("*")
      .eq("booth_id", boothId)
      .maybeSingle();
    return data ? mapWelcomeKit(data as Row) : null;
  }

  // 웰컴키트 쓰기도 부스 쓰기 3종과 같은 카테고리(관리자 콘솔 전용) — anon 키로
  // 쓰면 RLS에 막힌다. 위 createBooth 주석 참고.
  async upsertWelcomeKit(
    boothId: string,
    input: WelcomeKitInput,
  ): Promise<WelcomeKit> {
    const db = createServiceClient();
    const row = {
      booth_id: boothId,
      enabled: input.enabled,
      name: input.name,
      description: input.description,
      image_url: input.imageUrl ?? null,
      remaining_count: input.remainingCount,
    };
    const res = await db
      .from("welcome_kit")
      .upsert(row, { onConflict: "booth_id" })
      .select("*")
      .single();
    return mapWelcomeKit(wrote(res, "웰컴키트 저장") as Row);
  }

  // --- reviews -------------------------------------------------------------

  async listReviews(
    boothId: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<Paginated<Review> & { summary: { count: number } }> {
    const db = await this.db();
    const { data } = await db
      .from("review")
      .select("*")
      .eq("booth_id", boothId);
    const all = (data ?? [])
      .map(mapReview)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const count = all.length;
    return {
      ...paginate(all, opts?.cursor, opts?.limit),
      summary: { count },
    };
  }

  async createReview(
    boothId: string,
    userId: string,
    input: ReviewInput,
  ): Promise<Review> {
    const db = await this.db();
    const row = {
      id: uid("rv"),
      booth_id: boothId,
      user_id: userId,
      comment: input.comment,
      author_name: input.authorName,
      created_at: now(),
    };
    const res = await db.from("review").insert(row).select("*").single();
    return mapReview(wrote(res, "리뷰 작성") as Row);
  }

  // --- sessions / preference -----------------------------------------------

  async createSession(exhibitionId: string): Promise<VisitorSession> {
    const db = await this.db();
    const ts = now();
    const row = {
      id: uid("sess"),
      exhibition_id: exhibitionId,
      created_at: ts,
      last_seen_at: ts,
    };
    const res = await db
      .from("visitor_session")
      .insert(row)
      .select("*")
      .single();
    return mapSession(wrote(res, "세션 생성") as Row);
  }

  async getSession(id: string): Promise<VisitorSession | null> {
    const db = await this.db();
    const { data } = await db
      .from("visitor_session")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return data ? mapSession(data as Row) : null;
  }

  async getPreference(sessionId: string): Promise<UserPreference | null> {
    const db = await this.db();
    const { data } = await db
      .from("user_preference")
      .select("*")
      .eq("session_id", sessionId)
      .maybeSingle();
    return data ? mapPreference(data as Row) : null;
  }

  async savePreference(
    sessionId: string,
    input: UserPreferenceInput,
  ): Promise<UserPreference> {
    const db = await this.db();
    const row = {
      session_id: sessionId,
      visit_purposes: input.visitPurposes,
      interests: input.interests,
      available_minutes: input.availableMinutes,
      movement_preference: input.movementPreference,
      companion_type: input.companionType,
      updated_at: now(),
    };
    const res = await db
      .from("user_preference")
      .upsert(row, { onConflict: "session_id" })
      .select("*")
      .single();
    return mapPreference(wrote(res, "선호 저장") as Row);
  }

  // --- route ---------------------------------------------------------------

  async saveRoute(
    sessionId: string,
    exhibitionId: string,
    plan: Omit<
      RoutePlan,
      | "id"
      | "sessionId"
      | "userId"
      | "exhibitionId"
      | "createdAt"
      | "status"
      | "visitedBoothIds"
      | "title"
      | "isPublic"
      | "shareId"
    >,
    userId?: string,
    title?: string,
  ): Promise<RoutePlan> {
    const db = await this.db();
    const row = {
      id: uid("route"),
      session_id: sessionId,
      user_id: userId ?? null,
      exhibition_id: exhibitionId,
      booth_ids: plan.boothIds,
      estimated_minutes: plan.estimatedMinutes,
      legs: plan.legs,
      scores: plan.scores,
      status: "active",
      current_booth_id: plan.currentBoothId ?? null,
      visited_booth_ids: [],
      is_public: false,
      title: title ?? null,
      created_at: now(),
    };
    const res = await db.from("route_plan").insert(row).select("*").single();
    return mapRoute(wrote(res, "동선 저장") as Row);
  }

  async getRoute(id: string): Promise<RoutePlan | null> {
    const db = await this.db();
    const { data } = await db
      .from("route_plan")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return data ? mapRoute(data as Row) : null;
  }

  async listMyRoutes(owner: {
    sessionId: string;
    userId?: string;
  }): Promise<RoutePlan[]> {
    const db = await this.db();
    let q = db
      .from("route_plan")
      .select("*")
      .not("title", "is", null)
      .order("created_at", { ascending: false });
    q = owner.userId
      ? q.eq("user_id", owner.userId)
      : q.eq("session_id", owner.sessionId);
    const { data } = await q;
    return (data ?? []).map((r) => mapRoute(r as Row));
  }

  async deleteRoute(
    id: string,
    owner: { sessionId: string; userId?: string },
  ): Promise<boolean> {
    const existing = await this.getRoute(id);
    if (!existing) return false;
    const owned = owner.userId
      ? existing.userId === owner.userId
      : existing.sessionId === owner.sessionId;
    if (!owned) return false;
    const db = await this.db();
    const res = await db.from("route_plan").delete().eq("id", id).select("id");
    return (maybeWrote(res, "동선 삭제")?.length ?? 0) > 0;
  }

  async patchRoute(id: string, patch: RoutePatch): Promise<RoutePlan | null> {
    const db = await this.db();
    const update: Row = {};
    if (patch.currentBoothId !== undefined)
      update.current_booth_id = patch.currentBoothId;
    if (patch.visitedBoothIds !== undefined)
      update.visited_booth_ids = patch.visitedBoothIds;
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.boothIds !== undefined) update.booth_ids = patch.boothIds;
    if (patch.legs !== undefined) update.legs = patch.legs;
    if (patch.estimatedMinutes !== undefined)
      update.estimated_minutes = patch.estimatedMinutes;
    if (Object.keys(update).length === 0) {
      return this.getRoute(id);
    }
    const res = await db
      .from("route_plan")
      .update(update)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "동선 수정");
    return data ? mapRoute(data as Row) : null;
  }

  async publishRoute(
    id: string,
    input: RoutePublishInput & { shareId: string; userId?: string },
  ): Promise<RoutePlan | null> {
    const db = await this.db();
    const existing = await this.getRoute(id);
    if (!existing) return null;
    const update: Row = {
      title: input.title,
      is_public: input.isPublic,
      share_id: existing.shareId ?? input.shareId,
    };
    if (input.userId && !existing.userId) update.user_id = input.userId;
    const res = await db
      .from("route_plan")
      .update(update)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "동선 공개");
    return data ? mapRoute(data as Row) : null;
  }

  async getRouteByShareId(shareId: string): Promise<RoutePlan | null> {
    const db = await this.db();
    const { data } = await db
      .from("route_plan")
      .select("*")
      .eq("share_id", shareId)
      .maybeSingle();
    return data ? mapRoute(data as Row) : null;
  }

  async listPublicRoutes(exhibitionId: string): Promise<SharedRoute[]> {
    const db = await this.db();
    const { data } = await db
      .from("route_plan")
      .select("*")
      .eq("exhibition_id", exhibitionId)
      .eq("is_public", true)
      .not("share_id", "is", null)
      .order("created_at", { ascending: false });
    const routes = (data ?? []).map(mapRoute);
    const userIds = [...new Set(routes.map((r) => r.userId).filter(Boolean))];
    const nickById = new Map<string, string>();
    if (userIds.length) {
      const { data: users } = await db
        .from("app_user")
        .select("*")
        .in("id", userIds as string[]);
      for (const u of users ?? []) {
        const mapped = mapUser(u as Row);
        nickById.set(mapped.id, mapped.nickname);
      }
    }
    return routes.map((r) => ({
      id: r.id,
      shareId: r.shareId!,
      title: r.title ?? "이름 없는 동선",
      exhibitionId: r.exhibitionId,
      ownerNickname: r.userId ? (nickById.get(r.userId) ?? "익명") : "익명",
      boothIds: r.boothIds,
      estimatedMinutes: r.estimatedMinutes,
      createdAt: r.createdAt,
    }));
  }

  async boothHeatmap(exhibitionId: string): Promise<{
    booths: Record<string, number>;
    pairs: { from: string; to: string; count: number }[];
  }> {
    const db = await this.db();
    const { data } = await db
      .from("route_plan")
      .select("booth_ids")
      .eq("exhibition_id", exhibitionId);
    const booths: Record<string, number> = {};
    const pairs = new Map<string, number>();
    for (const row of data ?? []) {
      const ids = strArr((row as Row).booth_ids);
      for (const id of ids) booths[id] = (booths[id] ?? 0) + 1;
      for (let i = 1; i < ids.length; i++) {
        const key = `${ids[i - 1]}→${ids[i]}`;
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
    return {
      booths,
      pairs: [...pairs.entries()].map(([k, count]) => {
        const [from, to] = k.split("→");
        return { from, to, count };
      }),
    };
  }

  // --- users (nickname auth) -----------------------------------------------

  // 계정 조회·생성은 **서비스 롤**로 한다. 웹의 신원은 우리가 발급한 `roam_user`
  // 쿠키이지 Supabase 세션이 아니라, anon 클라이언트에선 `auth.uid()`가 항상
  // null이다. 0041/0047이 app_user에 건 정책은 전부 `auth.uid()::text = id`라
  // 읽기는 에러 없이 0행, 쓰기는 42501로 막힌다 — 구글 로그인이 정확히 이걸로
  // 죽었다(2026-09-09). 0041 주석의 "repository는 항상 service-role로 접근한다"는
  // 전제가 사실이 아니었다. 라우트가 이미 신원을 검증했으니 여기선 RLS 대신
  // 서비스 롤로 쓴다(updateNickname이 같은 이유로 먼저 이렇게 고쳐졌다).
  async createUser(nickname: string): Promise<User> {
    const db = createServiceClient();
    const row = { id: uid("user"), nickname, created_at: now() };
    const res = await db.from("app_user").insert(row).select("*").single();
    return mapUser(wrote(res, "계정 생성") as Row);
  }

  async listUsers(opts?: { limit?: number; offset?: number }): Promise<User[]> {
    const db = await this.db(true);
    let q = db
      .from("app_user")
      .select("*")
      .order("created_at", { ascending: false });
    if (opts?.limit) {
      const offset = opts.offset ?? 0;
      q = q.range(offset, offset + opts.limit - 1);
    }
    const { data } = await q;
    return (data ?? []).map((row) => mapUser(row as Row));
  }

  /**
   * 계정 삭제(관리자). bookmark는 FK cascade(0025)로 자동 정리되지만
   * user_signal_log·route_plan·user_brain·booth_note는 cascade 여부가
   * 마이그레이션 히스토리로 확인 안 돼(로컬에 0001~0023 없음) 여기서
   * 직접 먼저 지운다 — 안 그러면 app_user만 지워지고 나머지가 고아로 남을 수 있다.
   * anon 키(this.db())는 이 테이블들 RLS가 UPDATE/DELETE엔 권한을 안 줘서 조용히
   * 0행으로 끝난다(updateNickname과 같은 패턴, createServiceClient 주석 참고) — 그러면
   * app_user는 안 지워졌는데 자식 행만 지워지거나, 반대로 자식이 고아로 남을 수 있다.
   * requireAdmin()으로 이미 인가를 마쳤으니 서비스 롤로 전부 같은 트랜잭션 경로로 쓴다.
   */
  async deleteUser(id: string): Promise<boolean> {
    const db = createServiceClient();
    maybeWrote(
      await db.from("booth_note").delete().eq("user_id", id),
      "계정 삭제(노트 정리)",
    );
    maybeWrote(
      await db.from("route_plan").delete().eq("user_id", id),
      "계정 삭제(동선 정리)",
    );
    maybeWrote(
      await db.from("user_brain").delete().eq("user_id", id),
      "계정 삭제(브레인 정리)",
    );
    loggedWrite(
      await db.from("user_signal_log").delete().eq("user_id", id),
      "계정 삭제(신호 로그 정리)",
    );
    // 0067, 0068은 cascade지만 적용 전이어도 삭제가 막히지 않게 표가 없으면 건너뛴다.
    // 0071(알림 한 줄, 알림 끄기)도 cascade지만 같은 이유로 직접 지운다.
    for (const table of ["brand_heart", "push_device", "notification_log", "notification_pref", "apple_credential"] as const) {
      const res = await db.from(table).delete().eq("user_id", id);
      if (!isMissingTable(res.error)) loggedWrite(res, `계정 삭제(${table} 정리)`);
    }
    // FK 없는 text 참조 — 오류 로그는 남기되 누구 것인지는 끊는다. 이벤트는 FK가
    // set null이라 app_user를 지우면 같이 끊긴다(0042).
    loggedWrite(
      await db.from("issue_log").update({ user_id: null }).eq("user_id", id),
      "계정 삭제(오류 로그 연결 끊기)",
    );
    const { error, count } = await db
      .from("app_user")
      .delete({ count: "exact" })
      .eq("id", id);
    return !error && (count ?? 0) > 0;
  }

  async getAuthUserIds(id: string): Promise<string[]> {
    const db = createServiceClient();
    const { data, error } = await db
      .from("app_user")
      .select("id, provider_account_id")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`계정 조회 실패: ${error.message}`);
    if (!data) return [];
    // iOS Apple은 app_user.id가 곧 auth uid, 웹 Google은 provider_account_id가 auth uid다.
    // iOS Google(google_native)의 provider_account_id는 Google sub(숫자)라 걸러진다.
    const r = data as Row;
    return [...new Set([str(r.id), optStr(r.provider_account_id) ?? ""])].filter(isUuid);
  }

  async saveAppleRefreshToken(userId: string, refreshToken: string): Promise<void> {
    const res = await createServiceClient()
      .from("apple_credential")
      .upsert({ user_id: userId, refresh_token: refreshToken, updated_at: now() }, { onConflict: "user_id" });
    if (isMissingTable(res.error)) {
      console.warn("[apple_credential] 0105 적용 전이라 Apple refresh token을 저장하지 않았어요");
      return;
    }
    maybeWrote(res, "Apple refresh token 저장");
  }

  async getAppleRefreshToken(userId: string): Promise<string | null> {
    const { data, error } = await createServiceClient()
      .from("apple_credential")
      .select("refresh_token")
      .eq("user_id", userId)
      .maybeSingle();
    if (isMissingTable(error)) return null;
    if (error) throw new Error(`Apple refresh token 조회 실패: ${error.message}`);
    return data ? optStr((data as Row).refresh_token) ?? null : null;
  }

  async getUser(id: string, opts?: AdminRead): Promise<User | null> {
    // opts.asAdmin과 무관하게 서비스 롤 — 위 주석 참고. 그대로 두면 로그인한
    // 사용자를 "없는 계정"으로 읽어 게이트가 다시 /login으로 돌려보낸다.
    const db = createServiceClient();
    const { data } = await db
      .from("app_user")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return data ? mapUser(data as Row) : null;
  }

  async getUserByNickname(nickname: string): Promise<User | null> {
    const db = createServiceClient();
    const { data } = await db
      .from("app_user")
      .select("*")
      .ilike("nickname", nickname)
      .maybeSingle();
    return data ? mapUser(data as Row) : null;
  }

  // anon 키(this.db())로 쓰면 app_user RLS가 UPDATE엔 권한을 안 줘서 조용히
  // 0행으로 끝나고(PostgREST는 에러로 안 던진다), 아래 select가 null을 돌려줘
  // 라우트가 "계정을 찾을 수 없음"으로 오인한다 — 이미 booth 쓰기에서 겪은 것과
  // 같은 패턴(createServiceClient 주석 참고). 라우트가 getCurrentUser()로 이미
  // 인가를 마쳤으니 서비스 롤로 쓴다.
  async updateNickname(id: string, nickname: string): Promise<User | null> {
    const db = createServiceClient();
    const res = await db
      .from("app_user")
      .update({ nickname })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    const data = maybeWrote(res, "닉네임 변경");
    return data ? mapUser(data as Row) : null;
  }

  async getUserByProvider(
    provider: string,
    providerAccountId: string,
  ): Promise<User | null> {
    const db = createServiceClient();
    const { data } = await db
      .from("app_user")
      .select("*")
      .eq("provider", provider)
      .eq("provider_account_id", providerAccountId)
      .maybeSingle();
    return data ? mapUser(data as Row) : null;
  }

  async createOAuthUser(identity: OAuthIdentity): Promise<User> {
    const db = createServiceClient();
    const row = {
      id: identity.id ?? uid("user"),
      nickname: identity.nickname,
      created_at: now(),
      provider: identity.provider,
      provider_account_id: identity.providerAccountId,
      email: identity.email ?? null,
      avatar_url: identity.avatarUrl ?? null,
    };
    const res = await db.from("app_user").insert(row).select("*").single();
    return mapUser(wrote(res, "소셜 계정 생성") as Row);
  }

  // --- booth notes ---------------------------------------------------------

  async listNotes(userId: string): Promise<BoothNote[]> {
    const db = await this.userDb();
    const { data } = await db
      .from("booth_note")
      .select("*")
      .eq("user_id", userId);
    return (data ?? []).map(mapNote);
  }

  async listNotesByBoothIds(boothIds: string[]): Promise<BoothNote[]> {
    if (boothIds.length === 0) return [];
    // 양쪽 다 필요하다 — db(true)는 0041 RLS 이후 관리자 읽기가 조용히 0행이 되던
    // 문제(#88), inChunks는 전시 하나치 부스 id가 URL 길이 상한에 걸리면 역시
    // 조용히 0행이 되는 문제. 같은 증상의 원인이 둘이었다.
    const db = await this.db(true);
    const rows = await inChunks<Row>(boothIds, "부스 노트", (slice) =>
      db.from("booth_note").select("*").in("booth_id", slice),
    );
    return rows.map(mapNote);
  }

  async listNotesWithContext(userId: string): Promise<NoteWithContext[]> {
    const notes = await this.listNotes(userId);
    if (notes.length === 0) return [];
    const db = createServiceClient();
    const boothRows = await inChunks<Row>(
      notes.map((n) => n.boothId),
      "노트 부스",
      (slice) =>
        db
          .from("booth")
          .select("id, name, code, kind, category_id, hall_id, exhibition_id")
          .in("id", slice),
    );
    const exIds = [...new Set(boothRows.map((b) => str(b.exhibition_id)))];
    const exRows = await inChunks<Row>(exIds, "노트 박람회", (slice) =>
      db.from("exhibition").select("id, slug, name, venue, start_date, end_date").in("id", slice),
    );
    const links = await this.listPrimaryBrandLinks(boothRows.map((b) => str(b.id)));
    const names = await this.getExhibitorNames([
      ...new Set(Object.values(links).map((l) => l.exhibitorId)),
    ]);
    const boothById = new Map(boothRows.map((b) => [str(b.id), b]));
    const exById = new Map(exRows.map((e) => [str(e.id), e]));
    // 서비스에 안 올린 행사(0101)의 노트는 본문만 두고 행사에 붙은 정보(부스, 행사, 브랜드)를 뺀다. 본인 노트라도 행사는 관리자만 본다.
    const published = await this.publishedExhibitionIds(exIds);
    return notes.map((n) => {
      const raw = boothById.get(n.boothId);
      const hidden = !!raw && !published.has(str(raw.exhibition_id));
      const b = hidden ? undefined : raw;
      const e = b ? exById.get(str(b.exhibition_id)) : undefined;
      const l = hidden ? undefined : links[n.boothId];
      return {
        ...n,
        booth: b
          ? {
              id: str(b.id),
              name: str(b.name),
              code: optStr(b.code),
              kind: optStr(b.kind) as Booth["kind"],
              categoryId: str(b.category_id),
              hallId: str(b.hall_id),
            }
          : null,
        exhibition: e
          ? {
              id: str(e.id),
              slug: str(e.slug),
              name: str(e.name),
              venue: str(e.venue),
              startDate: str(e.start_date),
              endDate: str(e.end_date),
            }
          : null,
        brand: l
          ? { exhibitorId: l.exhibitorId, participantId: l.participantId, name: names[l.exhibitorId] ?? "" }
          : null,
      };
    });
  }

  // --- push devices (0067) -------------------------------------------------

  async upsertPushDevice(input: {
    token: string;
    environment: "sandbox" | "production";
    userId: string | null;
    anonId?: string;
    appVersion?: string;
  }): Promise<PushDevice> {
    const db = createServiceClient();
    const at = now();
    const res = await db
      .from("push_device")
      .upsert(
        {
          apns_token: input.token,
          platform: "ios",
          environment: input.environment,
          user_id: input.userId,
          anon_id: input.anonId ?? null,
          app_version: input.appVersion ?? null,
          last_seen_at: at,
          revoked_at: null,
        },
        { onConflict: "apns_token" },
      )
      .select("*")
      .single();
    return mapPushDevice(wrote(res, "기기 토큰 저장") as Row);
  }

  async revokePushDevice(token: string): Promise<boolean> {
    const db = createServiceClient();
    const rows = maybeWrote(
      await db
        .from("push_device")
        .update({ revoked_at: now() })
        .eq("apns_token", token)
        .select("id"),
      "기기 토큰 끊기",
    );
    return (rows?.length ?? 0) > 0;
  }

  // --- brand hearts (0068) -------------------------------------------------

  async listBrandHearts(userId: string): Promise<BrandHeart[]> {
    const db = await this.userDb();
    const { data, error } = await db
      .from("brand_heart")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`브랜드 하트 조회 실패: ${error.message}`);
    return ((data ?? []) as Row[]).map(mapBrandHeart);
  }

  async addBrandHeart(
    userId: string,
    exhibitorId: string,
    source: BrandHeartSource = "direct",
  ): Promise<BrandHeart | null> {
    const names = await this.getExhibitorNames([exhibitorId]);
    if (!names[exhibitorId]) return null;
    const db = await this.userDb();
    const { data: existing, error } = await db
      .from("brand_heart")
      .select("*")
      .eq("user_id", userId)
      .eq("exhibitor_id", exhibitorId)
      .maybeSingle();
    if (error) throw new Error(`브랜드 하트 조회 실패: ${error.message}`);
    if (existing) {
      const have = mapBrandHeart(existing as Row);
      // 직접 남긴 뜻이 이긴다: 부스 하트가 만든 줄에 직접 하트가 오면 direct로 올린다(0074).
      if (source === "direct" && have.source === "booth") {
        const res = await db
          .from("brand_heart")
          .update({ source: "direct" })
          .eq("user_id", userId)
          .eq("exhibitor_id", exhibitorId)
          .select("*")
          .single();
        return mapBrandHeart(wrote(res, "브랜드 하트 직접으로 올리기") as Row);
      }
      return have;
    }
    // direct는 컬럼 기본값이라 싣지 않는다 — 0074 적용 전에도 직접 하트 저장이 그대로 된다.
    const row: Row = { user_id: userId, exhibitor_id: exhibitorId, created_at: now() };
    if (source !== "direct") row.source = source;
    const res = await db.from("brand_heart").insert(row).select("*").single();
    return mapBrandHeart(wrote(res, "브랜드 하트 저장") as Row);
  }

  async removeBrandHeart(
    userId: string,
    exhibitorId: string,
    opts?: { onlySource?: BrandHeartSource },
  ): Promise<boolean> {
    const db = await this.userDb();
    let q = db
      .from("brand_heart")
      .delete()
      .eq("user_id", userId)
      .eq("exhibitor_id", exhibitorId);
    if (opts?.onlySource) q = q.eq("source", opts.onlySource);
    const rows = maybeWrote(await q.select("user_id"), "브랜드 하트 빼기");
    return (rows?.length ?? 0) > 0;
  }

  async getExhibitorNames(exhibitorIds: string[]): Promise<Record<string, string>> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(exhibitorIds, "브랜드 이름", (slice) =>
      db.from("exhibitor").select("id, canonical_name").in("id", slice),
    );
    return Object.fromEntries(rows.map((r) => [str(r.id), str(r.canonical_name)]));
  }

  async listUpcomingParticipations(
    exhibitorIds: string[],
    today: string,
  ): Promise<UpcomingParticipation[]> {
    if (exhibitorIds.length === 0) return [];
    const db = createServiceClient();
    const parts = await inChunks<Row>(exhibitorIds, "다가오는 참가", (slice) =>
      db
        .from("exhibition_participant")
        .select("id, exhibitor_id, display_name, status, exhibition:exhibition_id(id, slug, name, venue, start_date, end_date)")
        .in("exhibitor_id", slice)
        .neq("status", "withdrawn"),
    );
    const notEnded = parts.filter((p) => {
      const e = p.exhibition as Row | null;
      return e && str(e.end_date) >= today;
    });
    // 서비스에 올린 행사만(0101). 마이 하트 브랜드, 오래 쉰 뒤 홈, 다음 박람회 공개 API가 모두 여기서 읽는다.
    const published = await this.publishedExhibitionIds(notEnded.map((p) => str((p.exhibition as Row).id)));
    const live = notEnded.filter((p) => published.has(str((p.exhibition as Row).id)));
    if (live.length === 0) return [];
    const asg = await inChunks<Row>(
      live.map((p) => str(p.id)),
      "참가 부스",
      (slice) =>
        db
          .from("booth_participant")
          .select("participant_id, booth:booth_id(id, code, name, images)")
          .eq("role", "primary")
          .in("participant_id", slice),
    );
    const boothByPart = new Map(asg.map((a) => [str(a.participant_id), a.booth as Row | null]));
    return live
      .map((p) => {
        const e = p.exhibition as Row;
        const b = boothByPart.get(str(p.id));
        return {
          exhibitorId: str(p.exhibitor_id),
          participantId: str(p.id),
          displayName: str(p.display_name),
          exhibition: {
            id: str(e.id),
            slug: str(e.slug),
            name: str(e.name),
            venue: str(e.venue),
            startDate: str(e.start_date),
            endDate: str(e.end_date),
          },
          booth: b
            ? {
                id: str(b.id),
                code: optStr(b.code),
                name: str(b.name),
                images: strArr(b.images),
              }
            : undefined,
        };
      })
      .sort((a, b) => a.exhibition.startDate.localeCompare(b.exhibition.startDate));
  }

  // --- notifications (0071) -----------------------------------------------
  // 전부 서비스 롤. 세 표 다 RLS만 켜고 정책이 없다(0067과 같음).

  async listParticipationsCreatedSince(sinceIso: string, today: string): Promise<NewParticipation[]> {
    const db = createServiceClient();
    const cols = "id, exhibitor_id, display_name, status, created_at, exhibition:exhibition_id(id, slug, name, start_date, end_date)";
    const created = await readAll<Row>(
      (from, to) =>
        db
          .from("exhibition_participant")
          .select(cols)
          .gt("created_at", sinceIso)
          .neq("status", "withdrawn")
          .order("created_at", { ascending: true })
          .range(from, to),
      "새 참가",
    );
    // 안 올린 행사의 참가는 알리지 않는다(0101). 대신 sinceIso 뒤에 올린 행사의 참가는 생긴 때와 상관없이
    // 다시 본다 — 안 그러면 기준 시각이 지나가 버려 올린 뒤에도 영영 안 알린다. dedupe_key가 중복을 막는다.
    const publishedAt = new Map<string, string>();
    let parts = created;
    if (await this.publishColumnReady()) {
      const { data: exRows, error } = await db.from("exhibition").select("id, published_at").not("published_at", "is", null);
      if (error) throw new Error(`행사 노출 조회 실패: ${error.message}`);
      for (const r of (exRows ?? []) as Row[]) publishedAt.set(str(r.id), String(r.published_at));
      const since = Date.parse(sinceIso);
      const fresh = [...publishedAt].filter(([, at]) => Date.parse(at) > since).map(([id]) => id);
      const seen = new Set(created.map((p) => str(p.id)));
      const late = fresh.length
        ? await inChunks<Row>(fresh, "새로 올린 행사 참가", (slice) =>
            db.from("exhibition_participant").select(cols).in("exhibition_id", slice).neq("status", "withdrawn"),
          )
        : [];
      parts = [...created, ...late.filter((p) => !seen.has(str(p.id)))].filter((p) =>
        publishedAt.has(str((p.exhibition as Row | null)?.id ?? "")),
      );
    }
    const live = parts.filter((p) => {
      const e = p.exhibition as Row | null;
      return e && str(e.end_date) >= today;
    });
    if (live.length === 0) return [];
    const asg = await inChunks<Row>(
      live.map((p) => str(p.id)),
      "새 참가 부스",
      (slice) =>
        db
          .from("booth_participant")
          .select("participant_id, booth:booth_id(id, code, name)")
          .eq("role", "primary")
          .in("participant_id", slice),
    );
    const boothByPart = new Map(asg.map((a) => [str(a.participant_id), a.booth as Row | null]));
    return live.map((p) => {
      const e = p.exhibition as Row;
      const b = boothByPart.get(str(p.id));
      // 알릴 기준 시각: 참가가 생긴 때와 행사를 올린 때 중 늦은 쪽(안 보이던 동안 남긴 하트도 알림을 받게).
      const pubAt = publishedAt.get(str(e.id));
      const createdAt = pubAt && Date.parse(pubAt) > Date.parse(str(p.created_at)) ? pubAt : str(p.created_at);
      return {
        participantId: str(p.id),
        exhibitorId: str(p.exhibitor_id),
        displayName: str(p.display_name),
        createdAt,
        exhibition: {
          id: str(e.id),
          slug: str(e.slug),
          name: str(e.name),
          startDate: str(e.start_date),
          endDate: str(e.end_date),
        },
        booth: b ? { id: str(b.id), code: optStr(b.code), name: str(b.name) } : undefined,
      };
    });
  }

  async listBrandHeartsForExhibitors(exhibitorIds: string[]): Promise<BrandHeart[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(exhibitorIds, "브랜드 하트(브랜드별)", (slice) =>
      db.from("brand_heart").select("*").in("exhibitor_id", slice),
    );
    return rows.map(mapBrandHeart);
  }

  async listActivePushDevices(userIds: string[]): Promise<PushDevice[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(userIds, "기기 토큰", (slice) =>
      db.from("push_device").select("*").in("user_id", slice).is("revoked_at", null),
    );
    return rows.map(mapPushDevice);
  }

  async getNotificationPrefs(userId: string): Promise<Partial<Record<NotificationKind, boolean>>> {
    const db = createServiceClient();
    const { data, error } = await db.from("notification_pref").select("kind, enabled").eq("user_id", userId);
    if (error) throw new Error(`알림 설정 조회 실패: ${error.message}`);
    return Object.fromEntries(((data ?? []) as Row[]).map((r) => [str(r.kind), r.enabled === true]));
  }

  async setNotificationPref(userId: string, kind: NotificationKind, enabled: boolean): Promise<void> {
    const db = createServiceClient();
    wrote(
      await db
        .from("notification_pref")
        .upsert({ user_id: userId, kind, enabled, updated_at: now() }, { onConflict: "user_id,kind" })
        .select("user_id"),
      "알림 설정 저장",
    );
  }

  async listPushUserIds(): Promise<string[]> {
    const db = createServiceClient();
    const out = new Set<string>();
    // 기기는 수천 대 안팎이라 1000줄씩 넘겨 읽는다(PostgREST 기본 한도).
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from("push_device")
        .select("user_id")
        .not("user_id", "is", null)
        .is("revoked_at", null)
        .order("apns_token", { ascending: true })
        .range(from, from + 999);
      if (error) throw new Error(`알림 받을 사용자 조회 실패: ${error.message}`);
      for (const r of (data ?? []) as Row[]) out.add(str(r.user_id));
      if ((data ?? []).length < 1000) break;
    }
    return [...out];
  }

  async listNotificationOptOuts(kind: NotificationKind, userIds: string[]): Promise<string[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(userIds, "알림 끔", (slice) =>
      db.from("notification_pref").select("user_id").eq("kind", kind).eq("enabled", false).in("user_id", slice),
    );
    return rows.map((r) => str(r.user_id));
  }

  async listNotificationOptIns(kind: NotificationKind, userIds: string[]): Promise<string[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(userIds, "알림 켬", (slice) =>
      db.from("notification_pref").select("user_id").eq("kind", kind).eq("enabled", true).in("user_id", slice),
    );
    return rows.map((r) => str(r.user_id));
  }

  async listExistingNotificationKeys(keys: string[]): Promise<string[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(keys, "알림 키", (slice) =>
      db.from("notification_log").select("dedupe_key").in("dedupe_key", slice),
    );
    return rows.map((r) => str(r.dedupe_key));
  }

  async insertNotifications(rows: NotificationInsert[]): Promise<NotificationLog[]> {
    if (rows.length === 0) return [];
    const db = createServiceClient();
    const at = now();
    // ignoreDuplicates = on conflict (dedupe_key) do nothing. 돌려받는 줄은 실제로 들어간 것뿐이다.
    const res = await db
      .from("notification_log")
      .upsert(
        rows.map((r) => ({
          user_id: r.userId,
          kind: r.kind,
          title: r.title,
          body: r.body,
          payload: r.payload,
          dedupe_key: r.dedupeKey,
          status: "queued",
          created_at: at,
        })),
        { onConflict: "dedupe_key", ignoreDuplicates: true },
      )
      .select("*");
    return ((maybeWrote(res, "알림 저장") ?? []) as Row[]).map(mapNotification);
  }

  async listQueuedNotifications(kind: NotificationKind): Promise<NotificationLog[]> {
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (from, to) =>
        db
          .from("notification_log")
          .select("*")
          .eq("kind", kind)
          .eq("status", "queued")
          .order("created_at", { ascending: true })
          .range(from, to),
      "보낼 알림",
    );
    return rows.map(mapNotification);
  }

  async updateNotifications(
    ids: string[],
    patch: { status: NotificationStatus; batchId?: string; sentAt?: string; error?: string | null },
  ): Promise<void> {
    if (ids.length === 0) return;
    const db = createServiceClient();
    const body: Row = { status: patch.status };
    if (patch.batchId !== undefined) body.batch_id = patch.batchId;
    if (patch.sentAt !== undefined) body.sent_at = patch.sentAt;
    if (patch.error !== undefined) body.error = patch.error;
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      maybeWrote(
        await db.from("notification_log").update(body).in("id", ids.slice(i, i + IN_CHUNK)).select("id"),
        "알림 상태 고치기",
      );
    }
  }

  async listUsersSentSince(kind: NotificationKind, userIds: string[], sinceIso: string): Promise<string[]> {
    const db = createServiceClient();
    const rows = await inChunks<Row>(userIds, "오늘 보낸 알림", (slice) =>
      db
        .from("notification_log")
        .select("user_id")
        .eq("kind", kind)
        .eq("status", "sent")
        .gte("sent_at", sinceIso)
        .in("user_id", slice),
    );
    return [...new Set(rows.map((r) => str(r.user_id)))];
  }

  async listNotifications(userId: string, sinceIso: string): Promise<NotificationLog[]> {
    const db = createServiceClient();
    const { data, error } = await db
      .from("notification_log")
      .select("*")
      .eq("user_id", userId)
      .neq("status", "queued")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(`알림함 조회 실패: ${error.message}`);
    return ((data ?? []) as Row[]).map(mapNotification);
  }

  async markNotificationsRead(userId: string, ids: string[] | "all"): Promise<number> {
    const db = createServiceClient();
    let q = db.from("notification_log").update({ read_at: now() }).eq("user_id", userId).is("read_at", null);
    if (ids !== "all") {
      if (ids.length === 0) return 0;
      q = q.in("id", ids);
    }
    const rows = maybeWrote(await q.select("id"), "알림 읽음");
    return rows?.length ?? 0;
  }

  async getJobCursor(job: string): Promise<string | null> {
    const db = createServiceClient();
    const { data, error } = await db.from("notification_job_cursor").select("last_run_at").eq("job", job).maybeSingle();
    if (error) throw new Error(`잡 기준 시각 조회 실패: ${error.message}`);
    return data ? str((data as Row).last_run_at) : null;
  }

  async setJobCursor(job: string, at: string): Promise<void> {
    const db = createServiceClient();
    wrote(
      await db.from("notification_job_cursor").upsert({ job, last_run_at: at }, { onConflict: "job" }).select("job"),
      "잡 기준 시각 저장",
    );
  }

  async upsertNote(
    userId: string,
    boothId: string,
    input: BoothNoteInput,
    judgedClass: "confident" | "uncertain" | null | undefined,
  ): Promise<BoothNote> {
    const db = await this.userDb();
    // 존재하는 노트를 먼저 읽는다 — 이번 요청이 안 건드리는 필드(undefined)는
    // 기존 값을 그대로 들고 있어야 "이 쓰기 후 최종 상태가 비었는지"를 옳게
    // 판단할 수 있다. 원본 input만 보면 메모만 고치는 요청이 매번 interest·
    // verdict를 null로 오판해 기존 노트를 통째로 지워버린다.
    const { data: existingData } = await db
      .from("booth_note")
      .select("*")
      .eq("user_id", userId)
      .eq("booth_id", boothId)
      .maybeSingle();
    const e = existingData as Row | null;
    const existing: NoteState | null = e
      ? {
          interest: (e.interest ?? null) as NoteState["interest"],
          heartedAt: e.hearted_at == null ? null : str(e.hearted_at),
          verdict: (e.verdict ?? null) as NoteState["verdict"],
          verdictAt: e.verdict_at == null ? null : str(e.verdict_at),
          visitedAt: e.visited_at == null ? null : str(e.visited_at),
          memo: e.memo == null ? null : String(e.memo),
          photos: Array.isArray(e.photos) ? e.photos.map(String) : [],
        }
      : null;
    const { next, touchesHeart, touchesVisit, empty } = applyNoteInput(
      existing,
      input,
      now(),
    );
    // 비면(다녀왔어요와 하트까지 없으면) 행을 지워 저장소를 깨끗하게 둔다.
    if (empty) {
      maybeWrote(
        await db
          .from("booth_note")
          .delete()
          .eq("user_id", userId)
          .eq("booth_id", boothId),
        "메모 삭제",
      );
      return { userId, boothId, heart: false, visited: false, updatedAt: now() };
    }
    const row: Row = {
      user_id: userId,
      booth_id: boothId,
      memo: next.memo,
      photos: next.photos,
      updated_at: now(),
    };
    // 하트 묶음, 방문 묶음은 이 요청이 건드릴 때만 SET 절에 넣는다 — 안 넣으면 upsert
    // 충돌 시 기존 값을 그대로 둔다(메모만 고치는 쓰기가 반응을 조용히 안 건드리게).
    // hearted_at, verdict_at은 0064 마이그레이션이 만든다. 배포 전에 적용해야 한다.
    if (touchesHeart) {
      row.interest = next.interest;
      row.hearted_at = next.heartedAt;
    }
    if (touchesVisit) {
      row.verdict = next.verdict;
      row.verdict_at = next.verdictAt;
      row.visited_at = next.visitedAt;
    }
    if (judgedClass !== undefined) row.judged_class = judgedClass;
    const res = await db
      .from("booth_note")
      .upsert(row, { onConflict: "user_id,booth_id" })
      .select("*")
      .single();
    return mapNote(wrote(res, "메모 저장") as Row);
  }

  async getBooth(id: string): Promise<Booth | null> {
    const db = await this.db();
    const { data } = await db
      .from("booth")
      .select(BOOTH_LIST_COLS)
      .eq("id", id)
      .maybeSingle();
    if (!data) return null;
    const booth = mapBooth(data as Row);
    const { data: enrichRow } = await db
      .from("booth_enrichment")
      .select("*")
      .eq("booth_id", id)
      .maybeSingle();
    if (enrichRow) attachEnrichment(booth, enrichRow as Row);
    return booth;
  }

  async listJudgmentsForCurve(): Promise<CurveInput[]> {
    const db = await this.db(true);
    const { data: booths, error: be } = await db
      .from("booth")
      .select("id, exhibition_id");
    if (be) throw new Error(`부스 조회 실패: ${be.message}`);
    const exOf = new Map(
      (booths ?? []).map((b) => [str((b as Row).id), str((b as Row).exhibition_id)]),
    );
    const { data, error } = await db
      .from("booth_note")
      .select("user_id, booth_id, interest, verdict, judged_class, updated_at");
    if (error) throw new Error(`판정 노트 조회 실패: ${error.message}`);
    return (data ?? [])
      .map((row) => {
        const r = row as Row;
        return {
          userId: str(r.user_id),
          exhibitionId: exOf.get(str(r.booth_id)) ?? "",
          at: str(r.updated_at),
          interest: (r.interest ?? null) as CurveInput["interest"],
          verdict: (r.verdict ?? null) as CurveInput["verdict"],
          judgedClass: (r.judged_class ?? null) as CurveInput["judgedClass"],
        };
      })
      .filter((r) => r.exhibitionId && r.userId);
  }

  async getTasteAccuracy(
    userId: string,
    exhibitionId: string,
  ): Promise<TasteAccuracy> {
    const db = await this.userDb();
    const { data: booths } = await db
      .from("booth")
      .select("id")
      .eq("exhibition_id", exhibitionId);
    const ids = (booths ?? []).map((b) => str((b as Row).id));
    if (ids.length === 0) return { judgedCount: 0, pct: null };
    const data = await inChunks<Row>(ids, "판정 노트", (slice) =>
      db
        .from("booth_note")
        .select("interest, verdict, judged_class")
        .eq("user_id", userId)
        .in("booth_id", slice),
    );
    return computeTasteAccuracy(
      data.map((r) => ({
        interest:
          (r as Row).interest == null
            ? undefined
            : (String((r as Row).interest) as BoothNote["interest"]),
        verdict:
          (r as Row).verdict == null
            ? undefined
            : (String((r as Row).verdict) as BoothNote["verdict"]),
        judgedClass:
          (r as Row).judged_class == null
            ? undefined
            : (String((r as Row).judged_class) as BoothNote["judgedClass"]),
      })),
    );
  }

  async listPendingRetro(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]> {
    const db = await this.userDb();
    const { data: booths } = await db
      .from("booth")
      .select("id, name")
      .eq("exhibition_id", exhibitionId);
    const nameById = new Map(
      (booths ?? []).map((b) => [str((b as Row).id), str((b as Row).name)]),
    );
    if (nameById.size === 0) return [];
    const data = await inChunks<Row>(
      [...nameById.keys()],
      "회고 대기 노트",
      (slice) =>
        db
          .from("booth_note")
          .select("booth_id")
          .eq("user_id", userId)
          .not("visited_at", "is", null)
          .is("verdict", null)
          .in("booth_id", slice)
          .limit(limit),
    );
    return data
      .map((r) => str(r.booth_id))
      .filter((id) => nameById.has(id))
      .map((id) => ({ boothId: id, boothName: nameById.get(id)! }))
      .slice(0, limit);
  }

  async listMustNotVisited(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]> {
    const db = await this.userDb();
    const { data: booths } = await db
      .from("booth")
      .select("id, name")
      .eq("exhibition_id", exhibitionId);
    const nameById = new Map(
      (booths ?? []).map((b) => [str((b as Row).id), str((b as Row).name)]),
    );
    if (nameById.size === 0) return [];
    const data = await inChunks<Row>(
      [...nameById.keys()],
      "꼭 갈 곳 노트",
      (slice) =>
        db
          .from("booth_note")
          .select("booth_id")
          .eq("user_id", userId)
          .eq("interest", "must")
          .is("visited_at", null)
          .in("booth_id", slice)
          .limit(limit),
    );
    return data
      .map((r) => str(r.booth_id))
      .filter((id) => nameById.has(id))
      .map((id) => ({ boothId: id, boothName: nameById.get(id)! }))
      .slice(0, limit);
  }

  async listExhibitionNotes(
    exhibitionId: string,
  ): Promise<{ boothId: string; memo: string }[]> {
    const db = await this.userDb();
    const { data: booths } = await db
      .from("booth")
      .select("id")
      .eq("exhibition_id", exhibitionId);
    const ids = (booths ?? []).map((b) => str((b as Row).id));
    if (ids.length === 0) return [];
    const data = await inChunks<Row>(ids, "행사 메모", (slice) =>
      db
        .from("booth_note")
        .select("booth_id, memo")
        .in("booth_id", slice)
        .not("memo", "is", null),
    );
    return data
      .map((r) => ({
        boothId: str(r.booth_id),
        memo: str(r.memo),
      }))
      .filter((n) => n.memo.trim());
  }

  // --- bookmarks -----------------------------------------------------------

  async listBookmarks(userId: string, opts?: AdminRead): Promise<Bookmark[]> {
    const db = await this.db(opts?.asAdmin);
    const { data } = await db
      .from("bookmark")
      .select("*")
      .eq("user_id", userId);
    return (data ?? []).map(mapBookmark);
  }

  async addBookmark(userId: string, input: BookmarkInput): Promise<Bookmark> {
    const db = await this.db();
    const { data: existing } = await db
      .from("bookmark")
      .select("*")
      .eq("user_id", userId)
      .eq("target_type", input.targetType)
      .eq("target_id", input.targetId)
      .maybeSingle();
    if (existing) return mapBookmark(existing as Row);
    const row = {
      id: uid("bm"),
      user_id: userId,
      target_type: input.targetType,
      target_id: input.targetId,
      created_at: now(),
    };
    const res = await db.from("bookmark").insert(row).select("*").single();
    return mapBookmark(wrote(res, "북마크 저장") as Row);
  }

  async removeBookmark(userId: string, input: BookmarkInput): Promise<boolean> {
    const db = await this.db();
    const { error, count } = await db
      .from("bookmark")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .eq("target_type", input.targetType)
      .eq("target_id", input.targetId);
    return !error && (count ?? 0) > 0;
  }

  // --- community -----------------------------------------------------------

  async listPosts(
    exhibitionId: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<Paginated<CommunityPost>> {
    const db = await this.db();
    const { data } = await db
      .from("community_post")
      .select("*")
      .eq("exhibition_id", exhibitionId)
      .order("created_at", { ascending: false });
    let list = (data ?? []).map(mapPost);
    // Hide posts that reached the report threshold (deduped per session by the
    // table's unique constraint, so a row count == distinct reporters).
    if (list.length) {
      const { data: reps } = await db
        .from("community_report")
        .select("post_id")
        .in(
          "post_id",
          list.map((p) => p.id),
        );
      const count = new Map<string, number>();
      for (const r of reps ?? []) {
        const pid = (r as Row).post_id as string;
        count.set(pid, (count.get(pid) ?? 0) + 1);
      }
      list = list.filter((p) => (count.get(p.id) ?? 0) < REPORT_HIDE_THRESHOLD);
    }
    return paginate(list, opts?.cursor, opts?.limit);
  }

  async createPost(
    userId: string,
    exhibitionId: string,
    input: CommunityPostInput,
  ): Promise<CommunityPost> {
    const db = await this.db();
    const row = {
      id: uid("cp"),
      exhibition_id: exhibitionId,
      user_id: userId,
      author_name: input.authorName,
      body: input.body,
      booth_id: input.boothId ?? null,
      media_url: input.mediaUrl ?? null,
      media_type: input.mediaType ?? null,
      media_public_id: input.mediaPublicId ?? null,
      created_at: now(),
    };
    const res = await db
      .from("community_post")
      .insert(row)
      .select("*")
      .single();
    return mapPost(wrote(res, "글 작성") as Row);
  }

  async getPost(id: string): Promise<CommunityPost | null> {
    const db = await this.db();
    const { data } = await db
      .from("community_post")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return data ? mapPost(data as Row) : null;
  }

  async deletePost(id: string, userId: string): Promise<DeletePostResult> {
    const db = await this.db();
    const res = await db
      .from("community_post")
      .delete()
      .eq("id", id)
      .eq("user_id", userId)
      .select("media_public_id, media_type");
    const row = maybeWrote(res, "글 삭제")?.[0];
    if (!row) return { deleted: false };
    return {
      deleted: true,
      mediaPublicId:
        row.media_public_id == null ? undefined : String(row.media_public_id),
      mediaType:
        row.media_type === "video"
          ? "video"
          : row.media_type === "image"
            ? "image"
            : undefined,
    };
  }

  async reportPost(
    postId: string,
    sessionId: string,
    reason?: string,
  ): Promise<ReportResult> {
    const db = await this.db();
    const { data: post } = await db
      .from("community_post")
      .select("id")
      .eq("id", postId)
      .maybeSingle();
    if (!post) return { ok: false, already: false };
    const { error } = await db.from("community_report").insert({
      id: uid("rep"),
      post_id: postId,
      session_id: sessionId,
      reason: reason ?? null,
      created_at: now(),
    });
    // 23505 = unique_violation → this session already reported the post.
    if (error) {
      if (error.code === "23505") return { ok: true, already: true };
      throw error;
    }
    return { ok: true, already: false };
  }

  // --- analytics -----------------------------------------------------------

  // 설문은 방문객 키(anon)로 읽고 쓸 수 없다(0060 RLS) — 라우트가 입력을 검증한 뒤
  // 서비스 롤로만 쓴다. 응답 목록은 관리자 화면만 읽는다.
  async upsertSurveyResponse(input: {
    surveyId: string;
    respondentId: string;
    answers: Record<string, string | string[]>;
    comment?: string | null;
    durationMs?: number | null;
  }): Promise<SurveyResponse> {
    const db = await this.db(true);
    const res = await db
      .from("survey_response")
      .upsert(
        {
          survey_id: input.surveyId,
          respondent_id: input.respondentId,
          answers: input.answers,
          comment: input.comment ?? null,
          duration_ms: input.durationMs ?? null,
          updated_at: now(),
        },
        { onConflict: "survey_id,respondent_id" },
      )
      .select()
      .single();
    return toSurveyResponse(wrote(res, "설문 응답 저장") as Row);
  }

  async listSurveyResponses(surveyId: string): Promise<SurveyResponse[]> {
    const db = await this.db(true);
    const rows = await readAll<Row>(
      (from, to) =>
        db
          .from("survey_response")
          .select("*")
          .eq("survey_id", surveyId)
          .order("updated_at", { ascending: false })
          .range(from, to),
      "설문 응답",
    );
    return rows.map(toSurveyResponse);
  }

  async insertVocFeedback(row: NewVocFeedback): Promise<"saved" | "not-ready"> {
    const db = await this.db(true);
    const res = await db
      .from("voc_feedback")
      .insert({
        source: "app",
        entry: row.entry,
        platform: row.platform,
        app_version: row.appVersion ?? null,
        exhibition_slug: row.exhibitionSlug ?? null,
        screen: row.screen ?? null,
        user_id: row.userId ?? null,
        device_id: row.deviceId ?? null,
        text: row.text,
      })
      .select("id")
      .single();
    if (isMissingTable(res.error)) return "not-ready";
    // 실패 문구에 원문이 실리지 않게 PostgREST 메시지만 남긴다(입력 값은 메시지에 넣지 않는다).
    wrote(res, "VOC 의견 저장");
    return "saved";
  }

  async listVocFeedback(opts: { limit: number }): Promise<VocFeedback[] | "not-ready"> {
    const db = await this.db(true);
    const read = (skipRemoved: boolean) => {
      const q = db.from("voc_feedback").select("*");
      return (skipRemoved ? q.is("removed_at", null) : q).order("created_at", { ascending: false }).limit(opts.limit);
    };
    let { data, error } = await read(true);
    // 0098 적용 전이면 removed_at 칸이 없다 — 뺀 줄도 없으니 거르지 않고 읽는다.
    if (isMissingColumn(error)) ({ data, error } = await read(false));
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`VOC 의견 조회 실패: ${error.message}`);
    return (data ?? []).map((r) => toVocFeedback(r as Row));
  }

  async getVocFeedback(id: string): Promise<VocFeedback | null | "not-ready"> {
    if (!isUuid(id)) return null;
    const db = await this.db(true);
    const { data, error } = await db.from("voc_feedback").select("*").eq("id", id).maybeSingle();
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`VOC 의견 읽기 실패: ${error.message}`);
    return data ? toVocFeedback(data as Row) : null;
  }

  async listVocForTopic(limit: number): Promise<VocFeedback[] | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db
      .from("voc_feedback")
      .select("*")
      .is("topic_checked_at", null)
      .is("removed_at", null)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (isMissingTable(error) || isMissingColumn(error)) return "not-ready";
    if (error) throw new Error(`주제 붙일 VOC 읽기 실패: ${error.message}`);
    return (data ?? []).map((r) => toVocFeedback(r as Row));
  }

  async setVocTopic(id: string, topic: string | null): Promise<void> {
    const db = await this.db(true);
    const at = new Date().toISOString();
    if (topic) {
      // 빈칸 채우기: tags가 비어 있을 때만 넣는다(조건은 DB가 본다). 사람이 붙인 주제는 덮지 않는다.
      const res = await db.from("voc_feedback").update({ tags: [topic], topic_checked_at: at }).eq("id", id).eq("tags", "{}").select("id");
      const rows = wrote(res, "VOC 주제 붙이기") as unknown[];
      if (rows.length > 0) return;
    }
    const res = await db.from("voc_feedback").update({ topic_checked_at: at }).eq("id", id).select("id");
    wrote(res, "VOC 주제 읽음 표시");
  }

  async removeVocItem(id: string, by: string): Promise<VocFeedback | null | "not-ready"> {
    if (!isUuid(id)) return null;
    const db = await this.db(true);
    const res = await db
      .from("voc_feedback")
      .update({ removed_at: new Date().toISOString(), removed_by: by })
      .eq("id", id)
      .select()
      .maybeSingle();
    if (isMissingTable(res.error) || isMissingColumn(res.error)) return "not-ready";
    const row = maybeWrote(res, "VOC에서 빼기");
    return row ? toVocFeedback(row as Row) : null;
  }

  async saveVocMail(m: NewVocMail): Promise<"saved" | "duplicate" | "not-ready"> {
    const db = await this.db(true);
    const res = await db
      .from("voc_mail")
      .insert({ sender: m.sender, subject: m.subject, body: m.body, channel: m.channel, ts: m.ts })
      .select("id")
      .single();
    if (isMissingTable(res.error)) return "not-ready";
    if (res.error?.code === "23505") return "duplicate";
    wrote(res, "방문객 메일 후보 저장");
    return "saved";
  }

  async listUncheckedVocMail(limit: number): Promise<VocMail[] | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db
      .from("voc_mail")
      .select("*")
      .is("ai_checked_at", null)
      .order("received_at", { ascending: true })
      .limit(limit);
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`방문객 메일 후보 읽기 실패: ${error.message}`);
    return (data ?? []).map((r) => toVocMail(r as Row));
  }

  async setVocMailVerdict(id: string, verdict: "visitor" | "brand" | "other"): Promise<void> {
    const db = await this.db(true);
    const res = await db
      .from("voc_mail")
      .update({ ai_verdict: verdict, ai_checked_at: new Date().toISOString() })
      .eq("id", id)
      .select("id");
    wrote(res, "방문객 메일 AI 결과 저장");
  }

  async linkVocMailToVoc(id: string, vocFeedbackId: string): Promise<void> {
    const db = await this.db(true);
    const res = await db.from("voc_mail").update({ voc_feedback_id: vocFeedbackId }).eq("id", id).select("id");
    wrote(res, "방문객 메일 VOC 잇기");
  }

  async deleteStaleVocMail(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db
      .from("voc_mail")
      .select("id")
      .is("voc_feedback_id", null)
      .lt("received_at", beforeIso)
      .order("received_at", { ascending: true })
      .limit(opts.limit);
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`지울 메일 후보 읽기 실패: ${error.message}`);
    const ids = (data ?? []).map((r) => String((r as Row).id));
    if (!opts.apply || ids.length === 0) return { matched: ids.length, deleted: 0 };
    let deleted = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const res = await db.from("voc_mail").delete().in("id", ids.slice(i, i + 200)).is("voc_feedback_id", null).select("id");
      deleted += (wrote(res, "메일 후보 지우기") as unknown[]).length;
    }
    return { matched: ids.length, deleted };
  }

  async unlinkVocMail(mailId: string): Promise<void> {
    if (!isUuid(mailId)) return;
    const db = await this.db(true);
    const res = await db.from("voc_mail").update({ voc_feedback_id: null }).eq("id", mailId).select("id");
    if (isMissingTable(res.error)) return;
    maybeWrote(res, "방문객 메일 VOC 잇기 풀기");
  }

  async deleteStaleRemovedVoc(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db
      .from("voc_feedback")
      .select("id")
      .neq("source", "app")
      .not("removed_at", "is", null)
      .lt("removed_at", beforeIso)
      .order("removed_at", { ascending: true })
      .limit(opts.limit);
    if (isMissingTable(error) || isMissingColumn(error)) return "not-ready";
    if (error) throw new Error(`지울 뺀 VOC 읽기 실패: ${error.message}`);
    const ids = (data ?? []).map((r) => String((r as Row).id));
    if (!opts.apply || ids.length === 0) return { matched: ids.length, deleted: 0 };
    let deleted = 0;
    for (let i = 0; i < ids.length; i += 200) {
      // 조건을 다시 건다: 그 사이 되살린 줄(removed_at이 비워짐)은 지우지 않는다.
      const res = await db
        .from("voc_feedback")
        .delete()
        .in("id", ids.slice(i, i + 200))
        .neq("source", "app")
        .lt("removed_at", beforeIso)
        .select("id");
      deleted += (wrote(res, "뺀 VOC 지우기") as unknown[]).length;
    }
    return { matched: ids.length, deleted };
  }

  async unlinkIgComment(commentId: string): Promise<void> {
    const db = await this.db(true);
    const res = await db.from("ig_comment").update({ voc_feedback_id: null, picked_by: null }).eq("comment_id", commentId).select("comment_id");
    wrote(res, "인스타 댓글 VOC 잇기 풀기");
  }

  async setVocFeedbackStatus(id: string, status: VocStatus): Promise<VocFeedback | null | "not-ready"> {
    if (!isUuid(id)) return null;
    const db = await this.db(true);
    const res = await db.from("voc_feedback").update({ status }).eq("id", id).select().maybeSingle();
    if (isMissingTable(res.error)) return "not-ready";
    const row = maybeWrote(res, "VOC 의견 상태 바꾸기");
    return row ? toVocFeedback(row as Row) : null;
  }

  async addVocItem(row: NewVocItem): Promise<{ feedback: VocFeedback; created: boolean } | "not-ready"> {
    const db = await this.db(true);
    const res = await db
      .from("voc_feedback")
      .insert({
        source: row.source,
        text: row.text,
        source_ref: row.sourceRef,
        added_by: row.addedBy,
        author: row.author ?? null,
        exhibition_slug: row.exhibitionSlug ?? null,
      })
      .select()
      .single();
    if (isMissingTable(res.error) || isMissingColumn(res.error)) return "not-ready";
    if (res.error?.code === "23505") {
      // 같은 출처, 같은 id가 이미 있다(웹훅 재전송, 워커 두 번 돌기).
      const { data, error } = await db
        .from("voc_feedback")
        .select("*")
        .eq("source", row.source)
        .eq("source_ref", row.sourceRef)
        .maybeSingle();
      if (error) throw new Error(`VOC 같은 줄 읽기 실패: ${error.message}`);
      if (!data) throw new Error("VOC 같은 줄이 있다는데 읽히지 않아요");
      const existing = toVocFeedback(data as Row);
      if (existing.removedAt) {
        // 뺐던 줄을 사람이 다시 올리면 되살린다(AI는 이미 읽은 것을 다시 옮기지 않는다).
        const back = await db.from("voc_feedback").update({ removed_at: null, removed_by: null }).eq("id", existing.id).select().single();
        return { feedback: toVocFeedback(wrote(back, "VOC 되살리기") as Row), created: false };
      }
      return { feedback: existing, created: false };
    }
    // 실패 문구에 원문이 실리지 않게 PostgREST 메시지만 남긴다.
    const data = wrote(res, "VOC 옮기기");
    return { feedback: toVocFeedback(data as Row), created: true };
  }

  async saveIgComment(c: NewIgComment): Promise<"saved" | "duplicate" | "not-ready"> {
    const db = await this.db(true);
    const res = await db
      .from("ig_comment")
      .insert({
        comment_id: c.commentId,
        media_id: c.mediaId ?? null,
        parent_id: c.parentId ?? null,
        from_id: c.fromId ?? null,
        from_username: c.fromUsername ?? null,
        text: c.text,
      })
      .select("comment_id")
      .single();
    if (isMissingTable(res.error)) return "not-ready";
    if (res.error?.code === "23505") return "duplicate";
    wrote(res, "인스타 댓글 저장");
    return "saved";
  }

  async getIgComment(commentId: string): Promise<IgComment | null | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db.from("ig_comment").select("*").eq("comment_id", commentId).maybeSingle();
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`인스타 댓글 읽기 실패: ${error.message}`);
    return data ? toIgComment(data as Row) : null;
  }

  async listIgComments(opts: { filter: "unchecked" | "not-in-voc"; limit: number }): Promise<IgComment[] | "not-ready"> {
    const db = await this.db(true);
    const q = db.from("ig_comment").select("*");
    const { data, error } =
      opts.filter === "unchecked"
        ? await q.is("ai_checked_at", null).order("received_at", { ascending: true }).limit(opts.limit)
        : await q.is("voc_feedback_id", null).order("received_at", { ascending: false }).limit(opts.limit);
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`인스타 댓글 목록 읽기 실패: ${error.message}`);
    return (data ?? []).map((r) => toIgComment(r as Row));
  }

  async setIgCommentVerdict(commentId: string, v: { verdict: "voc" | "skip"; reason: string | null }): Promise<void> {
    const db = await this.db(true);
    const res = await db
      .from("ig_comment")
      .update({ ai_verdict: v.verdict, ai_reason: v.reason, ai_checked_at: new Date().toISOString() })
      .eq("comment_id", commentId)
      .select("comment_id");
    wrote(res, "인스타 댓글 AI 결과 저장");
  }

  async linkIgCommentToVoc(commentId: string, vocFeedbackId: string, pickedBy: string): Promise<void> {
    const db = await this.db(true);
    const res = await db
      .from("ig_comment")
      .update({ voc_feedback_id: vocFeedbackId, picked_by: pickedBy })
      .eq("comment_id", commentId)
      .select("comment_id");
    wrote(res, "인스타 댓글 VOC 잇기");
  }

  async deleteStaleIgComments(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const db = await this.db(true);
    const { data, error } = await db
      .from("ig_comment")
      .select("comment_id")
      .is("voc_feedback_id", null)
      .lt("received_at", beforeIso)
      .order("received_at", { ascending: true })
      .limit(opts.limit);
    if (isMissingTable(error)) return "not-ready";
    if (error) throw new Error(`지울 인스타 댓글 읽기 실패: ${error.message}`);
    const ids = (data ?? []).map((r) => String((r as Row).comment_id));
    if (!opts.apply || ids.length === 0) return { matched: ids.length, deleted: 0 };
    let deleted = 0;
    for (let i = 0; i < ids.length; i += 200) {
      // 지우는 사이 VOC로 올라간 댓글은 남긴다(voc_feedback_id is null을 다시 건다).
      const res = await db
        .from("ig_comment")
        .delete()
        .in("comment_id", ids.slice(i, i + 200))
        .is("voc_feedback_id", null)
        .select("comment_id");
      const rows = wrote(res, "인스타 댓글 지우기");
      deleted += (rows as unknown[]).length;
    }
    return { matched: ids.length, deleted };
  }

  async recordAnalytics(
    sessionId: string,
    exhibitionId: string,
    input: AnalyticsEventInput,
    userId?: string | null,
  ): Promise<void> {
    const db = await this.db();
    const res = await db.from("analytics_event").insert({
      id: uid("an"),
      session_id: sessionId,
      user_id: userId ?? null,
      exhibition_id: exhibitionId,
      type: input.type,
      booth_id: input.boothId ?? null,
      x: input.x ?? null,
      y: input.y ?? null,
      meta: input.meta ?? null,
      created_at: now(),
    });
    loggedWrite(res, "분석 이벤트 적재");
  }

  async recordAppEvents(rows: AppEventRow[]): Promise<void> {
    if (rows.length === 0) return;
    // 서비스 롤로 쓴다 — analytics_event엔 select 정책이 없고, 중복 무시(on conflict
    // do nothing)는 RLS 아래서 기대대로 안 돌 수 있다. 신원은 라우트가 이미 정했다.
    const db = createServiceClient();
    const res = await db.from("analytics_event").upsert(
      rows.map((r) => ({
        id: uid("an"),
        session_id: null,
        user_id: r.userId,
        exhibition_id: r.exhibitionId,
        type: "app",
        booth_id: r.boothId,
        meta: r.props,
        created_at: now(),
        name: r.name,
        platform: r.platform,
        app_version: r.appVersion ?? null,
        anon_id: r.anonId,
        app_session_id: r.appSessionId ?? null,
        screen_id: r.screenId ?? null,
        client_ts: r.clientTs,
        event_id: r.eventId,
      })),
      { onConflict: "event_id", ignoreDuplicates: true },
    );
    loggedWrite(res, "앱 이벤트 적재");
  }

  async listAppEventsSince(sinceIso: string, limit: number): Promise<AppEventBrief[]> {
    // 쓰기와 같은 서비스 롤로 읽는다 — analytics_event엔 select 정책이 없다.
    const db = createServiceClient();
    const { data, error } = await db
      .from("analytics_event")
      .select("name, platform, anon_id, app_version, created_at")
      .eq("type", "app")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(`앱 이벤트 읽기 실패: ${error.message}`);
    return (data ?? []).map((r) => ({
      name: (r.name as string | null) ?? "",
      platform: (r.platform as string | null) ?? "",
      anonId: (r.anon_id as string | null) ?? null,
      appVersion: (r.app_version as string | null) ?? null,
      createdAt: r.created_at as string,
    }));
  }

  async listAppEventStats(fromIso: string, toIso: string, opts?: { exhibitionId?: string }): Promise<AppEventStat[]> {
    // 읽기만. analytics_event엔 select 정책이 없어 서비스 롤로 읽는다(listAppEventsSince와 같다).
    // 속성(meta)은 통째로 받지 않고 undo 하나만 꺼낸다. 1천 행씩 끝까지 읽는다(readAll).
    const db = createServiceClient();
    const rows = await readAll<Row>((a, b) => {
      let q = db
        .from("analytics_event")
        .select("id, name, platform, anon_id, user_id, exhibition_id, booth_id, undo:meta->undo, load_ok:meta->ok, app_version, created_at")
        .eq("type", "app")
        .gte("created_at", fromIso)
        .lt("created_at", toIso);
      if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
      return q.order("created_at").order("id").range(a, b);
    }, "앱 이벤트(지표)");
    return rows.map((r) => ({
      name: (r.name as string | null) ?? "",
      platform: (r.platform as string | null) ?? "",
      anonId: (r.anon_id as string | null) ?? null,
      userId: (r.user_id as string | null) ?? null,
      exhibitionId: (r.exhibition_id as string | null) ?? null,
      boothId: (r.booth_id as string | null) ?? null,
      undo: r.undo === true,
      loadOk: typeof r.load_ok === "boolean" ? r.load_ok : null,
      appVersion: (r.app_version as string | null) ?? null,
      createdAt: r.created_at as string,
    }));
  }

  async listAccountsCreated(fromIso: string, toIso: string): Promise<NewAccount[]> {
    // app_user는 0041 이후 RLS라 서비스 롤로 읽는다. 닉네임과 이메일은 가져오지 않는다.
    const db = createServiceClient();
    const rows = await readAll<Row>(
      (a, b) =>
        db
          .from("app_user")
          .select("id, provider, created_at")
          .gte("created_at", fromIso)
          .lt("created_at", toIso)
          .order("created_at")
          .order("id")
          .range(a, b),
      "새 계정(지표)",
    );
    return rows.map((r) => ({ id: str(r.id), provider: optStr(r.provider) ?? null, createdAt: str(r.created_at) }));
  }

  async _allAnalytics(exhibitionId: string): Promise<AnalyticsEvent[]> {
    const db = await this.db(true);
    const { data } = await db
      .from("analytics_event")
      .select("*")
      .eq("exhibition_id", exhibitionId)
      .order("created_at", { ascending: false })
      .limit(2000);
    return (data ?? []).map(mapAnalytics);
  }

  async logAiQuery(
    sessionId: string,
    exhibitionId: string,
    input: { text: string; keywords: string[] },
  ): Promise<void> {
    const db = await this.db();
    const res = await db.from("ai_query_log").insert({
      id: uid("aq"),
      session_id: sessionId,
      exhibition_id: exhibitionId,
      text: input.text,
      keywords: input.keywords,
      created_at: now(),
    });
    loggedWrite(res, "AI 쿼리 로그 적재");
  }

  async topQueryKeywords(
    exhibitionId: string,
    limit = 12,
  ): Promise<{ keyword: string; count: number }[]> {
    const db = await this.db();
    // 최근 쿼리의 키워드를 가져와 앱에서 빈도 집계(스키마 단순 유지).
    const { data } = await db
      .from("ai_query_log")
      .select("keywords")
      .eq("exhibition_id", exhibitionId)
      .order("created_at", { ascending: false })
      .limit(500);
    const counts = new Map<string, number>();
    for (const row of data ?? []) {
      const kws = Array.isArray((row as { keywords?: unknown }).keywords)
        ? ((row as { keywords: unknown[] }).keywords as unknown[])
        : [];
      for (const k of kws) {
        const key = typeof k === "string" ? k.trim() : "";
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([keyword, count]) => ({ keyword, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  // --- 오류/이슈 로그 --------------------------------------------------------

  async logIssue(input: {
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
  }): Promise<void> {
    // 로깅 자체가 실패해도 원래 요청·화면엔 절대 영향을 주면 안 된다 — service-role
    // 키가 없는 환경(로컬 개발 등)에서도 조용히 넘어간다.
    try {
      const db = createServiceClient();
      const res = await db.from("issue_log").insert({
        id: uid("issue"),
        source: input.source,
        message: input.message,
        stack: input.stack ?? null,
        path: input.path ?? null,
        digest: input.digest ?? null,
        user_id: input.userId ?? null,
        session_id: input.sessionId ?? null,
        context: input.context ?? null,
        device: input.device ?? null,
        country: input.country ?? null,
        city: input.city ?? null,
        created_at: now(),
      });
      loggedWrite(res, "이슈 로그 적재");
    } catch (e) {
      console.error("[repo] 이슈 로그 적재 실패:", e);
    }
  }

  async listIssues(opts?: {
    source?: "server" | "client";
    limit?: number;
    sinceDays?: number;
  }): Promise<IssueLog[]> {
    const db = createServiceClient();
    let q = db
      .from("issue_log")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(opts?.limit ?? 100);
    if (opts?.source) q = q.eq("source", opts.source);
    if (opts?.sinceDays) {
      const cutoff = new Date(
        Date.now() - opts.sinceDays * 24 * 60 * 60 * 1000,
      ).toISOString();
      q = q.gte("created_at", cutoff);
    }
    const { data } = await q;
    return (data ?? []).map((r) => mapIssueLog(r as Row));
  }

  async deleteOldIssues(olderThanDays: number): Promise<number> {
    const db = createServiceClient();
    const cutoff = new Date(
      Date.now() - olderThanDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    // 쓰기 게이트를 반드시 통과시킨다 — error를 안 보면 실패가 "0건 삭제"(성공)로
    // 위장돼 admin이 정리됐다고 착각한다.
    const res = await db
      .from("issue_log")
      .delete()
      .lt("created_at", cutoff)
      .select("id");
    const rows = maybeWrote(res, "이슈 로그 정리");
    return rows?.length ?? 0;
  }

  async appendUserSignal(
    sig: Omit<UserSignal, "id" | "createdAt">,
  ): Promise<void> {
    const db = await this.userDb();
    const res = await db.from("user_signal_log").insert({
      id: uid("sig"),
      user_id: sig.userId,
      exhibition_id: sig.exhibitionId,
      kind: sig.kind,
      booth_id: sig.boothId ?? null,
      booth_code: sig.boothCode ?? null,
      slugs: sig.slugs,
      created_at: now(),
    });
    maybeWrote(res, "사용자 신호 적재");
  }

  async listUserSignals(
    userId: string,
    opts?: { exhibitionId?: string; limit?: number } & AdminRead,
  ): Promise<UserSignal[]> {
    const db = await this.userDb(opts?.asAdmin);
    let q = db
      .from("user_signal_log")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (opts?.exhibitionId) q = q.eq("exhibition_id", opts.exhibitionId);
    if (opts?.limit) q = q.limit(opts.limit);
    const { data } = await q;
    return (data ?? []).map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        exhibitionId: String(r.exhibition_id),
        kind: String(r.kind) as SignalKind,
        boothId: r.booth_id == null ? undefined : String(r.booth_id),
        boothCode: r.booth_code == null ? undefined : String(r.booth_code),
        slugs: strArr(r.slugs),
        createdAt: String(r.created_at),
      };
    });
  }

  async listExhibitionSignals(
    exhibitionId: string,
    opts?: { limit?: number },
  ): Promise<UserSignal[]> {
    const db = await this.db(true);
    let q = db
      .from("user_signal_log")
      .select("*")
      .eq("exhibition_id", exhibitionId)
      .order("created_at", { ascending: false });
    if (opts?.limit) q = q.limit(opts.limit);
    const { data } = await q;
    return (data ?? []).map((row) => {
      const r = row as Row;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        exhibitionId: String(r.exhibition_id),
        kind: String(r.kind) as SignalKind,
        boothId: r.booth_id == null ? undefined : String(r.booth_id),
        boothCode: r.booth_code == null ? undefined : String(r.booth_code),
        slugs: strArr(r.slugs),
        createdAt: String(r.created_at),
      };
    });
  }

  async getUserBrain(
    userId: string,
    opts?: AdminRead,
  ): Promise<UserBrain | null> {
    const db = await this.userDb(opts?.asAdmin);
    const { data } = await db
      .from("user_brain")
      .select("data")
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return null;
    const raw = (data as Row).data;
    return raw ? (raw as UserBrain) : null;
  }

  async saveUserBrain(brain: UserBrain): Promise<void> {
    const db = await this.userDb();
    const res = await db.from("user_brain").upsert({
      user_id: brain.userId,
      data: brain,
      updated_at: now(),
    });
    maybeWrote(res, "브레인 저장");
  }

  async listUserBrains(): Promise<UserBrain[]> {
    // 브레인은 사용자당 한 행이고 크로스-전시(L4)라 전시로 못 좁힌다 — 전 스캔은
    // listReflectedUserIds와 같은 관례. 운영 콘솔 전용이므로 service로 읽는다.
    const db = await this.db(true);
    const { data } = await db.from("user_brain").select("data");
    return (data ?? [])
      .map((row) => (row as Row).data)
      .filter((raw): raw is UserBrain => raw != null) as UserBrain[];
  }

  async listReflectedUserIds(exhibitionId: string): Promise<string[]> {
    const db = await this.db(true);
    // user_brain은 사용자당 한 행, visits는 JSONB 배열이라 DB 단에서 정확히
    // 못 걸러 전부 읽어 앱에서 거른다(다른 analytics 메서드들과 같은 전 스캔
    // 관례 — admin-analytics-pm-layer §1의 집계 성능 항목은 구조적 해결로 미뤄둠).
    // visits 하위 경로만 뽑아 나머지 브레인 페이로드(관심사·전체 요약)는 안 읽는다.
    const { data } = await db
      .from("user_brain")
      .select("user_id, data->visits");
    const ids: string[] = [];
    for (const row of (data ?? []) as Row[]) {
      const visits = row.visits as VisitDigest[] | null;
      if (visits?.some((v) => v.exhibitionId === exhibitionId)) {
        ids.push(str(row.user_id));
      }
    }
    return ids;
  }

  async analyticsHeatmap(
    exhibitionId: string,
  ): Promise<{ x: number; y: number; weight: number }[]> {
    const booths = await this.listBoothsByExhibitionId(exhibitionId);
    const base = booths.map((b) => ({
      x: b.x,
      y: b.y,
      weight: b.popularity / 100,
    }));
    const an = await this._allAnalytics(exhibitionId);
    const live = an
      .filter((a) => a.x != null && a.y != null)
      .map((a) => ({ x: a.x!, y: a.y!, weight: 0.5 }));
    return [...base, ...live];
  }

  async analyticsPopular(
    exhibitionId: string,
    limit = 10,
  ): Promise<
    { boothId: string; name: string; views: number; arrivals: number }[]
  > {
    // 정적 popularity 가산을 뺐다 — 실제 조회가 없으면 정직하게 0으로 보인다.
    const booths = await this.listBoothsByExhibitionId(exhibitionId);
    const an = await this._allAnalytics(exhibitionId);
    return booths
      .map((b) => {
        const views = an.filter(
          (a) => a.boothId === b.id && a.type === "view",
        ).length;
        const arrivals = an.filter(
          (a) => a.boothId === b.id && a.type === "booth_arrive",
        ).length;
        return { boothId: b.id, name: b.name, views, arrivals };
      })
      .sort((a, b) => b.views - a.views)
      .slice(0, limit);
  }

  async analyticsFlow(
    exhibitionId: string,
  ): Promise<{ from: string; to: string; count: number }[]> {
    return computeFlowEdges(await this._allAnalytics(exhibitionId));
  }

  async analyticsConversion(
    exhibitionId: string,
  ): Promise<{ stage: string; count: number; rate: number }[]> {
    // 죽은 소스(user_preference 전역 카운트 — 전시 필터도 없었다·route_plan)를
    // 읽던 걸 실제 여정 퍼널로 교체한다.
    const signals = await this.listExhibitionSignals(exhibitionId);
    const reflected = await this.listReflectedUserIds(exhibitionId);
    return computeJourneyFunnel(signals, new Set(reflected));
  }
}

/** created_at은 넣지 않는다 — upsert가 기존 행의 생성 시각을 덮지 않게(새 행이면 DB 기본값). */
function profileFieldRow(
  f: Pick<ProfileField, "id" | "field" | "value" | "sources" | "status" | "verifiedAt" | "actor">,
  subject: ProfileSubject,
): Row {
  return {
    id: f.id,
    exhibitor_id: "exhibitorId" in subject ? subject.exhibitorId : null,
    participant_id: "participantId" in subject ? subject.participantId : null,
    field: f.field,
    value: f.value,
    sources: f.sources,
    status: f.status,
    verified_at: f.verifiedAt,
    actor: f.actor,
  };
}

function mapProfileField(r: Row): ProfileField {
  return {
    id: str(r.id),
    exhibitorId: optStr(r.exhibitor_id) ?? null,
    participantId: optStr(r.participant_id) ?? null,
    field: str(r.field),
    value: r.value,
    sources: Array.isArray(r.sources) ? (r.sources as unknown[]).map(String) : [],
    status: str(r.status) as ProfileField["status"],
    verifiedAt: str(r.verified_at),
    actor: optStr(r.actor) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function brandContactRow(c: BrandContact): Row {
  return {
    booth_id: c.boothId,
    exhibition_id: c.exhibitionId,
    status: c.status,
    channel: c.channel,
    handle: c.handle,
    sent_at: c.sentAt,
    reply: c.reply,
    allowed_use: c.allowedUse,
    photo_source: c.photoSource,
    text_source: c.textSource,
    notes: c.notes,
    checklist: c.checklist,
    updated_by: c.updatedBy,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  };
}

function mapBrandContact(r: Row): BrandContact {
  return {
    boothId: str(r.booth_id),
    exhibitionId: str(r.exhibition_id),
    status: str(r.status) as BrandContact["status"],
    channel: (optStr(r.channel) ?? null) as BrandContact["channel"],
    handle: optStr(r.handle) ?? null,
    sentAt: optStr(r.sent_at) ?? null,
    reply: optStr(r.reply) ?? null,
    allowedUse: Array.isArray(r.allowed_use) ? (r.allowed_use as unknown[]).map(String) : [],
    photoSource: optStr(r.photo_source) ?? null,
    textSource: optStr(r.text_source) ?? null,
    notes: optStr(r.notes) ?? null,
    checklist:
      r.checklist && typeof r.checklist === "object" && !Array.isArray(r.checklist)
        ? (r.checklist as Record<string, string>)
        : {},
    updatedBy: optStr(r.updated_by) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

/** 목표 모양 테이블이 있다고 확인했나(프로세스 단위). 한 번 true면 그대로 둔다. */
let participantOutreachReady = false;

function mapPermission(r: Row): ParticipantPermission {
  return {
    participantId: str(r.participant_id),
    exhibitionId: str(r.exhibition_id),
    status: str(r.status) as ParticipantPermission["status"],
    sentAt: optStr(r.sent_at) ?? null,
    reply: optStr(r.reply) ?? null,
    allowedUse: Array.isArray(r.allowed_use) ? (r.allowed_use as unknown[]).map(String) : [],
    photoSource: optStr(r.photo_source) ?? null,
    textSource: optStr(r.text_source) ?? null,
    notes: optStr(r.notes) ?? null,
    checklist:
      r.checklist && typeof r.checklist === "object" && !Array.isArray(r.checklist)
        ? (r.checklist as Record<string, string>)
        : {},
    updatedBy: optStr(r.updated_by) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapOutreach(r: Row): BrandOutreach {
  return {
    exhibitorId: str(r.exhibitor_id),
    channel: (optStr(r.channel) ?? null) as BrandOutreach["channel"],
    handle: optStr(r.handle) ?? null,
    doNotContact: r.do_not_contact === true,
    notes: optStr(r.notes) ?? null,
    updatedBy: optStr(r.updated_by) ?? null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function mapOutreachLog(r: Row): BrandOutreachLog {
  return {
    id: str(r.id),
    exhibitorId: str(r.exhibitor_id),
    participantId: optStr(r.participant_id) ?? null,
    direction: str(r.direction) as BrandOutreachLog["direction"],
    kind: str(r.kind) as BrandOutreachLog["kind"],
    channel: (optStr(r.channel) ?? null) as BrandOutreachLog["channel"],
    summary: str(r.summary),
    actor: optStr(r.actor) ?? null,
    occurredAt: str(r.occurred_at),
    createdAt: str(r.created_at),
  };
}

function mapBrandContactLog(r: Row): BrandContactLog {
  return {
    id: str(r.id),
    boothId: str(r.booth_id),
    direction: str(r.direction) as BrandContactLog["direction"],
    kind: str(r.kind) as BrandContactLog["kind"],
    channel: (optStr(r.channel) ?? null) as BrandContactLog["channel"],
    summary: str(r.summary),
    actor: optStr(r.actor) ?? null,
    occurredAt: str(r.occurred_at),
    createdAt: str(r.created_at),
  };
}

function mapLinkCandidate(r: Row): ExhibitorLinkCandidate {
  return {
    id: str(r.id),
    boothId: optStr(r.booth_id) ?? null,
    participantId: optStr(r.participant_id) ?? null,
    exhibitorId: str(r.exhibitor_id),
    reason: str(r.reason),
    status: str(r.status) as ExhibitorLinkCandidate["status"],
    reviewedAt: optStr(r.reviewed_at),
    reviewedBy: optStr(r.reviewed_by) ?? null,
    createdAt: str(r.created_at),
  };
}
