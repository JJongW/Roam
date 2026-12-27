import { uid, shortId } from "@/lib/utils";
import { buildReviewQueue, checkReplacement, collectTagPaths, planAddBrandTag, planVerdict, searchTaxonomy, type TaxonomySearchOpts } from "@/lib/tags/review";
import type { PrimaryBrandLink, TagCandidateResult, TagVerdictResult } from "@/lib/repositories/types";
import type { ExhibitorPlan, Ref } from "@/lib/exhibitor/plan";
import { moveChangeEntries, type MovePlan } from "@/lib/exhibitor/move";
import { exhibitionIdFor } from "@/lib/exhibition/id";
import { isBoothPlaced } from "@/lib/exhibition/openable";
import { isExhibitionPublished } from "@/lib/exhibition/publish";
import type { AuditContext, ChangeEntry } from "@/lib/audit/diff";
import { diffFields } from "@/lib/audit/diff";
import { AUDIT_SPECS } from "@/lib/audit/entities";
import type { CurveInput } from "@/lib/memory/learning-curve";
import { REPORT_HIDE_THRESHOLD } from "@/lib/constants";
import { freshSeed } from "@/lib/mock/seed";
import { compareCardNewsBrands } from "@/lib/card-news/model";
import {
  sifExhibition,
  sifHalls,
  sifCategories,
  sifBooths,
} from "@/lib/mock/seed-sif";
import {
  haExhibition,
  haHalls,
  haCategories,
  haBooths,
} from "@/lib/mock/seed-house-archive";
import {
  mlmExhibition,
  mlmHalls,
  mlmCategories,
  mlmBooths,
} from "@/lib/mock/seed-magok";
import { computeTasteAccuracy, type TasteAccuracy } from "@/lib/memory/taste";
import { computeJourneyFunnel } from "@/lib/admin/journey-funnel";
import { computeFlowEdges } from "@/lib/admin/flow";
import type { ListBoothQuery, Repository } from "@/lib/repositories/types";
import type {
  AiQueryLog,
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
  Booth,
  BoothShortSummary,
  BoothShortSummaryPatch,
  BoothListItem,
  BoothDetail,
  BoothEvent,
  Bookmark,
  BoothNote,
  Category,
  CommunityPost,
  CommunityReport,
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
  UserPreference,
  UserSignal,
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
  TagReviewLog,
  TagReviewQueue,
  TagReviewTarget,
  TagVerdictInput,
  TaxonomyTag,
  OpsTemplate,
  OpsTemplateInput,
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
import {
  emptyContact,
  emptyOutreach,
  emptyPermission,
  mergeContactPatch,
  mergeOutreachPatch,
  mergePermissionPatch,
} from "@/lib/brands/contact";
import { planFieldMerge, profileFieldId } from "@/lib/brands/profile";
import { carryIdentity } from "@/lib/exhibitor/merge";
import { applyNoteInput, heartOf, type NoteState } from "@/lib/notes/apply";
import { TOKKI_SEED_TEMPLATES } from "@/lib/tokki/templates";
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
  RoutePatch,
  RoutePublishInput,
  UserPreferenceInput,
  WelcomeKitInput,
} from "@/lib/schemas";

interface Store {
  exhibitions: Exhibition[];
  halls: Hall[];
  categories: Category[];
  booths: Booth[];
  events: BoothEvent[];
  welcomeKits: WelcomeKit[];
  reviews: Review[];
  sessions: VisitorSession[];
  preferences: UserPreference[];
  routes: RoutePlan[];
  bookmarks: Bookmark[];
  posts: CommunityPost[];
  reports: CommunityReport[];
  // providerAccountId links an OAuth account for getUserByProvider lookups;
  // it is internal and never surfaced on the public User shape.
  users: (User & { providerAccountId?: string })[];
  notes: BoothNote[];
  analytics: AnalyticsEvent[];
  surveyResponses: SurveyResponse[];
  /** 0091 — VOC 의견. */
  vocFeedback?: VocFeedback[];
  /** 0097 — 인스타 댓글 원문. */
  igComments?: IgComment[];
  /** 0098 — 방문객 메일 후보. */
  vocMail?: VocMail[];
  aiQueries: AiQueryLog[];
  userSignals: UserSignal[];
  changes: ChangeRecord[];
  /** 0104 — 부스 짧은 요약. */
  boothShortSummaries?: BoothShortSummary[];
  candidates: EnrichmentCandidate[];
  jobs: Job[];
  userBrains: Map<string, UserBrain>;
  issueLogs: IssueLog[];
  /** 0040 + 0057 — 참가사 그래프. */
  exhibitorGraph: ExhibitorGraph;
  linkCandidates: ExhibitorLinkCandidate[];
  /** 0061 — 브랜드 컨택과 VOC 로그. */
  brandContacts: BrandContact[];
  brandContactLogs: BrandContactLog[];
  // 연락 목표 모양(정규화 초안 STEP 1). 운영엔 아직 없다.
  participantPermissions: ParticipantPermission[];
  brandOutreach: BrandOutreach[];
  brandOutreachLogs: BrandOutreachLog[];
  profileFields: ProfileField[];
  /** 0067 — APNs 기기 토큰. */
  pushDevices: PushDevice[];
  /** 0105 — Sign in with Apple refresh token(사용자 id → 토큰). */
  appleRefreshTokens: Map<string, string>;
  /** 0068 — 브랜드 하트. */
  brandHearts: BrandHeart[];
  /** 0070 — 아티클. */
  articles: Article[];
  /** 0079 — 운영 할 일(달력토끼). */
  opsTasks: OpsTask[];
  /** 0081 — 할 일 틀과 박람회별 제안. */
  opsTemplates: OpsTemplate[];
  opsPlans: OpsFairPlan[];
  /** 0087 — 영업 건과 받은 돈. 0089 — 관리자 역할 표. HMR로 살아남은 옛 store엔 없을 수 있다. */
  salesDeals?: SalesDeal[];
  salesPayments?: SalesDealPayment[];
  adminRoles?: AdminRoleRow[];
  adminOverrides?: AdminPermissionOverride[];
  /** 0084 — 카드뉴스 편과 편마다 브랜드 줄. 브랜드 이름은 읽을 때 출전에서 붙인다. */
  cardNewsEpisodes?: Omit<CardNewsEpisode, "brands">[];
  cardNewsBrands?: Omit<CardNewsEpisodeBrand, "name">[];
  /** 0083 — 취향 태그. */
  taxonomyTags?: TaxonomyTag[];
  brandTags?: BrandTag[];
  assetTags?: AssetTag[];
  tagCandidates?: TagCandidate[];
  tagReviewLogs?: TagReviewLog[];
  /** 0071 — 알림 한 줄, 알림 끄기, 잡 기준 시각. */
  notificationLogs: NotificationLog[];
  notificationPrefs: { userId: string; kind: NotificationKind; enabled: boolean }[];
  jobCursors: Record<string, string>;
}

/** 0081 seed와 같은 처음 셋(lib/tokki/templates.ts). */
function seedOpsTemplates(): OpsTemplate[] {
  const at = new Date().toISOString();
  return TOKKI_SEED_TEMPLATES.map((t) => ({ ...structuredClone(t), steps: structuredClone(t.steps), createdAt: at, updatedAt: at }));
}

// Persist across HMR / route invocations in a single Node process.
const g = globalThis as unknown as { __roamStore?: Store };

function buildStore(): Store {
  const s = freshSeed();
  return {
    // SIBF + SIF + 하우스아카이브 + 마곡리빙마켓 공존(멀티 전시). 홀·카테고리·부스는 exhibitionId로 구분돼 섞여도 안전.
    exhibitions: [
      s.exhibition,
      structuredClone(sifExhibition),
      structuredClone(haExhibition),
      structuredClone(mlmExhibition),
    ],
    halls: [
      ...s.halls,
      ...structuredClone(sifHalls),
      ...structuredClone(haHalls),
      ...structuredClone(mlmHalls),
    ],
    categories: [
      ...s.categories,
      ...structuredClone(sifCategories),
      ...structuredClone(haCategories),
      ...structuredClone(mlmCategories),
    ],
    booths: [
      ...s.booths,
      ...structuredClone(sifBooths),
      ...structuredClone(haBooths),
      ...structuredClone(mlmBooths),
    ],
    events: s.events,
    welcomeKits: s.welcomeKits,
    reviews: s.reviews,
    sessions: [],
    preferences: [],
    routes: [],
    bookmarks: [],
    posts: s.communityPosts,
    reports: [],
    // 시드 리뷰·글의 소유 계정(0056). 비워두면 mock에서 그 행들이 고아가 된다.
    users: [s.seedUser],
    notes: [],
    analytics: [],
    surveyResponses: [],
    aiQueries: [],
    userSignals: [],
    changes: [],
    candidates: [],
    jobs: [],
    userBrains: new Map(),
    issueLogs: [],
    exhibitorGraph: { exhibitors: [], participants: [], assignments: [], candidates: [] },
    linkCandidates: [],
    brandContacts: [],
    brandContactLogs: [],
    participantPermissions: [],
    brandOutreach: [],
    brandOutreachLogs: [],
    profileFields: [],
    pushDevices: [],
    appleRefreshTokens: new Map(),
    brandHearts: [],
    articles: [],
    opsTasks: [],
    opsTemplates: seedOpsTemplates(),
    opsPlans: [],
    notificationLogs: [],
    notificationPrefs: [],
    jobCursors: {},
  };
}

function store(): Store {
  if (!g.__roamStore) g.__roamStore = buildStore();
  return g.__roamStore;
}

function now(): string {
  return new Date().toISOString();
}

/** 목록 조회가 안 가져오는 컬럼을 실제로 뺀다 — supabase의 BOOTH_LIST_COLS 재현.
 *  images는 부스 카드 썸네일이 쓰므로 목록에도 실린다(빠뜨리면 모든 부스가
 *  boothPlaceholder로 떨어져 한 전시의 카드가 전부 같은 그림이 된다). */
function stripListCols(b: Booth): BoothListItem {
  const { longDescription: _long, ...rest } = b;
  return rest;
}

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

/** 봇 실행 기록(0085). 메모리라 프로세스마다 따로다(로컬 개발과 테스트 전용). */
const mockHeartbeats: BotHeartbeat[] = [];
const mockDeferrals: DevItemDeferral[] = [];
const mockTestflight: TestflightBuildRow[] = [];

export class MockRepository implements Repository {
  readonly mode = "mock" as const;

  // 시드 행사는 publishedAt이 없다(undefined = 0101 전과 같이 보임). 새로 만든 행사는 null(안 올림)로 시작한다.
  async listExhibitions(opts?: { cursor?: string; limit?: number; includeUnpublished?: boolean }) {
    const list = store().exhibitions.filter((e) => opts?.includeUnpublished || isExhibitionPublished(e));
    return paginate(list, opts?.cursor, opts?.limit);
  }

  async getExhibition(slug: string, opts?: { includeUnpublished?: boolean }): Promise<ExhibitionDetail | null> {
    const exhibition = store().exhibitions.find((e) => e.slug === slug);
    if (!exhibition) return null;
    if (!opts?.includeUnpublished && !isExhibitionPublished(exhibition)) return null;
    // 멀티 전시: 카테고리를 이 전시 부스가 실제 쓰는 것만 노출(전시 간 누수 방지).
    const usedCatIds = new Set(
      store()
        .booths.filter((b) => b.exhibitionId === exhibition.id)
        .map((b) => b.categoryId),
    );
    return {
      exhibition,
      halls: store()
        .halls.filter((h) => h.exhibitionId === exhibition.id)
        .sort((a, b) => a.sort - b.sort),
      categories: store().categories.filter((c) => usedCatIds.has(c.id)),
    };
  }

  async openExhibitionIds(exhibitionIds: string[]): Promise<Set<string>> {
    const wanted = new Set(exhibitionIds);
    const open = new Set<string>();
    for (const b of store().booths) {
      if (wanted.has(b.exhibitionId) && isBoothPlaced(b)) open.add(b.exhibitionId);
    }
    const published = await this.publishedExhibitionIds([...open]);
    return new Set([...open].filter((id) => published.has(id)));
  }

  async publishedExhibitionIds(exhibitionIds: string[]): Promise<Set<string>> {
    const wanted = new Set(exhibitionIds);
    return new Set(store().exhibitions.filter((e) => wanted.has(e.id) && isExhibitionPublished(e)).map((e) => e.id));
  }

  /** mock은 늘 0101 뒤다. 시드 행사(publishedAt 없음)는 만든 때 올린 것으로 보인다. */
  private publishState(e: Exhibition): ExhibitionPublishState {
    return {
      id: e.id,
      publishedAt: e.publishedAt === undefined ? e.createdAt : e.publishedAt,
      publishedBy: this.publishedBy.get(e.id) ?? null,
    };
  }
  private publishedBy = new Map<string, string>();

  async listExhibitionPublishStates(): Promise<ExhibitionPublishState[] | null> {
    return store().exhibitions.map((e) => this.publishState(e));
  }

  async setExhibitionPublished(id: string, published: boolean, actor: string) {
    const ex = store().exhibitions.find((e) => e.id === id);
    if (!ex) return null;
    const before = this.publishState(ex);
    if ((before.publishedAt !== null) === published) return { before, after: before };
    ex.publishedAt = published ? now() : null;
    this.publishedBy.set(id, actor);
    return { before, after: this.publishState(ex) };
  }

  async setExhibitionVisitorInfo(id: string, info: ExhibitionVisitorInfo | null) {
    const ex = store().exhibitions.find((e) => e.id === id);
    if (!ex) return null;
    const before = ex.visitorInfo ?? null;
    ex.visitorInfo = info;
    return { before, after: info };
  }

  async getExhibitionIdBySlug(slug: string): Promise<string | null> {
    return store().exhibitions.find((e) => e.slug === slug)?.id ?? null;
  }

  async createExhibition(input: ExhibitionInput): Promise<Exhibition> {
    // 어느 길로 만들든 안 올린 채로 시작한다(0101, Ted 12-09).
    const ex: Exhibition = { id: exhibitionIdFor(input.slug), createdAt: now(), ...input, publishedAt: null };
    store().exhibitions.push(ex);
    return ex;
  }

  async updateExhibition(id: string, input: Partial<ExhibitionInput>) {
    const ex = store().exhibitions.find((e) => e.id === id);
    if (!ex) return null;
    Object.assign(ex, input);
    return ex;
  }

  async deleteExhibition(id: string) {
    const s = store();
    const i = s.exhibitions.findIndex((e) => e.id === id);
    if (i < 0) return false;
    s.exhibitions.splice(i, 1);
    return true;
  }

  async listBooths(
    slug: string,
    query?: ListBoothQuery,
  ): Promise<Paginated<BoothListItem>> {
    const ex = store().exhibitions.find((e) => e.slug === slug);
    if (!ex) return { data: [], nextCursor: null };
    let list = store().booths.filter((b) => b.exhibitionId === ex.id);
    if (query?.hallId) list = list.filter((b) => b.hallId === query.hallId);
    if (query?.categoryId)
      list = list.filter((b) => b.categoryId === query.categoryId);
    if (query?.q) {
      const q = query.q.toLowerCase();
      list = list.filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          b.company.toLowerCase().includes(q),
      );
    }
    list = list.sort(
      (a, b) => b.popularity - a.popularity || a.id.localeCompare(b.id),
    );
    return paginate(list.map(stripListCols), query?.cursor, query?.limit);
  }

  /** 전 필드. supabase의 select("*")에 해당한다. */
  async listBoothsFull(exhibitionId: string): Promise<Booth[]> {
    return store().booths.filter((b) => b.exhibitionId === exhibitionId);
  }

  /**
   * ⚠️ **supabase처럼 images·longDescription을 뺀다.** mock이 전 필드를 주면
   * "목록 조회엔 그 두 필드가 없다"는 사실이 테스트에서 재현되지 않고, 그러면
   * 2026-09-06처럼 계획 테스트 12개가 전부 통과한 채로 버그가 산다.
   * mock의 역할은 편의가 아니라 실제 동작의 재현이다.
   */
  async listBoothsByExhibitionId(
    exhibitionId: string,
  ): Promise<BoothListItem[]> {
    return store()
      .booths.filter((b) => b.exhibitionId === exhibitionId)
      .map(stripListCols);
  }

  async getBoothDetail(id: string): Promise<BoothDetail | null> {
    const booth = store().booths.find((b) => b.id === id);
    if (!booth) return null;
    const category = store().categories.find((c) => c.id === booth.categoryId)!;
    const reviews = store()
      .reviews.filter((r) => r.boothId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const count = reviews.length;
    return {
      booth,
      category,
      welcomeKit: store().welcomeKits.find((w) => w.boothId === id),
      events: store()
        .events.filter((e) => e.boothId === id)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
      reviews,
      reviewSummary: { count },
    };
  }

  async createBooth(input: BoothInput): Promise<Booth> {
    const booth: Booth = { id: uid("booth"), createdAt: now(), ...input };
    store().booths.push(booth);
    return booth;
  }

  async createBooths(inputs: BoothInput[]): Promise<Booth[]> {
    const out: Booth[] = [];
    for (const input of inputs) out.push(await this.createBooth(input));
    return out;
  }

  async updateBooth(
    id: string,
    input: Partial<BoothInput>,
    audit?: AuditContext,
  ) {
    const b = store().booths.find((x) => x.id === id);
    if (!b) return null;
    if (audit) {
      await this.recordChange({
        entity: "booth",
        entityId: id,
        scopeId: b.exhibitionId,
        source: audit.source,
        actor: audit.actor,
        reason: audit.reason,
        fieldDiffs: diffFields(
          b as unknown as Record<string, unknown>,
          input as Record<string, unknown>,
          AUDIT_SPECS.booth.fields,
        ),
      });
    }
    Object.assign(b, input);
    return b;
  }

  async loadExhibitorGraph(): Promise<ExhibitorGraph> {
    const gph = store().exhibitorGraph;
    return {
      exhibitors: [...gph.exhibitors],
      participants: [...gph.participants],
      assignments: [...gph.assignments],
      candidates: store().linkCandidates.map((c) => ({
        boothId: c.boothId,
        participantId: c.participantId,
        exhibitorId: c.exhibitorId,
        status: c.status,
      })),
    };
  }

  async applyExhibitorPlan(plan: ExhibitorPlan) {
    const gph = store().exhibitorGraph;
    const exId = new Map(plan.exhibitors.map((e) => [e.key, uid("exr")]));
    const ptId = new Map(plan.participants.map((p) => [p.key, uid("xpt")]));
    const ex = (r: Ref) => ("existing" in r ? r.existing : exId.get(r.new)!);
    const pt = (r: Ref) => ("existing" in r ? r.existing : ptId.get(r.new)!);
    for (const e of plan.exhibitors)
      gph.exhibitors.push({
        id: exId.get(e.key)!,
        canonicalName: e.canonicalName,
        instagramUrl: e.instagramUrl,
        websiteUrl: e.websiteUrl,
        ...(e.aliases?.length ? { aliases: [...e.aliases] } : {}),
        ...(Array.isArray(e.metadata?.brandKeys) ? { brandKeys: [...(e.metadata.brandKeys as string[])] } : {}),
      });
    for (const p of plan.participants) {
      gph.participants.push({
        id: ptId.get(p.key)!,
        exhibitorId: ex(p.exhibitorRef),
        exhibitionId: p.exhibitionId,
        displayName: p.displayName,
        ...(p.aliases?.length ? { aliases: [...p.aliases] } : {}),
        createdAt: now(),
      });
    }
    for (const a of plan.assignments) gph.assignments.push({ boothId: a.boothId, participantId: pt(a.participantRef), role: a.role });
    let candidates = 0;
    for (const c of plan.candidates) {
      const exhibitorId = ex(c.target);
      const primary = c.boothId ? plan.assignments.find((a) => a.boothId === c.boothId && a.role === "primary") : undefined;
      const participantId = pt(c.participantRef) ?? (primary ? pt(primary.participantRef) : undefined) ?? null;
      // supabase와 같은 두 unique: 출전 짝(0073), 부스 짝(0057). null은 서로 안 겹친다.
      if (
        store().linkCandidates.some(
          (x) =>
            x.exhibitorId === exhibitorId &&
            ((participantId && x.participantId === participantId) || (c.boothId && x.boothId === c.boothId)),
        )
      )
        continue;
      store().linkCandidates.push({
        id: uid("xlc"),
        boothId: c.boothId ?? null,
        participantId,
        exhibitorId,
        reason: c.reason,
        status: "pending",
        createdAt: now(),
      });
      candidates++;
    }
    return {
      exhibitors: plan.exhibitors.length,
      participants: plan.participants.length,
      assignments: plan.assignments.length,
      candidates,
      ids: { exhibitors: Object.fromEntries(exId), participants: Object.fromEntries(ptId) },
    };
  }

  async exhibitorHistory(exhibitionId: string, userId: string | null): Promise<Record<string, BoothBrandMemory>> {
    const st = store();
    const gph = st.exhibitorGraph;
    const exOf = new Map(st.exhibitions.map((e) => [e.id, e]));
    const curStart = exOf.get(exhibitionId)?.startDate ?? "";
    const part = new Map(gph.participants.map((p) => [p.id, p]));
    const boothExhibition = new Map(st.booths.map((b) => [b.id, b.exhibitionId]));
    const out: Record<string, BoothBrandMemory> = {};
    for (const a of gph.assignments) {
      if (a.role !== "primary") continue;
      const p = part.get(a.participantId);
      if (!p || p.exhibitionId !== exhibitionId) continue;
      // 피드 근거 문장이 읽는다. 서비스에 안 올린 행사(0101)의 참가는 뺀다.
      const others = gph.participants.filter((o) => {
        if (o.exhibitorId !== p.exhibitorId || o.exhibitionId === exhibitionId) return false;
        const e = exOf.get(o.exhibitionId);
        return !e || isExhibitionPublished(e);
      });
      const past = others
        .map((o) => ({ o, start: exOf.get(o.exhibitionId)?.startDate ?? "" }))
        .filter((x) => x.start && (!curStart || x.start < curStart))
        .sort((x, y) => y.start.localeCompare(x.start))[0];
      let mine: BoothBrandMemory["mine"];
      if (userId) {
        const otherPartIds = new Set(others.map((o) => o.id));
        const otherBooths = new Set(gph.assignments.filter((x) => x.role === "primary" && otherPartIds.has(x.participantId)).map((x) => x.boothId));
        const note = st.notes
          .filter((n) => n.userId === userId && otherBooths.has(n.boothId))
          .map((n) => ({ n, kind: n.verdict === "good" ? "good" : !n.verdict && (n.interest === "must" || n.interest === "curious") ? n.interest : null }))
          .filter((x) => x.kind)
          .sort((x, y) => y.n.updatedAt.localeCompare(x.n.updatedAt))[0];
        if (note) {
          const exId = boothExhibition.get(note.n.boothId)!;
          const op = others.find((o) => o.exhibitionId === exId);
          mine = { exhibition: exOf.get(exId)?.name ?? exId, name: op?.displayName ?? "", kind: note.kind as "must" | "curious" | "good" };
        }
      }
      if (!past && !mine) continue;
      out[a.boothId] = {
        currentName: p.displayName,
        ...(past ? { past: { exhibition: exOf.get(past.o.exhibitionId)?.name ?? "", name: past.o.displayName } } : {}),
        ...(mine ? { mine } : {}),
      };
    }
    return out;
  }

  async boothAppearances(boothId: string): Promise<BoothAppearance[]> {
    const st = store();
    const gph = st.exhibitorGraph;
    const a = gph.assignments.find((x) => x.boothId === boothId && x.role === "primary");
    const p = a && gph.participants.find((x) => x.id === a.participantId);
    if (!p) return [];
    const exOf = new Map(st.exhibitions.map((e) => [e.id, e]));
    return gph.participants
      .filter((o) => o.exhibitorId === p.exhibitorId && o.exhibitionId !== p.exhibitionId)
      // 방문객 부스 화면이 읽는다. 서비스에 안 올린 행사(0101)의 참가는 보이지 않는다.
      .filter((o) => { const e = exOf.get(o.exhibitionId); return !e || isExhibitionPublished(e); })
      .flatMap((o) =>
        gph.assignments
          .filter((x) => x.participantId === o.id && x.role === "primary")
          .map((x) => ({
            exhibitionName: exOf.get(o.exhibitionId)?.name ?? "",
            startDate: exOf.get(o.exhibitionId)?.startDate ?? "",
            displayName: o.displayName,
            boothId: x.boothId,
            boothCode: st.booths.find((b) => b.id === x.boothId)?.code,
          })),
      )
      .sort((x, y) => y.startDate.localeCompare(x.startDate));
  }

  async listExhibitorLinkCandidates(status = "pending"): Promise<ExhibitorLinkCandidate[]> {
    return store().linkCandidates.filter((c) => c.status === status);
  }

  async countExhibitorLinkCandidates(status = "pending"): Promise<number> {
    return store().linkCandidates.filter((c) => c.status === status).length;
  }

  async decideExhibitorLinkCandidate(
    id: string,
    decision: "approved" | "rejected",
    actor: string | null,
  ): Promise<ExhibitorLinkCandidate | null> {
    const c = store().linkCandidates.find((x) => x.id === id);
    if (!c || c.status !== "pending") return c ?? null;
    if (decision === "approved") {
      const gph = store().exhibitorGraph;
      const participantId =
        c.participantId ?? (c.boothId ? gph.assignments.find((a) => a.boothId === c.boothId && a.role === "primary")?.participantId : undefined);
      if (!participantId)
        throw new Error(c.boothId ? "이 부스는 아직 참가사에 배정되지 않았습니다 — 백필부터" : "이 후보는 출전도 부스도 가리키지 않아요");
      const from = gph.participants.find((p) => p.id === participantId)!.exhibitorId;
      const to = c.exhibitorId;
      if (from !== to) {
        const outreach = await this.hasParticipantOutreach();
        for (const p of gph.participants.filter((x) => x.exhibitorId === from)) {
          const same = gph.participants.find((x) => x.exhibitorId === to && x.exhibitionId === p.exhibitionId);
          if (same) {
            for (const a of gph.assignments) if (a.participantId === p.id) a.participantId = same.id;
            this.moveProfileFields({ participantId: p.id }, { participantId: same.id });
            if (outreach) this.moveParticipantPermission(p.id, same.id);
            gph.participants = gph.participants.filter((x) => x.id !== p.id);
          } else p.exhibitorId = to;
        }
        this.moveProfileFields({ exhibitorId: from }, { exhibitorId: to });
        if (outreach) this.moveBrandOutreach(from, to);
        // 브랜드 하트(0068)도 옮긴다. 이미 to에 하트가 있으면 하나로.
        const st2 = store();
        for (const h of st2.brandHearts.filter((x) => x.exhibitorId === from)) {
          if (!st2.brandHearts.some((x) => x.userId === h.userId && x.exhibitorId === to)) h.exhibitorId = to;
        }
        st2.brandHearts = st2.brandHearts.filter((x) => x.exhibitorId !== from);
        for (const o of store().linkCandidates)
          if (o.exhibitorId === from && o.status === "pending") o.status = "superseded";
        // 이름과 파일 키를 대상에 남긴다(supabase mergeExhibitor와 같은 carryIdentity).
        const fromEx = gph.exhibitors.find((e) => e.id === from);
        const toEx = gph.exhibitors.find((e) => e.id === to);
        if (fromEx && toEx) {
          const carried = carryIdentity(
            { canonicalName: fromEx.canonicalName, aliases: fromEx.aliases ?? [], metadata: { brandKeys: fromEx.brandKeys ?? [] } },
            { canonicalName: toEx.canonicalName, aliases: toEx.aliases ?? [], metadata: { brandKeys: toEx.brandKeys ?? [] } },
          );
          if (carried) {
            toEx.aliases = carried.aliases;
            if (Array.isArray(carried.metadata.brandKeys)) toEx.brandKeys = carried.metadata.brandKeys as string[];
          }
        }
        gph.exhibitors = gph.exhibitors.filter((e) => e.id !== from);
      }
    }
    Object.assign(c, { status: decision, reviewedAt: now(), reviewedBy: actor });
    return c;
  }

  /** supabase moveParticipation과 같은 순서와 검사. */
  async moveParticipation(plan: MovePlan, audit: AuditContext): Promise<{ exhibitorId: string; participantId: string }> {
    const st = store();
    const gph = st.exhibitorGraph;
    const P = plan.participantId;
    const p = gph.participants.find((x) => x.id === P);
    if (!p || p.exhibitorId !== plan.from.exhibitorId) throw new Error("참가의 브랜드가 그사이 바뀌었어요. 새로 고친 뒤 다시 해 주세요");
    const now0 = new Set(gph.assignments.filter((a) => a.participantId === P).map((a) => a.boothId));
    const planned = new Set([...plan.boothIds, ...plan.keptBoothIds]);
    if (now0.size !== planned.size || [...planned].some((id) => !now0.has(id)))
      throw new Error("참가의 부스가 그사이 바뀌었어요. 새로 고친 뒤 다시 해 주세요");
    const cn = this.cardNewsStore();
    if (plan.action === "merge") {
      const mine = cn.cardNewsBrands.filter((r) => r.participantId === P).map((r) => r.episodeId);
      const both = mine.filter((id) => cn.cardNewsBrands.some((r) => r.participantId === plan.into!.participantId && r.episodeId === id));
      if (both.length) throw new Error(`두 참가가 같은 카드뉴스 편(${both.join(", ")})에 들어 있어요. 편에서 하나를 빼고 다시 해 주세요`);
    }

    let exhibitorId: string;
    if ("new" in plan.target) {
      const made = await this.applyExhibitorPlan({
        exhibitors: [
          {
            key: "new:move",
            canonicalName: plan.target.new.name,
            instagramUrl: plan.target.new.instagramUrl,
            websiteUrl: plan.target.new.websiteUrl,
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
      p.exhibitorId = exhibitorId;
      participantId = P;
    } else {
      if (plan.into) participantId = plan.into.participantId;
      else {
        const made = await this.applyExhibitorPlan({
          exhibitors: [],
          participants: [
            { key: "new:split", exhibitorRef: { existing: exhibitorId }, exhibitionId: plan.exhibitionId, displayName: plan.newParticipantName ?? plan.displayName },
          ],
          assignments: [],
          candidates: [],
        });
        participantId = made.ids.participants["new:split"];
      }
      const moving = new Set(plan.boothIds);
      for (const a of gph.assignments) if (a.participantId === P && moving.has(a.boothId)) a.participantId = participantId;
      if (plan.action === "merge") {
        for (const r of cn.cardNewsBrands) if (r.participantId === P) r.participantId = participantId;
        this.moveProfileFields({ participantId: P }, { participantId });
        if (await this.hasParticipantOutreach()) this.moveParticipantPermission(P, participantId);
        gph.participants = gph.participants.filter((x) => x.id !== P);
        st.linkCandidates = st.linkCandidates.filter((c) => c.participantId !== P);
      }
    }

    for (const c of plan.closeCandidates)
      for (const x of st.linkCandidates)
        if (x.participantId === c.participantId && x.exhibitorId === c.exhibitorId && x.status === "pending")
          Object.assign(x, { status: c.status, reviewedAt: now(), reviewedBy: audit.actor ?? null });

    const done = { exhibitorId, participantId };
    await this.recordChanges(moveChangeEntries(plan, done, audit));
    return done;
  }

  async createEnrichmentCandidates(
    rows: Omit<EnrichmentCandidate, "id" | "createdAt" | "status">[],
  ): Promise<number> {
    for (const r of rows) {
      store().candidates.push({
        ...r,
        id: uid("cand"),
        status: "pending",
        createdAt: now(),
      });
    }
    return rows.length;
  }

  // --- 브랜드 프로필 칸(0061) ----------------------------------------------
  async listProfileFields(q?: { exhibitorIds?: string[]; participantIds?: string[] }): Promise<ProfileField[]> {
    const rows = store().profileFields;
    if (!q) return rows.map((r) => structuredClone(r));
    const ex = new Set(q.exhibitorIds ?? []);
    const pt = new Set(q.participantIds ?? []);
    return rows
      .filter((r) => (r.exhibitorId && ex.has(r.exhibitorId)) || (r.participantId && pt.has(r.participantId)))
      .map((r) => structuredClone(r));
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
    const id = profileFieldId(input.subject, input.field);
    const cur = store().profileFields.find((r) => r.id === id);
    const same = expected ? !!cur && cur.status === expected.status && cur.updatedAt === expected.updatedAt : !cur;
    if (!same) return { ok: false, reason: "changed" };
    const field = await this.upsertProfileField(input);
    return field ? { ok: true, field } : { ok: false, reason: "no-subject" };
  }

  async upsertProfileFields(
    inputs: Parameters<MockRepository["upsertProfileField"]>[0][],
  ): Promise<(ProfileField | null)[]> {
    const out: (ProfileField | null)[] = [];
    for (const input of inputs) out.push(await this.upsertProfileField(input));
    return out;
  }

  async upsertProfileField(input: {
    subject: ProfileSubject;
    field: string;
    value: unknown;
    sources: string[];
    status: ProfileFieldStatus;
    actor: string | null;
  }): Promise<ProfileField | null> {
    const st = store();
    const gph = st.exhibitorGraph;
    const s = input.subject;
    const exists =
      "exhibitorId" in s
        ? gph.exhibitors.some((e) => e.id === s.exhibitorId)
        : gph.participants.some((p) => p.id === s.participantId);
    if (!exists) return null;
    const id = profileFieldId(s, input.field);
    const at = now();
    const i = st.profileFields.findIndex((r) => r.id === id);
    const row: ProfileField = {
      id,
      exhibitorId: "exhibitorId" in s ? s.exhibitorId : null,
      participantId: "participantId" in s ? s.participantId : null,
      field: input.field,
      value: structuredClone(input.value),
      sources: [...input.sources],
      status: input.status,
      verifiedAt: at,
      actor: input.actor,
      createdAt: i >= 0 ? st.profileFields[i].createdAt : at,
      updatedAt: at,
    };
    if (i >= 0) st.profileFields[i] = row;
    else st.profileFields.push(row);
    return structuredClone(row);
  }

  async deleteProfileField(subject: ProfileSubject, field: string): Promise<boolean> {
    const st = store();
    const id = profileFieldId(subject, field);
    const before = st.profileFields.length;
    st.profileFields = st.profileFields.filter((r) => r.id !== id);
    return st.profileFields.length < before;
  }

  async listPrimaryBrandLinks(boothIds: string[]): Promise<Record<string, PrimaryBrandLink>> {
    const gph = store().exhibitorGraph;
    const want = new Set(boothIds);
    const out: Record<string, PrimaryBrandLink> = {};
    for (const a of gph.assignments) {
      if (a.role !== "primary" || !want.has(a.boothId)) continue;
      const p = gph.participants.find((x) => x.id === a.participantId);
      if (!p) continue;
      const link: PrimaryBrandLink = { exhibitorId: p.exhibitorId, participantId: p.id };
      const ex = gph.exhibitors.find((e) => e.id === p.exhibitorId);
      if (ex?.canonicalName) link.exhibitorName = ex.canonicalName;
      const brandNames = [...(ex?.aliases ?? []), p.displayName, ...(p.aliases ?? [])].filter(Boolean);
      if (brandNames.length) link.brandNames = [...new Set(brandNames)];
      out[a.boothId] = link;
    }
    return out;
  }

  async listBoothShortSummaries(boothIds: string[]): Promise<BoothShortSummary[]> {
    const want = new Set(boothIds);
    return structuredClone((store().boothShortSummaries ?? []).filter((r) => want.has(r.boothId)));
  }

  async saveBoothShortSummary(
    boothId: string,
    patch: BoothShortSummaryPatch,
    audit: AuditContext,
  ): Promise<BoothShortSummary> {
    const st = store();
    const b = st.booths.find((x) => x.id === boothId);
    if (!b) throw new Error(`부스 짧은 요약 저장 실패: 부스 ${boothId}가 없어요`);
    st.boothShortSummaries ??= [];
    const prev = st.boothShortSummaries.find((r) => r.boothId === boothId) ?? null;
    const before = prev ? structuredClone(prev) : null;
    const next: BoothShortSummary = {
      boothId,
      text: prev?.text ?? "",
      origin: prev?.origin ?? "auto",
      hidden: prev?.hidden ?? false,
      tagLine: prev?.tagLine ?? null,
      issues: prev?.issues ?? [],
      inputSource: prev?.inputSource ?? null,
      inputHash: prev?.inputHash ?? null,
      generatedAt: prev?.generatedAt ?? null,
      updatedAt: now(),
      updatedBy: audit.actor ?? null,
    };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    if (prev) Object.assign(prev, next);
    else st.boothShortSummaries.push(next);
    await this.recordChange({
      entity: "booth_short_summary",
      entityId: boothId,
      scopeId: b.exhibitionId,
      source: audit.source,
      actor: audit.actor,
      reason: audit.reason,
      fieldDiffs: diffFields(
        before as unknown as Record<string, unknown> | null,
        next as unknown as Record<string, unknown>,
        AUDIT_SPECS.booth_short_summary.fields,
      ),
    });
    return structuredClone(next);
  }

  async getBrandIntroFieldForBooth(boothId: string): Promise<ProfileField | null> {
    const gph = store().exhibitorGraph;
    const a = gph.assignments.find((x) => x.boothId === boothId && x.role === "primary");
    const p = a && gph.participants.find((x) => x.id === a.participantId);
    if (!p) return null;
    const f = store().profileFields.find((r) => r.id === profileFieldId({ exhibitorId: p.exhibitorId }, "intro"));
    return f ? structuredClone(f) : null;
  }

  async listBrandPhotoSources(links: { exhibitorId: string; participantId: string }[]): Promise<{
    photos: Record<string, ProfileField>;
    permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }>;
  }> {
    const st = store();
    const photos: Record<string, ProfileField> = {};
    const permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }> = {};
    for (const l of links) {
      const f = st.profileFields.find((r) => r.id === profileFieldId({ exhibitorId: l.exhibitorId }, "photos"));
      if (f) photos[l.exhibitorId] = structuredClone(f);
      const p = st.participantPermissions.find((x) => x.participantId === l.participantId);
      if (p) permissions[l.participantId] = { status: p.status, allowedUse: [...p.allowedUse] };
    }
    return { photos, permissions };
  }

  /** 브랜드나 출전을 합칠 때 칸을 옮긴다. supabase의 mergeExhibitor와 같은 규칙(planFieldMerge). */
  private moveProfileFields(from: ProfileSubject, to: ProfileSubject) {
    const st = store();
    const own = (s: ProfileSubject) => (r: ProfileField) =>
      "exhibitorId" in s ? r.exhibitorId === s.exhibitorId : r.participantId === s.participantId;
    const fromRows = st.profileFields.filter(own(from));
    if (fromRows.length === 0) return;
    const { move } = planFieldMerge(fromRows, st.profileFields.filter(own(to)));
    const moving = new Set(move);
    st.profileFields = st.profileFields.filter((r) => !own(from)(r));
    for (const r of fromRows)
      if (moving.has(r.field))
        st.profileFields.push({
          ...r,
          id: profileFieldId(to, r.field),
          exhibitorId: "exhibitorId" in to ? to.exhibitorId : null,
          participantId: "participantId" in to ? to.participantId : null,
          updatedAt: now(),
        });
  }

  /** SQL move_participant_permission(0062)과 같은 규칙: 대상이 없거나 아직 안 보냄이면 from 허락을 쓰고,
   *  대상에 진행된 허락이 있으면 대상 것을 지킨다. from 행은 지우고 VOC의 출전도 대상으로. */
  private moveParticipantPermission(from: string, to: string) {
    const st = store();
    const f = st.participantPermissions.find((r) => r.participantId === from);
    if (f) {
      const i = st.participantPermissions.findIndex((r) => r.participantId === to);
      const at = now();
      if (i < 0) st.participantPermissions.push({ ...f, participantId: to, updatedAt: at });
      else if (st.participantPermissions[i].status === "not-sent") {
        const t = st.participantPermissions[i];
        st.participantPermissions[i] = { ...f, participantId: to, exhibitionId: t.exhibitionId, createdAt: t.createdAt, updatedAt: at };
      }
      st.participantPermissions = st.participantPermissions.filter((r) => r.participantId !== from);
    }
    for (const l of st.brandOutreachLogs) if (l.participantId === from) l.participantId = to;
  }

  /** SQL move_brand_outreach(0062)과 같은 규칙: 대상 값이 먼저(빈 칸만 from으로), 연락 금지는 둘 중 하나라도. */
  private moveBrandOutreach(from: string, to: string) {
    const st = store();
    const f = st.brandOutreach.find((r) => r.exhibitorId === from);
    if (f) {
      const i = st.brandOutreach.findIndex((r) => r.exhibitorId === to);
      const at = now();
      if (i < 0) st.brandOutreach.push({ ...f, exhibitorId: to, updatedAt: at });
      else {
        const t = st.brandOutreach[i];
        st.brandOutreach[i] = {
          ...t,
          channel: t.channel ?? f.channel,
          handle: t.handle ?? f.handle,
          notes: t.notes ?? f.notes,
          doNotContact: t.doNotContact || f.doNotContact,
          updatedAt: at,
        };
      }
      st.brandOutreach = st.brandOutreach.filter((r) => r.exhibitorId !== from);
    }
    for (const l of st.brandOutreachLogs) if (l.exhibitorId === from) l.exhibitorId = to;
  }

  // --- 브랜드 컨택(0061) ---------------------------------------------------
  async listBrandContacts(opts?: { exhibitionId?: string }): Promise<BrandContact[]> {
    return store()
      .brandContacts.filter((c) => !opts?.exhibitionId || c.exhibitionId === opts.exhibitionId)
      .map((c) => structuredClone(c));
  }

  async getBrandContact(boothId: string): Promise<BrandContact | null> {
    const c = store().brandContacts.find((x) => x.boothId === boothId);
    return c ? structuredClone(c) : null;
  }

  async upsertBrandContact(
    boothId: string,
    patch: BrandContactPatch,
    actor: string | null,
  ): Promise<BrandContact | null> {
    const st = store();
    const booth = st.booths.find((b) => b.id === boothId);
    if (!booth) return null;
    const at = now();
    const i = st.brandContacts.findIndex((c) => c.boothId === boothId);
    const prev = i >= 0 ? st.brandContacts[i] : emptyContact(boothId, booth.exhibitionId, at);
    const next = mergeContactPatch(prev, patch, actor, at);
    if (i >= 0) st.brandContacts[i] = next;
    else st.brandContacts.push(next);
    return structuredClone(next);
  }

  async listBrandContactLogs(boothId: string): Promise<BrandContactLog[]> {
    return store()
      .brandContactLogs.filter((l) => l.boothId === boothId)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .map((l) => ({ ...l }));
  }

  async listBrandContactLogsForBooths(boothIds: string[]): Promise<BrandContactLog[]> {
    const ids = new Set(boothIds);
    return store()
      .brandContactLogs.filter((l) => ids.has(l.boothId))
      .map((l) => ({ ...l }));
  }

  // --- 연락 목표 모양(브랜드 연락처, 출전 허락, 브랜드 VOC) --------------------
  async hasParticipantOutreach(): Promise<boolean> {
    return true;
  }

  async listParticipantPermissions(exhibitionId: string): Promise<ParticipantPermission[]> {
    return store()
      .participantPermissions.filter((p) => p.exhibitionId === exhibitionId)
      .map((p) => structuredClone(p));
  }

  async upsertParticipantPermission(
    participantId: string,
    patch: ParticipantPermissionPatch,
    actor: string | null,
  ): Promise<ParticipantPermission | null> {
    const st = store();
    const participant = st.exhibitorGraph.participants.find((p) => p.id === participantId);
    if (!participant) return null;
    const at = now();
    const i = st.participantPermissions.findIndex((p) => p.participantId === participantId);
    const prev = i >= 0 ? st.participantPermissions[i] : emptyPermission(participantId, participant.exhibitionId, at);
    const next = mergePermissionPatch(prev, patch, actor, at);
    if (i >= 0) st.participantPermissions[i] = next;
    else st.participantPermissions.push(next);
    return structuredClone(next);
  }

  async listBrandOutreach(exhibitorIds: string[]): Promise<BrandOutreach[]> {
    const ids = new Set(exhibitorIds);
    return store()
      .brandOutreach.filter((o) => ids.has(o.exhibitorId))
      .map((o) => ({ ...o }));
  }

  async upsertBrandOutreach(exhibitorId: string, patch: BrandOutreachPatch, actor: string | null): Promise<BrandOutreach | null> {
    const st = store();
    if (!st.exhibitorGraph.exhibitors.some((e) => e.id === exhibitorId)) return null;
    const at = now();
    const i = st.brandOutreach.findIndex((o) => o.exhibitorId === exhibitorId);
    const next = mergeOutreachPatch(i >= 0 ? st.brandOutreach[i] : emptyOutreach(exhibitorId, at), patch, actor, at);
    if (i >= 0) st.brandOutreach[i] = next;
    else st.brandOutreach.push(next);
    return { ...next };
  }

  async listBrandOutreachLogs(exhibitorIds: string[]): Promise<BrandOutreachLog[]> {
    const ids = new Set(exhibitorIds);
    return store()
      .brandOutreachLogs.filter((l) => ids.has(l.exhibitorId))
      .map((l) => ({ ...l }));
  }

  async addBrandOutreachLog(
    input: BrandContactLogInput & { exhibitorId: string; participantId?: string | null },
    actor: string | null,
  ): Promise<BrandOutreachLog | null> {
    const st = store();
    if (!st.exhibitorGraph.exhibitors.some((e) => e.id === input.exhibitorId)) return null;
    if (input.participantId) {
      const p = st.exhibitorGraph.participants.find((x) => x.id === input.participantId);
      // supabase는 FK만 건다. 다른 브랜드의 출전을 다는 실수는 여기서 막는다(저장소 둘이 같게).
      if (!p || p.exhibitorId !== input.exhibitorId) throw new Error("출전이 그 브랜드의 것이 아니에요");
    }
    const at = now();
    const log: BrandOutreachLog = {
      id: uid("bol"),
      exhibitorId: input.exhibitorId,
      participantId: input.participantId ?? null,
      direction: input.direction,
      kind: input.kind,
      channel: input.channel ?? null,
      summary: input.summary,
      actor,
      occurredAt: input.occurredAt ? new Date(input.occurredAt).toISOString() : at,
      createdAt: at,
    };
    st.brandOutreachLogs.push(log);
    return { ...log };
  }

  async addBrandContactLog(
    boothId: string,
    input: BrandContactLogInput,
    actor: string | null,
  ): Promise<BrandContactLog | null> {
    const st = store();
    const booth = st.booths.find((b) => b.id === boothId);
    if (!booth) return null;
    const at = now();
    // supabase는 brand_contact를 FK로 가리킨다 — 같은 순서(행 먼저)를 mock도 지킨다.
    if (!st.brandContacts.some((c) => c.boothId === boothId))
      st.brandContacts.push(emptyContact(boothId, booth.exhibitionId, at));
    const log: BrandContactLog = {
      id: uid("bcl"),
      boothId,
      direction: input.direction,
      kind: input.kind,
      channel: input.channel ?? null,
      summary: input.summary,
      actor,
      occurredAt: input.occurredAt ? new Date(input.occurredAt).toISOString() : at,
      createdAt: at,
    };
    st.brandContactLogs.push(log);
    return { ...log };
  }

  async listEnrichmentCandidates(opts?: {
    exhibitionId?: string;
    boothId?: string;
    boothIds?: string[];
    status?: EnrichmentCandidate["status"];
    limit?: number;
  }): Promise<EnrichmentCandidate[]> {
    let rows = [...store().candidates];
    if (opts?.exhibitionId) {
      rows = rows.filter((r) => r.exhibitionId === opts.exhibitionId);
    }
    if (opts?.boothId) rows = rows.filter((r) => r.boothId === opts.boothId);
    if (opts?.boothIds?.length) {
      rows = rows.filter((r) => opts.boothIds!.includes(r.boothId));
    }
    if (opts?.status) rows = rows.filter((r) => r.status === opts.status);
    // 신뢰도 높은 것부터 — 검수자가 쉬운 것부터 치우고 어려운 것에 시간을 쓴다.
    rows.sort((a, b) => b.confidence - a.confidence);
    return rows.slice(0, opts?.limit ?? 100);
  }

  async getEnrichmentCandidate(id: string): Promise<EnrichmentCandidate | null> {
    return store().candidates.find((c) => c.id === id) ?? null;
  }

  async regradeCandidate(
    id: string,
    confidence: number,
    issues: EnrichmentCandidate["issues"],
  ): Promise<void> {
    const c = store().candidates.find((x) => x.id === id);
    if (!c) return;
    c.confidence = confidence;
    c.issues = issues;
  }

  async supersedePendingCandidates(boothIds: string[]): Promise<number> {
    let n = 0;
    for (const c of store().candidates) {
      if (c.status === "pending" && boothIds.includes(c.boothId)) {
        c.status = "superseded";
        n += 1;
      }
    }
    return n;
  }

  async setCandidateStatus(
    id: string,
    status: EnrichmentCandidate["status"],
    reviewedBy?: string | null,
    note?: string | null,
  ): Promise<void> {
    const c = store().candidates.find((x) => x.id === id);
    if (!c) return;
    c.status = status;
    c.reviewedAt = now();
    c.reviewedBy = reviewedBy ?? null;
    if (note !== undefined) c.reviewNote = note;
  }

  async enqueueJob(input: {
    type: string;
    payload?: Record<string, unknown>;
    runAfter?: string;
    maxAttempts?: number;
  }): Promise<Job> {
    const job: Job = {
      id: uid("job"),
      type: input.type,
      payload: input.payload ?? {},
      status: "queued",
      runAfter: input.runAfter ?? now(),
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      progress: {},
      createdAt: now(),
    };
    store().jobs.push(job);
    return job;
  }

  /** mock은 단일 프로세스라 경합이 없다 — supabase의 skip locked와 같은 결과를
   *  내면 된다(집으면 즉시 running으로 바꿔 다음 호출이 못 집게). */
  async claimJob(worker: string, types?: string[]): Promise<Job | null> {
    const ready = store()
      .jobs.filter(
        (j) =>
          j.status === "queued" &&
          j.runAfter <= now() &&
          (!types?.length || types.includes(j.type)),
      )
      .sort((a, b) => a.runAfter.localeCompare(b.runAfter));
    const job = ready[0];
    if (!job) return null;
    job.status = "running";
    job.claimedBy = worker;
    job.claimedAt = now();
    job.attempts += 1;
    return job;
  }

  async updateJobProgress(
    id: string,
    progress: Record<string, unknown>,
  ): Promise<void> {
    const j = store().jobs.find((x) => x.id === id);
    if (j) j.progress = progress;
  }

  async finishJob(
    id: string,
    outcome:
      | { ok: true; result?: Record<string, unknown> }
      | { ok: false; error: string; retryAfterMs?: number },
  ): Promise<void> {
    const j = store().jobs.find((x) => x.id === id);
    if (!j) return;
    if (outcome.ok) {
      j.status = "done";
      j.result = outcome.result ?? null;
      j.finishedAt = now();
      return;
    }
    j.lastError = outcome.error;
    // 재시도 여지가 있으면 큐로 돌린다 — 백오프는 호출부가 정한다.
    if (j.attempts < j.maxAttempts) {
      j.status = "queued";
      j.runAfter = new Date(Date.now() + (outcome.retryAfterMs ?? 0)).toISOString();
      j.claimedBy = null;
    } else {
      j.status = "failed";
      j.finishedAt = now();
    }
  }

  async requeueStaleJobs(): Promise<number> {
    // mock은 단일 프로세스라 유령 잡이 생기지 않는다. 계약만 맞춘다.
    return 0;
  }

  async listJobs(opts?: {
    status?: Job["status"];
    type?: string;
    limit?: number;
  }): Promise<Job[]> {
    let rows = [...store().jobs].reverse();
    if (opts?.status) rows = rows.filter((j) => j.status === opts.status);
    if (opts?.type) rows = rows.filter((j) => j.type === opts.type);
    return rows.slice(0, opts?.limit ?? 50);
  }

  // 아티클(0070). HMR로 살아남은 옛 store엔 칸이 없을 수 있다.
  private articles(): Article[] {
    const st = store();
    st.articles ??= [];
    return st.articles;
  }

  async listArticles(opts?: { status?: ArticleStatus[]; limit?: number }): Promise<Article[]> {
    let rows = [...this.articles()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (opts?.status) rows = rows.filter((a) => opts.status!.includes(a.status));
    return structuredClone(rows.slice(0, opts?.limit ?? 200));
  }

  async getArticle(id: string): Promise<Article | null> {
    const a = this.articles().find((x) => x.id === id);
    return a ? structuredClone(a) : null;
  }

  async createArticle(input: ArticleInput): Promise<Article | null> {
    // DB의 부분 unique 인덱스(subject_key where status in draft, approved)와 같은 규칙.
    if (this.articles().some((a) => a.subjectKey === input.subjectKey && a.status !== "rejected")) return null;
    const at = now();
    const row: Article = {
      ...structuredClone(input),
      id: uid("art"),
      status: "draft",
      decidedBy: null,
      decidedAt: null,
      rejectReason: null,
      createdAt: at,
      updatedAt: at,
    };
    this.articles().push(row);
    return structuredClone(row);
  }

  async decideArticle(
    id: string,
    decision: { status: "approved" | "rejected"; actor: string | null; reason?: string | null },
  ): Promise<
    | { ok: true; article: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "not-draft"; article: Article }
  > {
    const a = this.articles().find((x) => x.id === id);
    if (!a) return { ok: false, reason: "not-found" };
    if (a.status !== "draft") return { ok: false, reason: "not-draft", article: structuredClone(a) };
    const at = now();
    a.status = decision.status;
    a.decidedBy = decision.actor;
    a.decidedAt = at;
    a.rejectReason = decision.status === "rejected" ? (decision.reason ?? null) : null;
    a.updatedAt = at;
    return { ok: true, article: structuredClone(a) };
  }

  async reopenArticle(id: string): Promise<
    | { ok: true; article: Article; before: Article }
    | { ok: false; reason: "not-found" }
    | { ok: false; reason: "already-draft" | "subject-taken"; article: Article }
  > {
    const a = this.articles().find((x) => x.id === id);
    if (!a) return { ok: false, reason: "not-found" };
    if (a.status === "draft") return { ok: false, reason: "already-draft", article: structuredClone(a) };
    // article_open_subject_uq와 같은 규칙: 같은 주제의 열린 글(draft, approved)은 하나뿐.
    if (this.articles().some((x) => x.id !== id && x.subjectKey === a.subjectKey && (x.status === "draft" || x.status === "approved"))) {
      return { ok: false, reason: "subject-taken", article: structuredClone(a) };
    }
    const before = structuredClone(a);
    a.status = "draft";
    a.decidedBy = null;
    a.decidedAt = null;
    a.rejectReason = null;
    a.updatedAt = now();
    return { ok: true, article: structuredClone(a), before };
  }

  // 영업 건(0087)과 받은 돈.
  private salesDeals(): SalesDeal[] {
    const st = store();
    st.salesDeals ??= [];
    return st.salesDeals;
  }
  private salesPayments(): SalesDealPayment[] {
    const st = store();
    st.salesPayments ??= [];
    return st.salesPayments;
  }

  async listSalesDeals(opts?: { exhibitorId?: string }): Promise<SalesDeal[]> {
    return this.salesDeals()
      .filter((d) => !opts?.exhibitorId || d.exhibitorId === opts.exhibitorId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((d) => ({ ...d }));
  }

  async getSalesDeal(id: string): Promise<SalesDeal | null> {
    const d = this.salesDeals().find((x) => x.id === id);
    return d ? { ...d } : null;
  }

  async createSalesDeal(input: SalesDealInput, actor: string | null): Promise<SalesDeal> {
    const at = now();
    const d: SalesDeal = {
      id: crypto.randomUUID(),
      ...input,
      stage: "contact",
      stageEnteredAt: at,
      status: "open",
      lostReason: null,
      disclosureCheckedAt: null,
      quotedKrw: null,
      createdBy: actor,
      updatedBy: actor,
      createdAt: at,
      updatedAt: at,
    };
    this.salesDeals().push(d);
    return { ...d };
  }

  async updateSalesDeal(
    id: string,
    patch: SalesDealPatch,
    opts: { actor: string | null; expectUpdatedAt?: string },
  ): Promise<SalesDeal | null> {
    const d = this.salesDeals().find((x) => x.id === id);
    if (!d) return null;
    if (opts.expectUpdatedAt && d.updatedAt !== opts.expectUpdatedAt) return null;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (d as unknown as Record<string, unknown>)[k] = v;
    // 같은 밀리초에 두 번 고쳐도 compare-and-set 열쇠가 달라지게 한 칸씩 민다.
    let at = now();
    if (at <= d.updatedAt) at = new Date(Date.parse(d.updatedAt) + 1).toISOString();
    d.updatedAt = at;
    d.updatedBy = opts.actor;
    return { ...d };
  }

  async listSalesDealPayments(opts?: { dealId?: string }): Promise<SalesDealPayment[]> {
    return this.salesPayments()
      .filter((p) => !opts?.dealId || p.dealId === opts.dealId)
      .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn))
      .map((p) => ({ ...p }));
  }

  async addSalesDealPayment(input: SalesDealPaymentInput, actor: string | null): Promise<SalesDealPayment> {
    if (!this.salesDeals().some((d) => d.id === input.dealId)) throw new Error("받은 돈 넣기 실패: 영업 건이 없어요");
    const p: SalesDealPayment = { id: crypto.randomUUID(), ...input, createdBy: actor, createdAt: now() };
    this.salesPayments().push(p);
    return { ...p };
  }

  async deleteSalesDealPayment(id: string): Promise<boolean> {
    const list = this.salesPayments();
    const i = list.findIndex((p) => p.id === id);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  }

  // 관리자 역할 표(0089).
  private adminRoles(): AdminRoleRow[] {
    const st = store();
    st.adminRoles ??= [];
    return st.adminRoles;
  }
  private adminOverrides(): AdminPermissionOverride[] {
    const st = store();
    st.adminOverrides ??= [];
    return st.adminOverrides;
  }

  async listAdminRoles(): Promise<AdminRoleRow[]> {
    return this.adminRoles().map((r) => ({ ...r }));
  }

  async listAdminPermissionOverrides(): Promise<AdminPermissionOverride[]> {
    return this.adminOverrides().map((o) => ({ ...o }));
  }

  async setAdminRole(email: string, role: AdminRoleKey | null, actor: string | null): Promise<void> {
    const key = email.trim().toLowerCase();
    const list = this.adminRoles();
    const i = list.findIndex((r) => r.email === key);
    if (role === null) {
      if (i >= 0) list.splice(i, 1);
      return;
    }
    const row: AdminRoleRow = { email: key, role, updatedBy: actor, updatedAt: now() };
    if (i >= 0) list[i] = row;
    else list.push(row);
  }

  async setAdminPermissionOverride(
    email: string,
    permission: AdminPermissionKey,
    allow: boolean | null,
    actor: string | null,
  ): Promise<void> {
    const key = email.trim().toLowerCase();
    const list = this.adminOverrides();
    const i = list.findIndex((o) => o.email === key && o.permission === permission);
    if (allow === null) {
      if (i >= 0) list.splice(i, 1);
      return;
    }
    const row: AdminPermissionOverride = { email: key, permission, allow, setBy: actor, setAt: now() };
    if (i >= 0) list[i] = row;
    else list.push(row);
  }

  // 운영 할 일(0079). HMR로 살아남은 옛 store엔 칸이 없을 수 있다.
  private opsTasks(): OpsTask[] {
    const st = store();
    st.opsTasks ??= [];
    return st.opsTasks;
  }

  async listOpsTasks(opts?: {
    status?: OpsTaskStatus[];
    dueOnOrBefore?: string;
    dueOnOrAfter?: string;
    exhibitionId?: string;
    slackTs?: string;
    limit?: number;
  }): Promise<OpsTask[]> {
    let rows = [...this.opsTasks()].sort(
      (a, b) => a.dueOn.localeCompare(b.dueOn) || a.createdAt.localeCompare(b.createdAt),
    );
    if (opts?.status) rows = rows.filter((t) => opts.status!.includes(t.status));
    if (opts?.dueOnOrBefore) rows = rows.filter((t) => t.dueOn <= opts.dueOnOrBefore!);
    if (opts?.dueOnOrAfter) rows = rows.filter((t) => t.dueOn >= opts.dueOnOrAfter!);
    if (opts?.exhibitionId) rows = rows.filter((t) => t.exhibitionId === opts.exhibitionId);
    if (opts?.slackTs) rows = rows.filter((t) => t.slackTs === opts.slackTs);
    return structuredClone(rows.slice(0, opts?.limit ?? 500));
  }

  async getOpsTask(id: string): Promise<OpsTask | null> {
    const t = this.opsTasks().find((x) => x.id === id);
    return t ? structuredClone(t) : null;
  }

  async createOpsTasks(inputs: OpsTaskInput[]): Promise<OpsTask[]> {
    const out: OpsTask[] = [];
    const at = now();
    for (const i of inputs) {
      // DB의 ops_task_recipe_uq와 같은 규칙. recipeKey가 없는 행은 걸리지 않는다.
      if (
        i.recipeKey &&
        this.opsTasks().some((t) => t.exhibitionId === (i.exhibitionId ?? null) && t.recipeKey === i.recipeKey)
      ) {
        continue;
      }
      const row: OpsTask = {
        id: uid("task"),
        title: i.title,
        dueOn: i.dueOn,
        exhibitionId: i.exhibitionId ?? null,
        assignee: i.assignee ?? null,
        status: i.status ?? "open",
        picked: i.status === "proposed" ? (i.picked ?? true) : true,
        source: i.source,
        recipeKey: i.recipeKey ?? null,
        slackTs: i.slackTs ?? null,
        slackNo: i.slackNo ?? null,
        doneAt: null,
        doneBy: null,
        createdAt: at,
        updatedAt: at,
      };
      this.opsTasks().push(row);
      out.push(structuredClone(row));
    }
    return out;
  }

  async updateOpsTask(id: string, patch: OpsTaskPatch, actor?: string | null): Promise<OpsTask | null> {
    const t = this.opsTasks().find((x) => x.id === id);
    if (!t) return null;
    const at = now();
    if (patch.title !== undefined) t.title = patch.title;
    if (patch.dueOn !== undefined) t.dueOn = patch.dueOn;
    if (patch.exhibitionId !== undefined) t.exhibitionId = patch.exhibitionId;
    if (patch.assignee !== undefined) t.assignee = patch.assignee;
    if (patch.slackTs !== undefined) t.slackTs = patch.slackTs;
    if (patch.slackNo !== undefined) t.slackNo = patch.slackNo;
    if (patch.picked !== undefined) t.picked = patch.picked;
    if (patch.status !== undefined) {
      t.status = patch.status;
      t.doneAt = patch.status === "done" ? at : null;
      t.doneBy = patch.status === "done" ? (actor ?? null) : null;
    }
    // DB check(ops_task_picked_check)와 같은 규칙: 뺀 줄은 제안에만 있다.
    if (!t.picked && t.status !== "proposed") throw new Error("할 일 고치기 실패: 뺀 줄은 제안 상태여야 해요");
    t.updatedAt = at;
    return structuredClone(t);
  }

  async deleteOpsTask(id: string): Promise<boolean> {
    const list = this.opsTasks();
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  }

  // 취향 태그(0083). HMR로 살아남은 옛 store엔 칸이 없을 수 있다.
  private tagStore() {
    const st = store();
    st.taxonomyTags ??= [];
    st.brandTags ??= [];
    st.assetTags ??= [];
    st.tagCandidates ??= [];
    st.tagReviewLogs ??= [];
    return st as Store & Required<Pick<Store, "taxonomyTags" | "brandTags" | "assetTags" | "tagCandidates" | "tagReviewLogs">>;
  }

  async upsertTaxonomyTags(tags: TaxonomyTag[]): Promise<number> {
    const st = this.tagStore();
    const sorted = [...tags].sort((a, b) => a.depth - b.depth);
    const ids = new Set([...st.taxonomyTags.map((t) => t.id), ...sorted.map((t) => t.id)]);
    // DB FK(parent_id)와 같은 규칙: 부모가 없으면 넣지 않는다.
    for (const t of sorted) if (t.parentId && !ids.has(t.parentId)) throw new Error(`태그 넣기 실패: 부모 ${t.parentId}가 없어요(${t.id})`);
    for (const t of sorted) {
      const i = st.taxonomyTags.findIndex((x) => x.id === t.id);
      if (i >= 0) st.taxonomyTags[i] = structuredClone(t);
      else st.taxonomyTags.push(structuredClone(t));
    }
    return sorted.length;
  }

  async getTaxonomyTags(ids: string[]): Promise<TaxonomyTag[]> {
    const want = new Set(ids);
    return structuredClone(this.tagStore().taxonomyTags.filter((t) => want.has(t.id)));
  }

  async searchTaxonomyTags(opts: TaxonomySearchOpts): Promise<TaxonomyTag[]> {
    return structuredClone(searchTaxonomy(this.tagStore().taxonomyTags, opts));
  }

  async saveAutoTags(batch: AutoTagBatch): Promise<{ brandTags: number; assetTags: number; candidates: number }> {
    const st = this.tagStore();
    const at = now();
    const known = new Set(st.taxonomyTags.map((t) => t.id));
    const exhibitors = new Set(store().exhibitorGraph.exhibitors.map((e) => e.id));
    const need = (ok: boolean, msg: string) => {
      if (!ok) throw new Error(`자동 태그 저장 실패: ${msg}`);
    };
    let brandTags = 0;
    let assetTags = 0;
    for (const t of batch.brandTags) {
      need(t.evidence.length > 0, "근거 없는 태그예요");
      need(known.has(t.tagId), `없는 태그 ${t.tagId}`);
      need(exhibitors.has(t.exhibitorId), `없는 브랜드 ${t.exhibitorId}`);
      if (st.brandTags.some((x) => x.exhibitorId === t.exhibitorId && x.tagId === t.tagId)) continue;
      st.brandTags.push({
        id: uid("btag"),
        exhibitorId: t.exhibitorId,
        tagId: t.tagId,
        confidence: t.confidence,
        evidence: structuredClone(t.evidence),
        source: "auto",
        verdict: "pending",
        replacementTagId: null,
        reviewedAt: null,
        reviewedBy: null,
        taxonomyVersion: batch.taxonomyVersion,
        createdAt: at,
        updatedAt: at,
      });
      brandTags += 1;
    }
    for (const t of batch.assetTags) {
      need(known.has(t.tagId), `없는 태그 ${t.tagId}`);
      need(exhibitors.has(t.exhibitorId), `없는 브랜드 ${t.exhibitorId}`);
      if (st.assetTags.some((x) => x.assetId === t.assetId && x.tagId === t.tagId)) continue;
      st.assetTags.push({
        id: uid("atag"),
        exhibitorId: t.exhibitorId,
        assetId: t.assetId,
        tagId: t.tagId,
        confidence: t.confidence,
        evidence: structuredClone(t.evidence),
        source: "auto",
        verdict: "pending",
        replacementTagId: null,
        reviewedAt: null,
        reviewedBy: null,
        taxonomyVersion: batch.taxonomyVersion,
        createdAt: at,
        updatedAt: at,
      });
      assetTags += 1;
    }
    for (const c of batch.candidates) {
      need(!c.assetId || !!c.exhibitorId, "사진 후보엔 브랜드가 있어야 해요");
      st.tagCandidates.push({
        id: uid("tcand"),
        label: c.label,
        axis: c.axis ?? null,
        facet: c.facet ?? null,
        parentId: c.parentId ?? null,
        exhibitorId: c.exhibitorId ?? null,
        assetId: c.assetId ?? null,
        confidence: c.confidence ?? null,
        evidence: structuredClone(c.evidence),
        status: "pending",
        mergedInto: null,
        resolvedAt: null,
        resolvedBy: null,
        createdAt: at,
        updatedAt: at,
      });
    }
    return { brandTags, assetTags, candidates: batch.candidates.length };
  }

  async clearPendingAutoTags(exhibitorId: string): Promise<{ brandTags: number; assetTags: number; candidates: number }> {
    const st = this.tagStore();
    const pendingAuto = (t: { exhibitorId: string; source: string; verdict: string }) =>
      t.exhibitorId === exhibitorId && t.source === "auto" && t.verdict === "pending";
    const before = { b: st.brandTags.length, a: st.assetTags.length, c: st.tagCandidates.length };
    st.brandTags = st.brandTags.filter((t) => !pendingAuto(t));
    st.assetTags = st.assetTags.filter((t) => !pendingAuto(t));
    st.tagCandidates = st.tagCandidates.filter((c) => !(c.exhibitorId === exhibitorId && c.status === "pending"));
    return { brandTags: before.b - st.brandTags.length, assetTags: before.a - st.assetTags.length, candidates: before.c - st.tagCandidates.length };
  }

  private participantsOf(exhibitionId: string) {
    return store().exhibitorGraph.participants.filter((p) => p.exhibitionId === exhibitionId);
  }

  async listTagReviewQueue(exhibitionId: string): Promise<TagReviewQueue> {
    const st = this.tagStore();
    const participants = this.participantsOf(exhibitionId);
    return buildReviewQueue({
      exhibitionId,
      participants,
      brandTags: st.brandTags,
      assetTags: st.assetTags,
      candidates: st.tagCandidates,
    });
  }

  async listBrandTags(opts?: { exhibitorIds?: string[] }): Promise<BrandTag[]> {
    const only = opts?.exhibitorIds ? new Set(opts.exhibitorIds) : null;
    return structuredClone(this.tagStore().brandTags.filter((t) => !only || only.has(t.exhibitorId)));
  }

  async countBrandsWithPendingTags(): Promise<number> {
    const st = this.tagStore();
    return new Set([...st.brandTags, ...st.assetTags].filter((t) => t.verdict === "pending").map((t) => t.exhibitorId)).size;
  }

  async getBrandTagDetail(exhibitorId: string, exhibitionId?: string): Promise<BrandTagDetail | null> {
    const st = this.tagStore();
    const graph = store().exhibitorGraph;
    const ex = graph.exhibitors.find((e) => e.id === exhibitorId);
    if (!ex) return null;
    const p = exhibitionId ? graph.participants.find((x) => x.exhibitorId === exhibitorId && x.exhibitionId === exhibitionId) : undefined;
    const boothIds = p ? graph.assignments.filter((a) => a.participantId === p.id).map((a) => a.boothId) : [];
    const boothCodes = store()
      .booths.filter((b) => boothIds.includes(b.id) && b.code)
      .map((b) => b.code!)
      .sort();
    const brandTags = st.brandTags.filter((t) => t.exhibitorId === exhibitorId);
    const assetTags = st.assetTags.filter((t) => t.exhibitorId === exhibitorId);
    const byId = new Map(st.taxonomyTags.map((t) => [t.id, t]));
    const used = [...brandTags, ...assetTags].flatMap((t) => [t.tagId, t.replacementTagId]).filter((x): x is string => !!x);
    const usedTags = [...new Set(used)].map((id) => byId.get(id)).filter((t): t is TaxonomyTag => !!t);
    const paths = await collectTagPaths(usedTags, (ids) => this.getTaxonomyTags(ids));
    const withTag = <T extends BrandTag>(t: T) => ({
      ...structuredClone(t),
      tag: structuredClone(byId.get(t.tagId) ?? null),
      replacementTag: t.replacementTagId ? structuredClone(byId.get(t.replacementTagId) ?? null) : null,
    });
    return {
      exhibitor: { id: ex.id, name: ex.canonicalName },
      participation: p
        ? { participantId: p.id, exhibitionId: p.exhibitionId, displayName: p.displayName, boothCodes }
        : null,
      brandTags: brandTags.map(withTag),
      assetTags: assetTags.map(withTag),
      candidates: structuredClone(st.tagCandidates.filter((c) => c.exhibitorId === exhibitorId)),
      paths,
    };
  }

  private async applyVerdict<T extends BrandTag>(
    kind: TagReviewTarget,
    list: T[],
    id: string,
    input: TagVerdictInput,
    actor: string | null,
  ): Promise<TagVerdictResult<T>> {
    const row = list.find((x) => x.id === id);
    if (!row) return { ok: false, reason: "not-found" };
    if (input.verdict === "replace") {
      const [target] = await this.getTaxonomyTags([input.tagId]);
      const check = checkReplacement(row, target ?? null);
      if (!check.ok) return { ok: false, reason: "bad-tag", code: check.code, message: check.message };
    }
    const at = now();
    const plan = planVerdict(row, input, actor, at);
    Object.assign(row, plan.patch, { updatedAt: at });
    this.tagStore().tagReviewLogs.push({ id: uid("tlog"), targetKind: kind, ...plan.log });
    return { ok: true, tag: structuredClone(row) };
  }

  async setBrandTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<BrandTag>> {
    return this.applyVerdict("brand_tag", this.tagStore().brandTags, id, input, actor);
  }

  async setAssetTagVerdict(id: string, input: TagVerdictInput, actor: string | null): Promise<TagVerdictResult<AssetTag>> {
    return this.applyVerdict("asset_tag", this.tagStore().assetTags, id, input, actor);
  }

  async addBrandTag(exhibitorId: string, tagId: string, actor: string | null): Promise<TagVerdictResult<BrandTag>> {
    if (!store().exhibitorGraph.exhibitors.some((e) => e.id === exhibitorId)) return { ok: false, reason: "not-found" };
    const st = this.tagStore();
    const [target] = await this.getTaxonomyTags([tagId]);
    const plan = planAddBrandTag(
      st.brandTags.filter((t) => t.exhibitorId === exhibitorId),
      target ?? null,
    );
    if (plan.kind === "error") return { ok: false, reason: "bad-tag", code: plan.code, message: plan.message };
    if (plan.kind === "keep") return { ok: true, tag: structuredClone(plan.row) };
    if (plan.kind === "mark-correct") return this.setBrandTagVerdict(plan.row.id, { verdict: "correct" }, actor);
    const at = now();
    const row: BrandTag = {
      id: uid("btag"),
      exhibitorId,
      tagId: target!.id,
      confidence: null,
      evidence: [],
      source: "human",
      verdict: "correct",
      replacementTagId: null,
      reviewedAt: at,
      reviewedBy: actor,
      taxonomyVersion: target!.version,
      createdAt: at,
      updatedAt: at,
    };
    st.brandTags.push(row);
    st.tagReviewLogs.push({
      id: uid("tlog"),
      targetKind: "brand_tag",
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
    });
    return { ok: true, tag: structuredClone(row) };
  }

  async listTagCandidates(opts?: { status?: TagCandidateStatus[]; exhibitionId?: string; limit?: number }): Promise<TagCandidate[]> {
    let rows = [...this.tagStore().tagCandidates].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (opts?.status) rows = rows.filter((c) => opts.status!.includes(c.status));
    if (opts?.exhibitionId) {
      const ex = new Set(this.participantsOf(opts.exhibitionId).map((p) => p.exhibitorId));
      rows = rows.filter((c) => c.exhibitorId && ex.has(c.exhibitorId));
    }
    return structuredClone(rows.slice(0, opts?.limit ?? 500));
  }

  async resolveTagCandidate(id: string, resolution: TagCandidateResolution, actor: string | null): Promise<TagCandidateResult> {
    const st = this.tagStore();
    const c = st.tagCandidates.find((x) => x.id === id);
    if (!c) return { ok: false, reason: "not-found" };
    if (c.status !== "pending") return { ok: false, reason: "already-resolved", candidate: structuredClone(c) };
    const at = now();
    if (resolution.action === "merge") {
      const [target] = await this.getTaxonomyTags([resolution.tagId]);
      if (!target) return { ok: false, reason: "bad-tag", code: "NOT_FOUND", message: "태그 데이터베이스에 없는 태그예요" };
      if (target.deprecatedBy) return { ok: false, reason: "bad-tag", code: "CONFLICT", message: "더 쓰지 않는 태그예요. 대체 태그를 골라 주세요" };
      if (!target.selectable) return { ok: false, reason: "bad-tag", code: "CONFLICT", message: "묶음용 태그라 붙일 수 없어요. 아래 단계 태그를 골라 주세요" };
      // 후보가 나온 브랜드나 사진에 합친 태그를 사람 태그(맞음)로 붙인다. 이미 있으면 맞음으로.
      if (c.exhibitorId) {
        const list: BrandTag[] = c.assetId ? st.assetTags : st.brandTags;
        const existing = c.assetId
          ? st.assetTags.find((x) => x.assetId === c.assetId && x.tagId === target.id)
          : st.brandTags.find((x) => x.exhibitorId === c.exhibitorId && x.tagId === target.id);
        if (existing) Object.assign(existing, { verdict: "correct", replacementTagId: null, reviewedAt: at, reviewedBy: actor, updatedAt: at });
        else
          list.push({
            id: uid(c.assetId ? "atag" : "btag"),
            exhibitorId: c.exhibitorId,
            ...(c.assetId ? { assetId: c.assetId } : {}),
            tagId: target.id,
            confidence: null,
            evidence: structuredClone(c.evidence),
            source: "human",
            verdict: "correct",
            replacementTagId: null,
            reviewedAt: at,
            reviewedBy: actor,
            taxonomyVersion: target.version,
            createdAt: at,
            updatedAt: at,
          } as AssetTag);
      }
      c.mergedInto = target.id;
    }
    c.status = resolution.action === "accept" ? "accepted" : resolution.action === "reject" ? "rejected" : "merged";
    c.resolvedAt = at;
    c.resolvedBy = actor;
    c.updatedAt = at;
    st.tagReviewLogs.push({
      id: uid("tlog"),
      targetKind: "tag_candidate",
      targetId: c.id,
      exhibitorId: c.exhibitorId,
      tagId: null,
      verdict: c.status as TagReviewLog["verdict"],
      replacementTagId: c.mergedInto,
      priorVerdict: "pending",
      priorSource: "auto",
      priorConfidence: c.confidence,
      actor,
      createdAt: at,
    });
    return { ok: true, candidate: structuredClone(c) };
  }

  /** 검토 기록(테스트용 읽기). 인터페이스 밖이다. */
  _tagReviewLogs(): TagReviewLog[] {
    return structuredClone(this.tagStore().tagReviewLogs);
  }

  // 할 일 틀과 박람회별 제안(0081). HMR로 살아남은 옛 store엔 칸이 없을 수 있다.
  private opsTemplates(): OpsTemplate[] {
    const st = store();
    st.opsTemplates ??= seedOpsTemplates();
    return st.opsTemplates;
  }

  private opsPlans(): OpsFairPlan[] {
    const st = store();
    st.opsPlans ??= [];
    return st.opsPlans;
  }

  async listOpsTemplates(): Promise<OpsTemplate[]> {
    return structuredClone(
      [...this.opsTemplates()].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    );
  }

  async getOpsTemplate(id: string): Promise<OpsTemplate | null> {
    const t = this.opsTemplates().find((x) => x.id === id);
    return t ? structuredClone(t) : null;
  }

  async createOpsTemplate(input: OpsTemplateInput): Promise<OpsTemplate> {
    const list = this.opsTemplates();
    // DB의 ops_template_name_uq와 같은 규칙.
    if (list.some((t) => t.name === input.name)) throw new Error("틀 저장 실패: 같은 이름의 틀이 있어요");
    if (input.isDefault) for (const t of list) t.isDefault = false;
    const at = now();
    const row: OpsTemplate = {
      id: uid("tpl"),
      name: input.name,
      steps: structuredClone(input.steps),
      isDefault: input.isDefault ?? false,
      position: input.position ?? Math.max(-1, ...list.map((t) => t.position)) + 1,
      createdAt: at,
      updatedAt: at,
    };
    list.push(row);
    return structuredClone(row);
  }

  async updateOpsTemplate(id: string, input: Partial<OpsTemplateInput>): Promise<OpsTemplate | null> {
    const list = this.opsTemplates();
    const t = list.find((x) => x.id === id);
    if (!t) return null;
    if (input.name !== undefined && list.some((x) => x.id !== id && x.name === input.name)) {
      throw new Error("틀 저장 실패: 같은 이름의 틀이 있어요");
    }
    if (input.isDefault) for (const x of list) x.isDefault = false;
    if (input.name !== undefined) t.name = input.name;
    if (input.steps !== undefined) t.steps = structuredClone(input.steps);
    if (input.isDefault !== undefined) t.isDefault = input.isDefault;
    if (input.position !== undefined) t.position = input.position;
    t.updatedAt = now();
    return structuredClone(t);
  }

  async deleteOpsTemplate(id: string): Promise<boolean> {
    const list = this.opsTemplates();
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    list.splice(i, 1);
    for (const p of this.opsPlans()) if (p.templateId === id) p.templateId = null; // on delete set null
    return true;
  }

  async getOpsFairPlan(exhibitionId: string): Promise<OpsFairPlan | null> {
    const p = this.opsPlans().find((x) => x.exhibitionId === exhibitionId);
    return p ? structuredClone(p) : null;
  }

  async listOpsFairPlans(): Promise<OpsFairPlan[]> {
    return structuredClone(this.opsPlans());
  }

  async saveOpsFairPlan(exhibitionId: string, patch: OpsFairPlanPatch): Promise<OpsFairPlan> {
    const list = this.opsPlans();
    // 같은 밀리초에 두 번 고쳐도 updatedAt이 앞으로 가게(워커가 이 시각을 비교한다).
    const prev = list.find((x) => x.exhibitionId === exhibitionId);
    const at = prev && now() <= prev.updatedAt ? new Date(Date.parse(prev.updatedAt) + 1).toISOString() : now();
    let p = prev;
    if (!p) {
      p = {
        exhibitionId,
        templateId: null,
        status: "proposed",
        skipped: [],
        slackTs: null,
        confirmedAt: null,
        confirmedBy: null,
        createdAt: at,
        updatedAt: at,
      };
      list.push(p);
    }
    if (patch.templateId !== undefined) p.templateId = patch.templateId;
    if (patch.skipped !== undefined) p.skipped = [...patch.skipped];
    if (patch.slackTs !== undefined) p.slackTs = patch.slackTs;
    if (patch.status !== undefined && patch.status !== p.status) {
      p.status = patch.status;
      p.confirmedAt = patch.status === "confirmed" ? at : null;
      p.confirmedBy = patch.status === "confirmed" ? (patch.confirmedBy ?? null) : null;
    }
    p.updatedAt = at;
    return structuredClone(p);
  }

  // 인스타 카드뉴스 편(0084). HMR로 살아남은 옛 store엔 칸이 없을 수 있다.
  private cardNewsStore() {
    const st = store();
    st.cardNewsEpisodes ??= [];
    st.cardNewsBrands ??= [];
    return st as Store & Required<Pick<Store, "cardNewsEpisodes" | "cardNewsBrands">>;
  }

  private cardNewsWithBrands(e: Omit<CardNewsEpisode, "brands">): CardNewsEpisode {
    const st = this.cardNewsStore();
    const names = new Map(st.exhibitorGraph.participants.map((p) => [p.id, p.displayName]));
    const brands = st.cardNewsBrands
      .filter((b) => b.episodeId === e.id)
      // mock은 늘 0111이 적용된 모양이다(예전 가짜 줄엔 칸이 없어 빈 값으로 채운다).
      .map((b) => ({ confirmBasis: null, notifiedAt: null, notifiedVia: null, ...b, name: names.get(b.participantId) ?? "" }))
      .sort(compareCardNewsBrands);
    return structuredClone({ postNotifySkip: false, ...e, brands });
  }

  async recordBotHeartbeat(row: NewBotHeartbeat): Promise<void> {
    mockHeartbeats.push({ ...row, id: `hb_${mockHeartbeats.length + 1}`, finishedAt: row.finishedAt ?? new Date().toISOString() });
  }

  async listBotHeartbeats(opts: { since: string; limit?: number; bot?: string; kind?: BotHeartbeat["kind"] }): Promise<BotHeartbeat[]> {
    return mockHeartbeats
      .filter((h) => h.finishedAt >= opts.since && (!opts.bot || h.bot === opts.bot) && (!opts.kind || h.kind === opts.kind))
      .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
      .slice(0, opts.limit ?? 2000)
      .map((h) => ({ ...h }));
  }

  async listDevItemDeferrals(): Promise<DevItemDeferral[]> {
    return mockDeferrals.map((d) => ({ ...d }));
  }

  async setDevItemDeferral(itemKey: string, deferred: boolean, input: { label: string | null; actor: string | null }): Promise<void> {
    const i = mockDeferrals.findIndex((d) => d.itemKey === itemKey);
    if (i >= 0) mockDeferrals.splice(i, 1);
    if (deferred) mockDeferrals.push({ itemKey, label: input.label, deferredBy: input.actor, deferredAt: new Date().toISOString() });
  }

  async recordTestflightBuilds(rows: (Omit<TestflightBuildRow, "recordedAt"> & { host: string | null })[]): Promise<number> {
    let n = 0;
    for (const r of rows) {
      if (mockTestflight.some((b) => b.id === r.id)) continue;
      mockTestflight.push({ id: r.id, build: r.build, version: r.version, uploadedAt: r.uploadedAt, recordedAt: new Date().toISOString() });
      n++;
    }
    return n;
  }

  async latestTestflightBuild(): Promise<TestflightBuildRow | null> {
    const b = [...mockTestflight].sort((x, y) => y.uploadedAt.localeCompare(x.uploadedAt))[0];
    return b ? { ...b } : null;
  }

  async tableExists(): Promise<boolean> {
    return true;
  }

  async listCardNewsEpisodes(opts?: { exhibitionId?: string }): Promise<CardNewsEpisode[]> {
    return this.cardNewsStore()
      .cardNewsEpisodes.filter((e) => !opts?.exhibitionId || e.exhibitionId === opts.exhibitionId)
      .sort((a, b) => a.exhibitionId.localeCompare(b.exhibitionId) || a.no - b.no)
      .map((e) => this.cardNewsWithBrands(e));
  }

  async getCardNewsEpisode(id: string): Promise<CardNewsEpisode | null> {
    const e = this.cardNewsStore().cardNewsEpisodes.find((x) => x.id === id);
    return e ? this.cardNewsWithBrands(e) : null;
  }

  async upsertCardNewsEpisode(exhibitionId: string, no: number, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode> {
    const st = this.cardNewsStore();
    // DB FK와 같은 규칙: 없는 박람회엔 만들지 않는다.
    if (!st.exhibitions.some((x) => x.id === exhibitionId)) throw new Error(`카드뉴스 편 저장 실패: 박람회 ${exhibitionId}가 없어요`);
    let e = st.cardNewsEpisodes.find((x) => x.exhibitionId === exhibitionId && x.no === no);
    if (!e) {
      if (!patch.title) throw new Error("카드뉴스 편 저장 실패: 새 편엔 제목이 있어야 해요");
      const at = now();
      e = {
        id: uid("cne"),
        exhibitionId,
        no,
        title: patch.title,
        status: "planning",
        slideCount: null,
        plannedAt: null,
        postedAt: null,
        permalink: null,
        mediaId: null,
        exportDir: null,
        note: null,
        publishVia: null,
        slidesSeen: null,
        postNotifySkip: false,
        createdAt: at,
        updatedAt: at,
      };
      st.cardNewsEpisodes.push(e);
    }
    applyCardNewsPatch(e, patch);
    e.updatedAt = now();
    return this.cardNewsWithBrands(e);
  }

  async updateCardNewsEpisode(id: string, patch: CardNewsEpisodePatch): Promise<CardNewsEpisode | null> {
    const e = this.cardNewsStore().cardNewsEpisodes.find((x) => x.id === id);
    if (!e) return null;
    applyCardNewsPatch(e, patch);
    e.updatedAt = now();
    return this.cardNewsWithBrands(e);
  }

  async upsertCardNewsEpisodeBrand(
    episodeId: string,
    participantId: string,
    patch: CardNewsBrandPatch,
  ): Promise<CardNewsEpisodeBrand | null> {
    const st = this.cardNewsStore();
    if (!st.cardNewsEpisodes.some((x) => x.id === episodeId)) return null;
    // DB FK와 같은 규칙: 없는 출전은 넣지 않는다.
    const p = st.exhibitorGraph.participants.find((x) => x.id === participantId);
    if (!p) throw new Error(`카드뉴스 브랜드 저장 실패: 출전 ${participantId}가 없어요`);
    let b = st.cardNewsBrands.find((x) => x.episodeId === episodeId && x.participantId === participantId);
    if (!b) {
      b = { episodeId, participantId, slideNo: null, confirm: "not_sent", confirmBasis: null, notifiedAt: null, notifiedVia: null, note: null, updatedAt: now() };
      st.cardNewsBrands.push(b);
    }
    if (patch.slideNo !== undefined) b.slideNo = patch.slideNo;
    if (patch.confirm !== undefined) b.confirm = patch.confirm;
    if (patch.confirmBasis !== undefined) b.confirmBasis = patch.confirmBasis;
    if (patch.notifiedAt !== undefined) b.notifiedAt = patch.notifiedAt;
    if (patch.notifiedVia !== undefined) b.notifiedVia = patch.notifiedVia;
    if (patch.note !== undefined) b.note = patch.note;
    b.updatedAt = now();
    return structuredClone({ confirmBasis: null, notifiedAt: null, notifiedVia: null, ...b, name: p.displayName });
  }

  async deleteCardNewsEpisode(id: string): Promise<boolean> {
    const st = this.cardNewsStore();
    const i = st.cardNewsEpisodes.findIndex((x) => x.id === id);
    if (i < 0) return false;
    st.cardNewsEpisodes.splice(i, 1);
    // DB FK on delete cascade와 같게 브랜드 줄도 지운다.
    st.cardNewsBrands = st.cardNewsBrands.filter((b) => b.episodeId !== id);
    return true;
  }

  async deleteCardNewsEpisodeBrand(episodeId: string, participantId: string): Promise<boolean> {
    const st = this.cardNewsStore();
    const before = st.cardNewsBrands.length;
    st.cardNewsBrands = st.cardNewsBrands.filter((b) => !(b.episodeId === episodeId && b.participantId === participantId));
    return st.cardNewsBrands.length < before;
  }

  async recordChanges(entries: ChangeEntry[]): Promise<void> {
    for (const e of entries) await this.recordChange(e);
  }

  async recordChange(entry: ChangeEntry): Promise<void> {
    if (Object.keys(entry.fieldDiffs).length === 0) return; // 바뀐 게 없으면 안 남긴다
    store().changes.push({
      id: uid("chg"),
      entity: entry.entity,
      entityId: entry.entityId,
      scopeId: entry.scopeId ?? null,
      source: entry.source,
      actor: entry.actor ?? null,
      fieldDiffs: entry.fieldDiffs,
      reason: entry.reason ?? null,
      createdAt: now(),
    });
  }

  async listChanges(opts?: {
    id?: string;
    entity?: string;
    entityId?: string;
    scopeId?: string;
    limit?: number;
  }): Promise<ChangeRecord[]> {
    // 같은 밀리초에 여러 건이 들어오면(인입은 흔하다) createdAt만으론 못 가른다.
    // 삽입 역순을 기준으로 두고 안정 정렬해 "최신 먼저"를 보장한다.
    let rows = [...store().changes]
      .reverse()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (opts?.id) rows = rows.filter((r) => r.id === opts.id);
    if (opts?.entity) rows = rows.filter((r) => r.entity === opts.entity);
    if (opts?.entityId) rows = rows.filter((r) => r.entityId === opts.entityId);
    if (opts?.scopeId) rows = rows.filter((r) => r.scopeId === opts.scopeId);
    return rows.slice(0, opts?.limit ?? 100);
  }

  async insertBoothEnrichments(items: { boothId: string; input: BoothEnrichmentPatch }[]): Promise<void> {
    for (const { boothId, input } of items) await this.upsertBoothEnrichment(boothId, input);
  }

  async upsertBoothEnrichment(
    boothId: string,
    input: BoothEnrichmentPatch,
    audit?: AuditContext,
  ): Promise<void> {
    const b = store().booths.find((x) => x.id === boothId);
    if (!b) return;
    if (audit) {
      await this.recordChange({
        entity: "booth_enrichment",
        entityId: boothId,
        scopeId: b.exhibitionId,
        source: audit.source,
        actor: audit.actor,
        reason: audit.reason,
        fieldDiffs: diffFields(
          (b.enrichment ?? null) as Record<string, unknown> | null,
          input as unknown as Record<string, unknown>,
          AUDIT_SPECS.booth_enrichment.fields,
        ),
      });
    }
    // undefined인 필드는 안 건드린다(supabase와 같은 규칙).
    const keep = <T>(v: T | undefined, cur: T | undefined): T | undefined =>
      v === undefined ? cur : v;
    b.enrichment = {
      ...(b.enrichment ?? { goodsKeywords: [], themeTags: [] }),
      summary: keep(input.summary, b.enrichment?.summary) || undefined,
      // undefined면 기존 값을 그대로 둔다(supabase upsert와 같은 규칙).
      roamInterpretation:
        input.roamInterpretation === undefined
          ? b.enrichment?.roamInterpretation
          : input.roamInterpretation || undefined,
      sourceUrl:
        input.sourceUrl === undefined
          ? b.enrichment?.sourceUrl
          : input.sourceUrl || undefined,
      valueTags: keep(input.valueTags, b.enrichment?.valueTags)?.length
        ? keep(input.valueTags, b.enrichment?.valueTags)
        : undefined,
      recommendationReasons: Object.keys(
        keep(input.recommendationReasons, b.enrichment?.recommendationReasons) ?? {},
      ).length
        ? keep(input.recommendationReasons, b.enrichment?.recommendationReasons)
        : undefined,
      thingsToDo: keep(input.thingsToDo, b.enrichment?.thingsToDo)?.length
        ? keep(input.thingsToDo, b.enrichment?.thingsToDo)
        : undefined,
      timing: keep(input.timing, b.enrichment?.timing)?.length
        ? keep(input.timing, b.enrichment?.timing)
        : undefined,
      memoryHooks: keep(input.memoryHooks, b.enrichment?.memoryHooks)?.length
        ? keep(input.memoryHooks, b.enrichment?.memoryHooks)
        : undefined,
    };
  }

  async deleteBooth(id: string) {
    const s = store();
    const i = s.booths.findIndex((b) => b.id === id);
    if (i < 0) return false;
    s.booths.splice(i, 1);
    return true;
  }

  async listCategories(): Promise<Category[]> {
    return store().categories;
  }

  async createHall(exhibitionId: string, name: string): Promise<Hall> {
    const halls = store().halls;
    const hall: Hall = {
      id: uid("hall"),
      exhibitionId,
      name,
      floor: 1,
      sort: halls.filter((h) => h.exhibitionId === exhibitionId).length,
    };
    halls.push(hall);
    return hall;
  }

  async createCategory(input: {
    slug: string;
    name: string;
    color?: string;
    icon?: string;
  }): Promise<Category> {
    const category: Category = {
      id: uid("cat"),
      slug: input.slug,
      name: input.name,
      color: input.color ?? "#6b7280",
      icon: input.icon ?? "tag",
    };
    store().categories.push(category);
    return category;
  }

  async listHalls(exhibitionId: string): Promise<Hall[]> {
    return store()
      .halls.filter((h) => h.exhibitionId === exhibitionId)
      .sort((a, b) => a.sort - b.sort);
  }

  async listEvents(
    slug: string,
    opts?: { boothId?: string; from?: string; to?: string },
  ): Promise<BoothEvent[]> {
    const ex = store().exhibitions.find((e) => e.slug === slug);
    if (!ex) return [];
    const boothIds = new Set(
      store()
        .booths.filter((b) => b.exhibitionId === ex.id)
        .map((b) => b.id),
    );
    let list = store().events.filter((e) => boothIds.has(e.boothId));
    if (opts?.boothId) list = list.filter((e) => e.boothId === opts.boothId);
    if (opts?.from) list = list.filter((e) => e.endTime >= opts.from!);
    if (opts?.to) list = list.filter((e) => e.startTime <= opts.to!);
    return list.sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  async createEvent(input: EventInput): Promise<BoothEvent> {
    const ev: BoothEvent = { id: uid("ev"), ...input };
    store().events.push(ev);
    return ev;
  }

  async updateEvent(id: string, input: Partial<EventInput>) {
    const ev = store().events.find((e) => e.id === id);
    if (!ev) return null;
    Object.assign(ev, input);
    return ev;
  }

  async deleteEvent(id: string) {
    const s = store();
    const i = s.events.findIndex((e) => e.id === id);
    if (i < 0) return false;
    s.events.splice(i, 1);
    return true;
  }

  async getWelcomeKit(boothId: string) {
    return store().welcomeKits.find((w) => w.boothId === boothId) ?? null;
  }

  async upsertWelcomeKit(
    boothId: string,
    input: WelcomeKitInput,
  ): Promise<WelcomeKit> {
    const s = store();
    let w = s.welcomeKits.find((x) => x.boothId === boothId);
    if (!w) {
      w = { boothId, ...input };
      s.welcomeKits.push(w);
    } else {
      Object.assign(w, input);
    }
    return w;
  }

  async listReviews(
    boothId: string,
    opts?: { cursor?: string; limit?: number },
  ) {
    const all = store()
      .reviews.filter((r) => r.boothId === boothId)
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
    const review: Review = {
      id: uid("rv"),
      boothId,
      userId,
      createdAt: now(),
      ...input,
    };
    store().reviews.push(review);
    return review;
  }

  async createSession(exhibitionId: string): Promise<VisitorSession> {
    const session: VisitorSession = {
      id: uid("sess"),
      exhibitionId,
      createdAt: now(),
      lastSeenAt: now(),
    };
    store().sessions.push(session);
    return session;
  }

  async getSession(id: string) {
    return store().sessions.find((s) => s.id === id) ?? null;
  }

  async getPreference(sessionId: string) {
    return store().preferences.find((p) => p.sessionId === sessionId) ?? null;
  }

  async savePreference(
    sessionId: string,
    input: UserPreferenceInput,
  ): Promise<UserPreference> {
    const s = store();
    let p = s.preferences.find((x) => x.sessionId === sessionId);
    if (!p) {
      p = { sessionId, ...input, updatedAt: now() };
      s.preferences.push(p);
    } else {
      Object.assign(p, input, { updatedAt: now() });
    }
    return p;
  }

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
    const route: RoutePlan = {
      id: uid("route"),
      sessionId,
      userId,
      exhibitionId,
      createdAt: now(),
      status: "active",
      visitedBoothIds: [],
      isPublic: false,
      title,
      ...plan,
    };
    store().routes.push(route);
    return route;
  }

  async getRoute(id: string) {
    return store().routes.find((r) => r.id === id) ?? null;
  }

  async listMyRoutes(owner: {
    sessionId: string;
    userId?: string;
  }): Promise<RoutePlan[]> {
    return store()
      .routes.filter(
        (r) =>
          r.title != null &&
          (owner.userId
            ? r.userId === owner.userId
            : r.sessionId === owner.sessionId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteRoute(
    id: string,
    owner: { sessionId: string; userId?: string },
  ): Promise<boolean> {
    const routes = store().routes;
    const i = routes.findIndex(
      (r) =>
        r.id === id &&
        ((owner.userId && r.userId === owner.userId) ||
          r.sessionId === owner.sessionId),
    );
    if (i === -1) return false;
    routes.splice(i, 1);
    return true;
  }

  async patchRoute(id: string, patch: RoutePatch): Promise<RoutePlan | null> {
    const r = store().routes.find((x) => x.id === id);
    if (!r) return null;
    if (patch.currentBoothId !== undefined)
      r.currentBoothId = patch.currentBoothId;
    if (patch.visitedBoothIds !== undefined)
      r.visitedBoothIds = patch.visitedBoothIds;
    if (patch.status !== undefined) r.status = patch.status;
    if (patch.boothIds !== undefined) r.boothIds = patch.boothIds;
    if (patch.legs !== undefined) r.legs = patch.legs;
    if (patch.estimatedMinutes !== undefined)
      r.estimatedMinutes = patch.estimatedMinutes;
    return r;
  }

  async listBookmarks(userId: string) {
    return store().bookmarks.filter((b) => b.userId === userId);
  }

  async addBookmark(userId: string, input: BookmarkInput): Promise<Bookmark> {
    const s = store();
    const existing = s.bookmarks.find(
      (b) =>
        b.userId === userId &&
        b.targetType === input.targetType &&
        b.targetId === input.targetId,
    );
    if (existing) return existing;
    const bm: Bookmark = {
      id: uid("bm"),
      userId,
      createdAt: now(),
      ...input,
    };
    s.bookmarks.push(bm);
    return bm;
  }

  async removeBookmark(userId: string, input: BookmarkInput) {
    const s = store();
    const i = s.bookmarks.findIndex(
      (b) =>
        b.userId === userId &&
        b.targetType === input.targetType &&
        b.targetId === input.targetId,
    );
    if (i < 0) return false;
    s.bookmarks.splice(i, 1);
    return true;
  }

  async listPosts(
    exhibitionId: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<Paginated<CommunityPost>> {
    const reportCount = new Map<string, number>();
    for (const r of store().reports) {
      reportCount.set(r.postId, (reportCount.get(r.postId) ?? 0) + 1);
    }
    const list = store()
      .posts.filter(
        (p) =>
          p.exhibitionId === exhibitionId &&
          (reportCount.get(p.id) ?? 0) < REPORT_HIDE_THRESHOLD,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return paginate(list, opts?.cursor, opts?.limit ?? 50);
  }

  async createPost(
    userId: string,
    exhibitionId: string,
    input: CommunityPostInput,
  ): Promise<CommunityPost> {
    const post: CommunityPost = {
      id: uid("cp"),
      exhibitionId,
      userId,
      authorName: input.authorName,
      body: input.body,
      boothId: input.boothId,
      mediaUrl: input.mediaUrl,
      mediaType: input.mediaType,
      mediaPublicId: input.mediaPublicId,
      createdAt: now(),
    };
    store().posts.push(post);
    return post;
  }

  async getPost(id: string): Promise<CommunityPost | null> {
    return store().posts.find((p) => p.id === id) ?? null;
  }

  async deletePost(id: string, userId: string): Promise<DeletePostResult> {
    const posts = store().posts;
    const i = posts.findIndex((p) => p.id === id && p.userId === userId);
    if (i === -1) return { deleted: false };
    const [removed] = posts.splice(i, 1);
    return {
      deleted: true,
      mediaPublicId: removed.mediaPublicId,
      mediaType: removed.mediaType,
    };
  }

  async reportPost(
    postId: string,
    sessionId: string,
    reason?: string,
  ): Promise<ReportResult> {
    const post = store().posts.find((p) => p.id === postId);
    if (!post) return { ok: false, already: false };
    const reports = store().reports;
    if (reports.some((r) => r.postId === postId && r.sessionId === sessionId)) {
      return { ok: true, already: true };
    }
    reports.push({
      id: uid("rep"),
      postId,
      sessionId,
      reason,
      createdAt: now(),
    });
    return { ok: true, already: false };
  }

  // --- route sharing -------------------------------------------------------

  async publishRoute(
    id: string,
    input: RoutePublishInput & { shareId: string; userId?: string },
  ): Promise<RoutePlan | null> {
    const r = store().routes.find((x) => x.id === id);
    if (!r) return null;
    r.title = input.title;
    r.isPublic = input.isPublic;
    r.shareId = r.shareId ?? input.shareId;
    if (input.userId && !r.userId) r.userId = input.userId;
    return r;
  }

  async getRouteByShareId(shareId: string): Promise<RoutePlan | null> {
    return store().routes.find((r) => r.shareId === shareId) ?? null;
  }

  async listPublicRoutes(exhibitionId: string): Promise<SharedRoute[]> {
    const userById = new Map(store().users.map((u) => [u.id, u]));
    return store()
      .routes.filter(
        (r) => r.exhibitionId === exhibitionId && r.isPublic && r.shareId,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        id: r.id,
        shareId: r.shareId!,
        title: r.title ?? "이름 없는 동선",
        exhibitionId: r.exhibitionId,
        ownerNickname: r.userId
          ? (userById.get(r.userId)?.nickname ?? "익명")
          : "익명",
        boothIds: r.boothIds,
        estimatedMinutes: r.estimatedMinutes,
        createdAt: r.createdAt,
      }));
  }

  async boothHeatmap(exhibitionId: string): Promise<{
    booths: Record<string, number>;
    pairs: { from: string; to: string; count: number }[];
  }> {
    const booths: Record<string, number> = {};
    const pairs = new Map<string, number>();
    for (const r of store().routes) {
      if (r.exhibitionId !== exhibitionId) continue;
      const ids = r.boothIds;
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

  async createUser(nickname: string): Promise<User> {
    const user: User = { id: uid("user"), nickname, createdAt: now() };
    store().users.push(user);
    return user;
  }

  async listUsers(opts?: { limit?: number; offset?: number }): Promise<User[]> {
    const rows = [...store().users].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const offset = opts?.offset ?? 0;
    const sliced = rows.slice(offset);
    return opts?.limit ? sliced.slice(0, opts.limit) : sliced;
  }

  async deleteUser(id: string): Promise<boolean> {
    const s = store();
    const i = s.users.findIndex((u) => u.id === id);
    if (i < 0) return false;
    s.users.splice(i, 1);
    // supabase의 cascade와 직접 정리를 흉내낸다.
    s.notes = s.notes.filter((n) => n.userId !== id);
    s.userSignals = s.userSignals.filter((x) => x.userId !== id);
    s.userBrains.delete(id);
    s.bookmarks = s.bookmarks.filter((b) => b.userId !== id);
    s.brandHearts = s.brandHearts.filter((h) => h.userId !== id);
    s.pushDevices = s.pushDevices.filter((d) => d.userId !== id);
    s.appleRefreshTokens.delete(id);
    s.notificationLogs = s.notificationLogs.filter((n) => n.userId !== id);
    s.notificationPrefs = s.notificationPrefs.filter((p) => p.userId !== id);
    for (const a of s.analytics) if (a.userId === id) a.userId = null;
    return true;
  }

  async getAuthUserIds(): Promise<string[]> {
    return [];
  }

  async saveAppleRefreshToken(userId: string, refreshToken: string): Promise<void> {
    store().appleRefreshTokens.set(userId, refreshToken);
  }

  async getAppleRefreshToken(userId: string): Promise<string | null> {
    return store().appleRefreshTokens.get(userId) ?? null;
  }

  async getUser(id: string): Promise<User | null> {
    return store().users.find((u) => u.id === id) ?? null;
  }

  async getUserByNickname(nickname: string): Promise<User | null> {
    const lower = nickname.toLowerCase();
    return (
      store().users.find((u) => u.nickname.toLowerCase() === lower) ?? null
    );
  }

  async updateNickname(id: string, nickname: string): Promise<User | null> {
    const user = store().users.find((u) => u.id === id);
    if (!user) return null;
    user.nickname = nickname;
    return user;
  }

  async getUserByProvider(
    provider: string,
    providerAccountId: string,
  ): Promise<User | null> {
    return (
      store().users.find(
        (u) =>
          u.provider === provider && u.providerAccountId === providerAccountId,
      ) ?? null
    );
  }

  async createOAuthUser(identity: OAuthIdentity): Promise<User> {
    const user: User = {
      id: identity.id ?? uid("user"),
      nickname: identity.nickname,
      createdAt: now(),
      provider: identity.provider,
      email: identity.email,
      avatarUrl: identity.avatarUrl,
    };
    // Mock store keeps the provider link on the record for lookup.
    store().users.push({
      ...user,
      providerAccountId: identity.providerAccountId,
    } as User & { providerAccountId: string });
    return user;
  }

  // --- booth notes ---------------------------------------------------------

  async listNotes(userId: string): Promise<BoothNote[]> {
    return store()
      .notes.filter((n) => n.userId === userId)
      .map((n) => ({ ...n, heart: heartOf(n), visited: !!n.visitedAt }));
  }

  async upsertNote(
    userId: string,
    boothId: string,
    input: BoothNoteInput,
    judgedClass: "confident" | "uncertain" | null | undefined,
  ): Promise<BoothNote> {
    const s = store();
    const n = s.notes.find((x) => x.userId === userId && x.boothId === boothId);
    const existing: NoteState | null = n
      ? {
          interest: n.interest ?? null,
          heartedAt: n.heartedAt ?? null,
          verdict: n.verdict ?? null,
          verdictAt: n.verdictAt ?? null,
          visitedAt: n.visitedAt ?? null,
          memo: n.memo ?? null,
          photos: n.photos ?? [],
        }
      : null;
    // supabase 구현과 같은 규칙 하나(lib/notes/apply.ts)를 쓴다.
    const { next, empty } = applyNoteInput(existing, input, now());
    if (empty) {
      s.notes = s.notes.filter((x) => x !== n);
      return { userId, boothId, heart: false, visited: false, updatedAt: now() };
    }
    const out: BoothNote = {
      userId,
      boothId,
      interest: next.interest ?? undefined,
      heartedAt: next.heartedAt ?? undefined,
      heart: heartOf(next),
      verdict: next.verdict ?? undefined,
      verdictAt: next.verdictAt ?? undefined,
      visitedAt: next.visitedAt ?? undefined,
      visited: !!next.visitedAt,
      memo: next.memo ?? undefined,
      photos: next.photos,
      // judgedClass가 undefined면 판정 필드를 안 건드린다.
      judgedClass:
        judgedClass === undefined ? n?.judgedClass : (judgedClass ?? undefined),
      updatedAt: now(),
    };
    if (n) Object.assign(n, out);
    else s.notes.push(out);
    return n ?? out;
  }

  async listNotesWithContext(userId: string): Promise<NoteWithContext[]> {
    const st = store();
    const notes = await this.listNotes(userId);
    const links = await this.listPrimaryBrandLinks(notes.map((n) => n.boothId));
    const names = await this.getExhibitorNames(Object.values(links).map((l) => l.exhibitorId));
    return notes.map((n) => {
      const raw = st.booths.find((x) => x.id === n.boothId);
      const rawEx = raw && st.exhibitions.find((x) => x.id === raw.exhibitionId);
      // 서비스에 안 올린 행사(0101)의 노트는 본문만 두고 행사에 붙은 정보를 뺀다.
      const hidden = !!rawEx && !isExhibitionPublished(rawEx);
      const b = hidden ? undefined : raw;
      const e = hidden ? undefined : rawEx;
      const l = hidden ? undefined : links[n.boothId];
      return {
        ...n,
        booth: b
          ? { id: b.id, name: b.name, code: b.code, kind: b.kind, categoryId: b.categoryId, hallId: b.hallId }
          : null,
        exhibition: e
          ? { id: e.id, slug: e.slug, name: e.name, venue: e.venue, startDate: e.startDate, endDate: e.endDate }
          : null,
        brand: l ? { exhibitorId: l.exhibitorId, participantId: l.participantId, name: names[l.exhibitorId] ?? "" } : null,
      };
    });
  }

  async upsertPushDevice(input: {
    token: string;
    environment: "sandbox" | "production";
    userId: string | null;
    anonId?: string;
    appVersion?: string;
  }): Promise<PushDevice> {
    const st = store();
    const at = now();
    let d = st.pushDevices.find((x) => x.token === input.token);
    if (!d) {
      d = { id: uid("pd"), token: input.token, platform: "ios", environment: input.environment, userId: null, createdAt: at, lastSeenAt: at };
      st.pushDevices.push(d);
    }
    Object.assign(d, {
      environment: input.environment,
      userId: input.userId,
      anonId: input.anonId,
      appVersion: input.appVersion,
      lastSeenAt: at,
      revokedAt: undefined,
    });
    return { ...d };
  }

  async revokePushDevice(token: string): Promise<boolean> {
    const d = store().pushDevices.find((x) => x.token === token);
    if (!d) return false;
    d.revokedAt = now();
    return true;
  }

  async listBrandHearts(userId: string): Promise<BrandHeart[]> {
    return store()
      .brandHearts.filter((h) => h.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((h) => ({ ...h }));
  }

  async addBrandHeart(
    userId: string,
    exhibitorId: string,
    source: BrandHeartSource = "direct",
  ): Promise<BrandHeart | null> {
    const st = store();
    if (!st.exhibitorGraph.exhibitors.some((e) => e.id === exhibitorId)) return null;
    const have = st.brandHearts.find((h) => h.userId === userId && h.exhibitorId === exhibitorId);
    if (have) {
      if (source === "direct" && have.source === "booth") have.source = "direct";
      return { ...have };
    }
    const h: BrandHeart = { userId, exhibitorId, createdAt: now(), source };
    st.brandHearts.push(h);
    return { ...h };
  }

  async removeBrandHeart(
    userId: string,
    exhibitorId: string,
    opts?: { onlySource?: BrandHeartSource },
  ): Promise<boolean> {
    const st = store();
    const before = st.brandHearts.length;
    st.brandHearts = st.brandHearts.filter(
      (h) =>
        !(
          h.userId === userId &&
          h.exhibitorId === exhibitorId &&
          (!opts?.onlySource || h.source === opts.onlySource)
        ),
    );
    return st.brandHearts.length < before;
  }

  async getExhibitorNames(exhibitorIds: string[]): Promise<Record<string, string>> {
    const want = new Set(exhibitorIds);
    return Object.fromEntries(
      store()
        .exhibitorGraph.exhibitors.filter((e) => want.has(e.id))
        .map((e) => [e.id, e.canonicalName]),
    );
  }

  async listUpcomingParticipations(
    exhibitorIds: string[],
    today: string,
  ): Promise<UpcomingParticipation[]> {
    const st = store();
    const gph = st.exhibitorGraph;
    const want = new Set(exhibitorIds);
    const out: UpcomingParticipation[] = [];
    for (const p of gph.participants) {
      if (!want.has(p.exhibitorId)) continue;
      const e = st.exhibitions.find((x) => x.id === p.exhibitionId);
      if (!e || e.endDate < today || !isExhibitionPublished(e)) continue;
      const a = gph.assignments.find((x) => x.participantId === p.id && x.role === "primary");
      const b = a && st.booths.find((x) => x.id === a.boothId);
      out.push({
        exhibitorId: p.exhibitorId,
        participantId: p.id,
        displayName: p.displayName,
        exhibition: { id: e.id, slug: e.slug, name: e.name, venue: e.venue, startDate: e.startDate, endDate: e.endDate },
        booth: b ? { id: b.id, code: b.code, name: b.name, images: [...(b.images ?? [])] } : undefined,
      });
    }
    return out.sort((a, b) => a.exhibition.startDate.localeCompare(b.exhibition.startDate));
  }

  // --- notifications (0071) -----------------------------------------------

  async listParticipationsCreatedSince(sinceIso: string, today: string): Promise<NewParticipation[]> {
    const st = store();
    const gph = st.exhibitorGraph;
    const out: NewParticipation[] = [];
    for (const p of gph.participants) {
      const e = st.exhibitions.find((x) => x.id === p.exhibitionId);
      if (!e || e.endDate < today || !isExhibitionPublished(e)) continue;
      // 저장소 계약(types.ts): 기준 시각 뒤에 올린 행사의 참가는 생긴 때와 상관없이, 시각은 늦은 쪽.
      const pubAt = e.publishedAt ?? undefined;
      const at = pubAt && (!p.createdAt || pubAt > p.createdAt) ? pubAt : p.createdAt;
      if (!at || at <= sinceIso) continue;
      const a = gph.assignments.find((x) => x.participantId === p.id && x.role === "primary");
      const b = a && st.booths.find((x) => x.id === a.boothId);
      out.push({
        participantId: p.id,
        exhibitorId: p.exhibitorId,
        displayName: p.displayName,
        createdAt: at,
        exhibition: { id: e.id, slug: e.slug, name: e.name, startDate: e.startDate, endDate: e.endDate },
        booth: b ? { id: b.id, code: b.code, name: b.name } : undefined,
      });
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async listBrandHeartsForExhibitors(exhibitorIds: string[]): Promise<BrandHeart[]> {
    const want = new Set(exhibitorIds);
    return store().brandHearts.filter((h) => want.has(h.exhibitorId)).map((h) => ({ ...h }));
  }

  async listPushUserIds(): Promise<string[]> {
    return [...new Set(store().pushDevices.filter((d) => d.userId != null && !d.revokedAt).map((d) => d.userId as string))];
  }

  async listActivePushDevices(userIds: string[]): Promise<PushDevice[]> {
    const want = new Set(userIds);
    return store()
      .pushDevices.filter((d) => d.userId != null && want.has(d.userId) && !d.revokedAt)
      .map((d) => ({ ...d }));
  }

  async getNotificationPrefs(userId: string): Promise<Partial<Record<NotificationKind, boolean>>> {
    return Object.fromEntries(
      store().notificationPrefs.filter((p) => p.userId === userId).map((p) => [p.kind, p.enabled]),
    );
  }

  async setNotificationPref(userId: string, kind: NotificationKind, enabled: boolean): Promise<void> {
    const st = store();
    const have = st.notificationPrefs.find((p) => p.userId === userId && p.kind === kind);
    if (have) have.enabled = enabled;
    else st.notificationPrefs.push({ userId, kind, enabled });
  }

  async listNotificationOptOuts(kind: NotificationKind, userIds: string[]): Promise<string[]> {
    const want = new Set(userIds);
    return store()
      .notificationPrefs.filter((p) => p.kind === kind && !p.enabled && want.has(p.userId))
      .map((p) => p.userId);
  }

  async listNotificationOptIns(kind: NotificationKind, userIds: string[]): Promise<string[]> {
    const want = new Set(userIds);
    return store()
      .notificationPrefs.filter((p) => p.kind === kind && p.enabled && want.has(p.userId))
      .map((p) => p.userId);
  }

  async listExistingNotificationKeys(keys: string[]): Promise<string[]> {
    const have = new Set(store().notificationLogs.map((n) => n.dedupeKey));
    return keys.filter((k) => have.has(k));
  }

  async insertNotifications(rows: NotificationInsert[]): Promise<NotificationLog[]> {
    const st = store();
    const have = new Set(st.notificationLogs.map((n) => n.dedupeKey));
    const out: NotificationLog[] = [];
    for (const r of rows) {
      if (have.has(r.dedupeKey)) continue;
      have.add(r.dedupeKey);
      const n: NotificationLog = { ...r, id: uid("ntf"), status: "queued", createdAt: now() };
      st.notificationLogs.push(n);
      out.push({ ...n });
    }
    return out;
  }

  async listQueuedNotifications(kind: NotificationKind): Promise<NotificationLog[]> {
    return store()
      .notificationLogs.filter((n) => n.kind === kind && n.status === "queued")
      .map((n) => ({ ...n }));
  }

  async updateNotifications(
    ids: string[],
    patch: { status: NotificationStatus; batchId?: string; sentAt?: string; error?: string | null },
  ): Promise<void> {
    const want = new Set(ids);
    for (const n of store().notificationLogs) {
      if (!want.has(n.id)) continue;
      n.status = patch.status;
      if (patch.batchId !== undefined) n.batchId = patch.batchId;
      if (patch.sentAt !== undefined) n.sentAt = patch.sentAt;
      if (patch.error !== undefined) n.error = patch.error ?? undefined;
    }
  }

  async listUsersSentSince(kind: NotificationKind, userIds: string[], sinceIso: string): Promise<string[]> {
    const want = new Set(userIds);
    return [
      ...new Set(
        store()
          .notificationLogs.filter((n) => n.kind === kind && n.status === "sent" && want.has(n.userId) && (n.sentAt ?? "") >= sinceIso)
          .map((n) => n.userId),
      ),
    ];
  }

  async listNotifications(userId: string, sinceIso: string): Promise<NotificationLog[]> {
    return store()
      .notificationLogs.filter((n) => n.userId === userId && n.status !== "queued" && n.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200)
      .map((n) => ({ ...n }));
  }

  async markNotificationsRead(userId: string, ids: string[] | "all"): Promise<number> {
    const want = ids === "all" ? null : new Set(ids);
    const at = now();
    let count = 0;
    for (const n of store().notificationLogs) {
      if (n.userId !== userId || n.readAt || (want && !want.has(n.id))) continue;
      n.readAt = at;
      count++;
    }
    return count;
  }

  async getJobCursor(job: string): Promise<string | null> {
    return store().jobCursors[job] ?? null;
  }

  async setJobCursor(job: string, at: string): Promise<void> {
    store().jobCursors[job] = at;
  }

  async listNotesByBoothIds(boothIds: string[]): Promise<BoothNote[]> {
    const ids = new Set(boothIds);
    return store().notes.filter((n) => ids.has(n.boothId));
  }

  async getBooth(id: string): Promise<Booth | null> {
    const s = store();
    return s.booths.find((b) => b.id === id) ?? null;
  }

  async listJudgmentsForCurve(): Promise<CurveInput[]> {
    const exOf = new Map(store().booths.map((b) => [b.id, b.exhibitionId]));
    return store()
      .notes.filter((n) => exOf.has(n.boothId))
      .map((n) => ({
        userId: n.userId,
        exhibitionId: exOf.get(n.boothId)!,
        at: n.updatedAt,
        interest: n.interest,
        verdict: n.verdict,
        judgedClass: n.judgedClass,
      }));
  }

  async getTasteAccuracy(
    userId: string,
    exhibitionId: string,
  ): Promise<TasteAccuracy> {
    const s = store();
    const boothIds = new Set(
      s.booths.filter((b) => b.exhibitionId === exhibitionId).map((b) => b.id),
    );
    const notes = s.notes.filter(
      (n) => n.userId === userId && boothIds.has(n.boothId),
    );
    return computeTasteAccuracy(
      notes.map((n) => ({
        interest: n.interest,
        verdict: n.verdict,
        judgedClass: n.judgedClass,
      })),
    );
  }

  async listPendingRetro(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]> {
    const s = store();
    const boothById = new Map(
      s.booths
        .filter((b) => b.exhibitionId === exhibitionId)
        .map((b) => [b.id, b]),
    );
    return s.notes
      .filter(
        (n) =>
          n.userId === userId &&
          n.visitedAt &&
          !n.verdict &&
          boothById.has(n.boothId),
      )
      .slice(0, limit)
      .map((n) => ({
        boothId: n.boothId,
        boothName: boothById.get(n.boothId)!.name,
      }));
  }

  async listMustNotVisited(
    userId: string,
    exhibitionId: string,
    limit: number,
  ): Promise<{ boothId: string; boothName: string }[]> {
    const s = store();
    const boothById = new Map(
      s.booths
        .filter((b) => b.exhibitionId === exhibitionId)
        .map((b) => [b.id, b]),
    );
    return s.notes
      .filter(
        (n) =>
          n.userId === userId &&
          n.interest === "must" &&
          !n.visitedAt &&
          boothById.has(n.boothId),
      )
      .slice(0, limit)
      .map((n) => ({
        boothId: n.boothId,
        boothName: boothById.get(n.boothId)!.name,
      }));
  }

  async listExhibitionNotes(
    exhibitionId: string,
  ): Promise<{ boothId: string; memo: string }[]> {
    const boothIds = new Set(
      store()
        .booths.filter((b) => b.exhibitionId === exhibitionId)
        .map((b) => b.id),
    );
    return store()
      .notes.filter((n) => n.memo?.trim() && boothIds.has(n.boothId))
      .map((n) => ({ boothId: n.boothId, memo: n.memo! }));
  }

  async upsertSurveyResponse(input: {
    surveyId: string;
    respondentId: string;
    answers: Record<string, string | string[]>;
    comment?: string | null;
    durationMs?: number | null;
  }): Promise<SurveyResponse> {
    const rows = store().surveyResponses;
    const at = now();
    const i = rows.findIndex(
      (r) => r.surveyId === input.surveyId && r.respondentId === input.respondentId,
    );
    const row: SurveyResponse = {
      surveyId: input.surveyId,
      respondentId: input.respondentId,
      answers: input.answers,
      comment: input.comment ?? null,
      durationMs: input.durationMs ?? null,
      createdAt: i >= 0 ? rows[i].createdAt : at,
      updatedAt: at,
    };
    if (i >= 0) rows[i] = row;
    else rows.push(row);
    return row;
  }

  async listSurveyResponses(surveyId: string): Promise<SurveyResponse[]> {
    return store().surveyResponses.filter((r) => r.surveyId === surveyId);
  }

  async insertVocFeedback(row: NewVocFeedback): Promise<"saved" | "not-ready"> {
    const s = store();
    (s.vocFeedback ??= []).push({
      id: crypto.randomUUID(),
      createdAt: now(),
      source: "app",
      entry: row.entry,
      platform: row.platform,
      appVersion: row.appVersion ?? null,
      exhibitionSlug: row.exhibitionSlug ?? null,
      screen: row.screen ?? null,
      userId: row.userId ?? null,
      deviceId: row.deviceId ?? null,
      text: row.text,
      status: "new",
      tags: [],
      sourceRef: null,
      addedBy: null,
      author: null,
      removedAt: null,
      removedBy: null,
      topicCheckedAt: null,
    });
    return "saved";
  }

  async listVocFeedback(opts: { limit: number }): Promise<VocFeedback[] | "not-ready"> {
    return [...(store().vocFeedback ?? [])]
      .filter((r) => !r.removedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, opts.limit)
      .map((r) => structuredClone(r));
  }

  async setVocFeedbackStatus(id: string, status: VocStatus): Promise<VocFeedback | null | "not-ready"> {
    const row = (store().vocFeedback ?? []).find((r) => r.id === id);
    if (!row) return null;
    row.status = status;
    return structuredClone(row);
  }

  async addVocItem(row: NewVocItem): Promise<{ feedback: VocFeedback; created: boolean } | "not-ready"> {
    const list = (store().vocFeedback ??= []);
    const found = list.find((r) => r.source === row.source && r.sourceRef === row.sourceRef);
    if (found) {
      // 뺐던 줄을 사람이 다시 올리면 되살린다(AI는 이미 읽은 것을 다시 옮기지 않는다).
      found.removedAt = null;
      found.removedBy = null;
      return { feedback: structuredClone(found), created: false };
    }
    const created: VocFeedback = {
      id: crypto.randomUUID(),
      createdAt: now(),
      source: row.source,
      entry: null,
      platform: null,
      appVersion: null,
      exhibitionSlug: row.exhibitionSlug ?? null,
      screen: null,
      userId: null,
      deviceId: null,
      text: row.text,
      status: "new",
      tags: [],
      sourceRef: row.sourceRef,
      addedBy: row.addedBy,
      author: row.author ?? null,
      removedAt: null,
      removedBy: null,
      topicCheckedAt: null,
    };
    list.push(created);
    return { feedback: structuredClone(created), created: true };
  }

  async getVocFeedback(id: string): Promise<VocFeedback | null | "not-ready"> {
    const row = (store().vocFeedback ?? []).find((r) => r.id === id);
    return row ? structuredClone(row) : null;
  }

  async listVocForTopic(limit: number): Promise<VocFeedback[] | "not-ready"> {
    return (store().vocFeedback ?? [])
      .filter((r) => !r.removedAt && !r.topicCheckedAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async setVocTopic(id: string, topic: string | null): Promise<void> {
    const row = (store().vocFeedback ?? []).find((r) => r.id === id);
    if (!row) return;
    if (topic && row.tags.length === 0) row.tags = [topic];
    row.topicCheckedAt = now();
  }

  async removeVocItem(id: string, by: string): Promise<VocFeedback | null | "not-ready"> {
    const row = (store().vocFeedback ?? []).find((r) => r.id === id);
    if (!row) return null;
    row.removedAt = now();
    row.removedBy = by;
    return structuredClone(row);
  }

  async saveVocMail(m: NewVocMail): Promise<"saved" | "duplicate" | "not-ready"> {
    const list = (store().vocMail ??= []);
    if (list.some((x) => x.channel === m.channel && x.ts === m.ts)) return "duplicate";
    list.push({ ...m, id: crypto.randomUUID(), receivedAt: now(), aiVerdict: null, aiCheckedAt: null, vocFeedbackId: null });
    return "saved";
  }

  async listUncheckedVocMail(limit: number): Promise<VocMail[] | "not-ready"> {
    return (store().vocMail ?? [])
      .filter((x) => !x.aiCheckedAt)
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
      .slice(0, limit)
      .map((x) => structuredClone(x));
  }

  async setVocMailVerdict(id: string, verdict: "visitor" | "brand" | "other"): Promise<void> {
    const row = (store().vocMail ?? []).find((x) => x.id === id);
    if (!row) return;
    row.aiVerdict = verdict;
    row.aiCheckedAt = now();
  }

  async linkVocMailToVoc(id: string, vocFeedbackId: string): Promise<void> {
    const row = (store().vocMail ?? []).find((x) => x.id === id);
    if (row) row.vocFeedbackId = vocFeedbackId;
  }

  async deleteStaleVocMail(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const s = store();
    const stale = (s.vocMail ?? []).filter((x) => !x.vocFeedbackId && x.receivedAt < beforeIso).slice(0, opts.limit);
    if (opts.apply) {
      const ids = new Set(stale.map((x) => x.id));
      s.vocMail = (s.vocMail ?? []).filter((x) => !ids.has(x.id));
    }
    return { matched: stale.length, deleted: opts.apply ? stale.length : 0 };
  }

  async unlinkVocMail(mailId: string): Promise<void> {
    const row = (store().vocMail ?? []).find((x) => x.id === mailId);
    if (row) row.vocFeedbackId = null;
  }

  async deleteStaleRemovedVoc(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const s = store();
    const stale = (s.vocFeedback ?? []).filter((x) => x.source !== "app" && x.removedAt && x.removedAt < beforeIso).slice(0, opts.limit);
    if (opts.apply && stale.length) {
      const ids = new Set(stale.map((x) => x.id));
      s.vocFeedback = (s.vocFeedback ?? []).filter((x) => !ids.has(x.id));
      // 외래 키 on delete set null과 같게.
      for (const c of s.igComments ?? []) if (c.vocFeedbackId && ids.has(c.vocFeedbackId)) c.vocFeedbackId = null;
      for (const m of s.vocMail ?? []) if (m.vocFeedbackId && ids.has(m.vocFeedbackId)) m.vocFeedbackId = null;
    }
    return { matched: stale.length, deleted: opts.apply ? stale.length : 0 };
  }

  async unlinkIgComment(commentId: string): Promise<void> {
    const row = (store().igComments ?? []).find((x) => x.commentId === commentId);
    if (!row) return;
    row.vocFeedbackId = null;
    row.pickedBy = null;
  }

  async saveIgComment(c: NewIgComment): Promise<"saved" | "duplicate" | "not-ready"> {
    const list = (store().igComments ??= []);
    if (list.some((x) => x.commentId === c.commentId)) return "duplicate";
    list.push({
      commentId: c.commentId,
      mediaId: c.mediaId ?? null,
      parentId: c.parentId ?? null,
      fromId: c.fromId ?? null,
      fromUsername: c.fromUsername ?? null,
      text: c.text,
      receivedAt: now(),
      aiVerdict: null,
      aiReason: null,
      aiCheckedAt: null,
      vocFeedbackId: null,
      pickedBy: null,
    });
    return "saved";
  }

  async getIgComment(commentId: string): Promise<IgComment | null | "not-ready"> {
    const row = (store().igComments ?? []).find((x) => x.commentId === commentId);
    return row ? structuredClone(row) : null;
  }

  async listIgComments(opts: { filter: "unchecked" | "not-in-voc"; limit: number }): Promise<IgComment[] | "not-ready"> {
    const all = store().igComments ?? [];
    const rows =
      opts.filter === "unchecked"
        ? all.filter((x) => !x.aiCheckedAt).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
        : all.filter((x) => !x.vocFeedbackId).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    return rows.slice(0, opts.limit).map((x) => structuredClone(x));
  }

  async setIgCommentVerdict(commentId: string, v: { verdict: "voc" | "skip"; reason: string | null }): Promise<void> {
    const row = (store().igComments ?? []).find((x) => x.commentId === commentId);
    if (!row) return;
    row.aiVerdict = v.verdict;
    row.aiReason = v.reason;
    row.aiCheckedAt = now();
  }

  async linkIgCommentToVoc(commentId: string, vocFeedbackId: string, pickedBy: string): Promise<void> {
    const row = (store().igComments ?? []).find((x) => x.commentId === commentId);
    if (!row) return;
    row.vocFeedbackId = vocFeedbackId;
    row.pickedBy = pickedBy;
  }

  async deleteStaleIgComments(beforeIso: string, opts: { limit: number; apply: boolean }): Promise<{ matched: number; deleted: number } | "not-ready"> {
    const s = store();
    const stale = (s.igComments ?? [])
      .filter((x) => !x.vocFeedbackId && x.receivedAt < beforeIso)
      .slice(0, opts.limit);
    if (opts.apply) {
      const ids = new Set(stale.map((x) => x.commentId));
      s.igComments = (s.igComments ?? []).filter((x) => !ids.has(x.commentId));
    }
    return { matched: stale.length, deleted: opts.apply ? stale.length : 0 };
  }

  async recordAnalytics(
    sessionId: string,
    exhibitionId: string,
    input: AnalyticsEventInput,
    userId?: string | null,
  ): Promise<void> {
    store().analytics.push({
      id: uid("an"),
      sessionId,
      userId: userId ?? null,
      exhibitionId,
      createdAt: now(),
      ...input,
    });
  }

  async recordAppEvents(rows: AppEventRow[]): Promise<void> {
    const st = store();
    const seen = new Set(st.analytics.map((a) => a.eventId).filter(Boolean));
    for (const r of rows) {
      if (seen.has(r.eventId)) continue;
      seen.add(r.eventId);
      st.analytics.push({
        id: uid("an"),
        sessionId: "",
        userId: r.userId,
        exhibitionId: r.exhibitionId ?? "",
        type: "app",
        boothId: r.boothId ?? undefined,
        meta: r.props,
        createdAt: now(),
        name: r.name,
        platform: r.platform,
        appVersion: r.appVersion,
        anonId: r.anonId,
        appSessionId: r.appSessionId,
        screenId: r.screenId,
        clientTs: r.clientTs,
        eventId: r.eventId,
      });
    }
  }

  async listAppEventsSince(sinceIso: string, limit: number): Promise<AppEventBrief[]> {
    return store()
      .analytics.filter((a) => a.type === "app" && a.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((a) => ({
        name: a.name ?? "",
        platform: a.platform ?? "",
        anonId: a.anonId ?? null,
        appVersion: a.appVersion ?? null,
        createdAt: a.createdAt,
      }));
  }

  async listAppEventStats(fromIso: string, toIso: string, opts?: { exhibitionId?: string }): Promise<AppEventStat[]> {
    return store()
      .analytics.filter(
        (a) =>
          a.type === "app" &&
          a.createdAt >= fromIso &&
          a.createdAt < toIso &&
          (!opts?.exhibitionId || a.exhibitionId === opts.exhibitionId),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((a) => ({
        name: a.name ?? "",
        platform: a.platform ?? "",
        anonId: a.anonId ?? null,
        userId: a.userId ?? null,
        exhibitionId: a.exhibitionId || null,
        boothId: a.boothId ?? null,
        undo: (a.meta as Record<string, unknown> | undefined)?.undo === true,
        loadOk: typeof (a.meta as Record<string, unknown> | undefined)?.ok === "boolean" ? ((a.meta as Record<string, unknown>).ok as boolean) : null,
        appVersion: a.appVersion ?? null,
        createdAt: a.createdAt,
      }));
  }

  async listAccountsCreated(fromIso: string, toIso: string): Promise<NewAccount[]> {
    return store()
      .users.filter((u) => u.createdAt >= fromIso && u.createdAt < toIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((u) => ({ id: u.id, provider: u.provider ?? null, createdAt: u.createdAt }));
  }

  /**
   * 테스트와 `npm run owl -- --mock` 표본 전용(인터페이스 밖). recordAppEvents는 받은 시각을 지금으로 찍어서
   * 지난 날 이벤트를 만들 수 없다. 여기서는 createdAt을 그대로 넣는다.
   */
  seedAppEvents(rows: (AppEventRow & { createdAt: string })[], users: NewAccount[] = []): void {
    const st = store();
    for (const r of rows) {
      st.analytics.push({
        id: uid("an"),
        sessionId: "",
        userId: r.userId,
        exhibitionId: r.exhibitionId ?? "",
        type: "app",
        boothId: r.boothId ?? undefined,
        meta: r.props,
        createdAt: r.createdAt,
        name: r.name,
        platform: r.platform,
        appVersion: r.appVersion,
        anonId: r.anonId,
        appSessionId: r.appSessionId,
        screenId: r.screenId,
        clientTs: r.clientTs,
        eventId: r.eventId,
      });
    }
    for (const u of users) st.users.push({ id: u.id, nickname: u.id, createdAt: u.createdAt, provider: u.provider ?? undefined });
  }

  async _allAnalytics(exhibitionId: string): Promise<AnalyticsEvent[]> {
    return store().analytics.filter((a) => a.exhibitionId === exhibitionId);
  }

  async logAiQuery(
    sessionId: string,
    exhibitionId: string,
    input: { text: string; keywords: string[] },
  ): Promise<void> {
    const q: AiQueryLog = {
      id: uid("aq"),
      exhibitionId,
      sessionId,
      text: input.text,
      keywords: input.keywords,
      createdAt: now(),
    };
    store().aiQueries.push(q);
  }

  async topQueryKeywords(
    exhibitionId: string,
    limit = 12,
  ): Promise<{ keyword: string; count: number }[]> {
    const counts = new Map<string, number>();
    for (const q of store().aiQueries) {
      if (q.exhibitionId !== exhibitionId) continue;
      for (const k of q.keywords) {
        const key = k.trim();
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([keyword, count]) => ({ keyword, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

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
    store().issueLogs.push({
      id: uid("issue"),
      source: input.source,
      message: input.message,
      stack: input.stack,
      path: input.path,
      digest: input.digest,
      userId: input.userId,
      sessionId: input.sessionId,
      context: input.context,
      device: input.device,
      country: input.country,
      city: input.city,
      createdAt: now(),
    });
  }

  async listIssues(opts?: {
    source?: "server" | "client";
    limit?: number;
    sinceDays?: number;
  }): Promise<IssueLog[]> {
    let list = [...store().issueLogs].reverse();
    if (opts?.source) list = list.filter((i) => i.source === opts.source);
    if (opts?.sinceDays) {
      const cutoff = Date.now() - opts.sinceDays * 24 * 60 * 60 * 1000;
      list = list.filter((i) => new Date(i.createdAt).getTime() >= cutoff);
    }
    return list.slice(0, opts?.limit ?? 100);
  }

  async deleteOldIssues(olderThanDays: number): Promise<number> {
    const cutoff = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
    const before = store().issueLogs.length;
    store().issueLogs = store().issueLogs.filter(
      (i) => new Date(i.createdAt).getTime() >= cutoff,
    );
    return before - store().issueLogs.length;
  }

  async appendUserSignal(
    sig: Omit<UserSignal, "id" | "createdAt">,
  ): Promise<void> {
    store().userSignals.push({ ...sig, id: uid("sig"), createdAt: now() });
  }

  async listUserSignals(
    userId: string,
    opts?: { exhibitionId?: string; limit?: number },
  ): Promise<UserSignal[]> {
    let rows = store()
      .userSignals.filter((s) => s.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (opts?.exhibitionId) {
      rows = rows.filter((s) => s.exhibitionId === opts.exhibitionId);
    }
    return opts?.limit ? rows.slice(0, opts.limit) : rows;
  }

  async listExhibitionSignals(
    exhibitionId: string,
    opts?: { limit?: number },
  ): Promise<UserSignal[]> {
    const rows = store()
      .userSignals.filter((s) => s.exhibitionId === exhibitionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return opts?.limit ? rows.slice(0, opts.limit) : rows;
  }

  async getUserBrain(userId: string): Promise<UserBrain | null> {
    return store().userBrains.get(userId) ?? null;
  }

  async saveUserBrain(brain: UserBrain): Promise<void> {
    store().userBrains.set(brain.userId, brain);
  }

  async listUserBrains(): Promise<UserBrain[]> {
    return [...store().userBrains.values()];
  }

  async listReflectedUserIds(exhibitionId: string): Promise<string[]> {
    const ids: string[] = [];
    for (const brain of store().userBrains.values()) {
      if (brain.visits.some((v) => v.exhibitionId === exhibitionId)) {
        ids.push(brain.userId);
      }
    }
    return ids;
  }

  async analyticsHeatmap(exhibitionId: string) {
    // Combine recorded analytics with synthetic density from booth popularity so
    // the heatmap is meaningful even before live traffic exists.
    const booths = store().booths.filter(
      (b) => b.exhibitionId === exhibitionId,
    );
    const base = booths.map((b) => ({
      x: b.x,
      y: b.y,
      weight: b.popularity / 100,
    }));
    const live = store()
      .analytics.filter(
        (a) => a.exhibitionId === exhibitionId && a.x != null && a.y != null,
      )
      .map((a) => ({ x: a.x!, y: a.y!, weight: 0.5 }));
    return [...base, ...live];
  }

  async analyticsPopular(exhibitionId: string, limit = 10) {
    // 정적 popularity 가산을 뺐다 — 실제 조회가 없으면 정직하게 0으로 보인다.
    // arrivals는 여전히 booth_arrive 발화가 없어 0이다(구조적 해결 전까지는
    // 그렇게 정직하게 보이는 게 옳다 — admin-analytics-pm-layer §1).
    const booths = store().booths.filter(
      (b) => b.exhibitionId === exhibitionId,
    );
    const an = store().analytics.filter((a) => a.exhibitionId === exhibitionId);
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

  async analyticsFlow(exhibitionId: string) {
    return computeFlowEdges(
      store().analytics.filter((a) => a.exhibitionId === exhibitionId),
    );
  }

  async analyticsConversion(exhibitionId: string) {
    // 죽은 소스(user_preference·route_plan)를 읽던 걸 실제 여정 퍼널로 교체한다
    // (admin-analytics-pm-layer §2-1). Stream B(user_signal_log)가 유일하게
    // "누가 뭘 했는지" 아는 소스다.
    const signals = await this.listExhibitionSignals(exhibitionId);
    const reflected = await this.listReflectedUserIds(exhibitionId);
    return computeJourneyFunnel(signals, new Set(reflected));
  }
}

/** 카드뉴스 편 칸 고치기(0084). 안 보낸 칸은 그대로. */
function applyCardNewsPatch(e: Omit<CardNewsEpisode, "brands">, patch: CardNewsEpisodePatch): void {
  if (patch.title !== undefined) e.title = patch.title;
  if (patch.status !== undefined) e.status = patch.status;
  if (patch.slideCount !== undefined) e.slideCount = patch.slideCount;
  if (patch.plannedAt !== undefined) e.plannedAt = patch.plannedAt;
  if (patch.plannedTentative !== undefined) e.plannedTentative = patch.plannedTentative;
  if (patch.postedAt !== undefined) e.postedAt = patch.postedAt;
  if (patch.permalink !== undefined) e.permalink = patch.permalink;
  if (patch.mediaId !== undefined) e.mediaId = patch.mediaId;
  if (patch.exportDir !== undefined) e.exportDir = patch.exportDir;
  if (patch.note !== undefined) e.note = patch.note;
  if (patch.publishVia !== undefined) e.publishVia = patch.publishVia;
  if (patch.slidesSeen !== undefined) e.slidesSeen = patch.slidesSeen;
  if (patch.postNotifySkip !== undefined) e.postNotifySkip = patch.postNotifySkip;
}
