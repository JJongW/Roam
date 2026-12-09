// 개발 진행 화면과 홈 경고 줄이 읽는 것을 모은다(2026-12-08 PRD 인터뷰 15). 쓰기는 하지 않는다(미룸은 API가 따로).
// 무엇이 실패해도 던지지 않는다. 칸마다 이유를 적고 비운다.
import type { Repository } from "@/lib/repositories/types";
import { isMissingTableError } from "@/lib/repositories/errors";
import { DOC_REPOS, DOC_REPO_KEYS, type DocRepo } from "@/lib/admin/decisions";
import type { TestflightBuildRow } from "@/lib/types";
import {
  buildItemRows,
  doneCumulative,
  lastDays,
  longOpen,
  mergePrNumber,
  mergesByDay,
  parsePlanItems,
  parseTedTodos,
  PLAN_PATH,
  prKeyOf,
  RECENT_MERGED_DAYS,
  unlinkedMerged,
  workerLagOf,
  type GhPr,
  type ItemRow,
  type PrRef,
  type ReviewInfo,
  type SeriesPoint,
  type WorkerLag,
} from "@/lib/admin/dev-progress";
import {
  githubClient,
  prTouchesWorker,
  readBranchChecks,
  readCompare,
  readPr,
  readProductionDeploy,
  readRepoPrs,
  readReviews,
  type CheckFailure,
  type Deploy,
  type Gh,
  type GhClient,
} from "@/lib/admin/dev-progress-github";
import {
  parseRoadmap,
  ROADMAP_PATH,
  staleStatusHint,
  type FlowStep,
  type RoadmapPrLink,
  type RoadmapRow,
} from "@/lib/admin/roadmap";

type Env = Record<string, string | undefined>;

export const DEV_PROGRESS_HREF = "/admin/dev-progress";

// --- 보는 사람 ---------------------------------------------------------------
// 승인자 역할만 본다(인터뷰 15). 판정은 관리자 권한 한 곳(lib/admin/access.ts, #294)이 한다:
// 페이지는 adminPageGate({ role: "approver" }), 미룸 API는 checkAdminAccess({ role: "approver" }), 홈 경고 줄은 그 결과를 받는다.

// --- 마이그레이션 ------------------------------------------------------------

/** 관리자 개편 뒤 손으로 적용하는 마이그레이션과 그게 없으면 막히는 화면. 표가 있는지(select limit 1)로 적용을 본다. */
export const MIGRATION_PROBES: { no: string; table: string; screen: string; effect: string; href: string }[] = [
  // effect: 그 표가 없을 때 화면이 실제로 어떻게 되는지(각 화면의 적용 전 안내와 같은 사실).
  { no: "0084", table: "card_news_episode", screen: "카드뉴스", effect: "카드뉴스 편과 게시 달력의 편이 안 읽혀요", href: "/admin/tasks/card-news" },
  { no: "0085", table: "bot_heartbeat", screen: "자동화", effect: "봇과 워커 실행 기록이 비어요", href: "/admin/automation" },
  { no: "0086", table: "card_news_approval", screen: "게시 승인", effect: "게시 달력의 승인 칸이 기록 없음으로 보이고 승인을 남기지 못해요", href: "/admin/content" },
  { no: "0087", table: "sales_deal", screen: "수익과 B2B", effect: "영업 건이 기록 없음으로 보이고 넣지 못해요", href: "/admin/revenue" },
  { no: "0088", table: "ig_media_snapshot", screen: "인스타 성과", effect: "인스타 성과 기록이 안 읽혀요", href: "/admin/content" },
  { no: "0089", table: "admin_role", screen: "관리자와 권한", effect: "역할 표를 보기만 하고 바꾸지 못해요", href: "/admin/settings" },
  { no: "0091", table: "voc_feedback", screen: "VOC", effect: "앱 안 의견이 저장되지 않고 VOC 받은함이 비어요", href: "/admin/voc" },
  { no: "0093", table: "dev_item_deferral", screen: "개발 진행", effect: "개발 진행의 미룸, 실행본 커밋, TestFlight 기록이 비어요", href: DEV_PROGRESS_HREF },
];

export type MigrationProbe = (typeof MIGRATION_PROBES)[number];

export async function missingMigrations(repo: Repository): Promise<{ missing: MigrationProbe[]; reasons: string[] }> {
  const results = await Promise.all(
    MIGRATION_PROBES.map(async (p) => {
      try {
        return { p, exists: await repo.tableExists(p.table), reason: null };
      } catch (e) {
        return { p, exists: true, reason: `${p.no} 확인 실패: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}` };
      }
    }),
  );
  return { missing: results.filter((r) => !r.exists).map((r) => r.p), reasons: results.flatMap((r) => (r.reason ? [r.reason] : [])) };
}

// --- 실행본 ------------------------------------------------------------------

/** 실행본 커밋이 남은 기록을 이만큼 뒤로 찾는다. 상시 워커가 10분마다 남기니 넉넉하다. */
const HEARTBEAT_LOOKBACK_DAYS = 3;
/** 뒤처진 구간에서 worker/를 고쳤나 파일을 읽어 볼 머지 PR 수 상한. */
const WORKER_PR_FILE_LIMIT = 15;

export async function loadWorkerLag(repo: Repository, gh: GhClient, nowMs: number): Promise<WorkerLag> {
  let commit: string | null = null;
  try {
    const since = new Date(nowMs - HEARTBEAT_LOOKBACK_DAYS * 86_400_000).toISOString();
    const hit = (await repo.listBotHeartbeats({ since, limit: 500 })).find((h) => h.commitSha);
    commit = hit?.commitSha ?? null;
  } catch (e) {
    return { state: "unknown", commit: null, reason: isMissingTableError(e) ? "실행 기록 표(0085)가 없어요" : "실행 기록을 읽지 못했어요" };
  }
  if (!commit)
    return { state: "unknown", commit: null, reason: "실행본 커밋 기록이 없어요. 0093를 적용하고 Roam-worker를 갱신하면 워커가 남겨요" };
  const cmp = await readCompare(gh, commit);
  if (!cmp.ok) return { state: "unknown", commit, reason: `main과 비교하지 못했어요: ${cmp.reason}` };
  const lag = workerLagOf(commit, cmp.data, []);
  if (lag.state !== "behind-worker" && lag.state !== "unknown") return lag;
  // 어느 머지가 worker/를 고쳤는지 PR 파일로 본다(못 읽으면 번호 없이 노란 줄만).
  const merges = cmp.data.commits.map((c) => mergePrNumber(c.message)).filter((n): n is number => n !== null).slice(-WORKER_PR_FILE_LIMIT);
  const touched = await Promise.all(merges.map(async (n) => ({ n, r: await prTouchesWorker(gh, n) })));
  return workerLagOf(commit, cmp.data, touched.filter((t) => t.r.ok && t.r.data).map((t) => t.n));
}

// --- TestFlight ---------------------------------------------------------------

export type TestflightView =
  | { state: "ok"; build: TestflightBuildRow }
  | { state: "none" }
  | { state: "missing" }
  | { state: "error" };

async function loadTestflight(repo: Repository): Promise<TestflightView> {
  try {
    const b = await repo.latestTestflightBuild();
    return b ? { state: "ok", build: b } : { state: "none" };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error("[admin/dev-progress] TestFlight 읽기 실패", e);
    return { state: "error" };
  }
}

// --- 화면 전체 ---------------------------------------------------------------

export interface TedTodo {
  text: string;
  /** 어디서 왔나: "Roam #290" 또는 "마이그레이션". */
  from: string;
  href: string;
}

export interface DevProgressView {
  readAt: string;
  deploy: Gh<Deploy | null>;
  checks: { failures: CheckFailure[]; reasons: string[] };
  worker: WorkerLag;
  testflight: TestflightView;
  prReasons: { repo: DocRepo; reason: string }[];
  longOpen: (GhPr & { days: number })[];
  items: ItemRow[] | null;
  planReason: string | null;
  unlinked: GhPr[];
  tedTodos: TedTodo[];
  deferrals: "ok" | "missing" | "error";
  migrations: { missing: MigrationProbe[]; reasons: string[] };
  graph: { merges: SeriesPoint[]; done: SeriesPoint[] };
  roadmap: RoadmapView;
}

export interface RoadmapRowView extends RoadmapRow {
  links: RoadmapPrLink[];
  /** 표 상태와 PR 상태가 어긋날 때 짧은 힌트(상태를 덮어쓰지 않는다). */
  hint: string | null;
}

/** 로드맵 파일: 있음, 아직 없음(헤더가 PR로 만드는 중, 오류 아님), 못 읽음(이유). */
export type RoadmapView =
  | { state: "ok"; updated: string | null; flow: FlowStep[] | null; rows: RoadmapRowView[] | null; warnings: string[] }
  | { state: "missing" }
  | { state: "error"; reason: string };

const contentsPath = (path: string) => `/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${DOC_REPOS.design.ref}`;

/** 로드맵 줄마다 PR 칸을 이미 읽은 PR 목록에 맞춘다. 목록에 없는 PR은 "못 읽음"(줄마다 따로 부르지 않는다). */
export function roadmapViewOf(file: Gh<string>, prs: GhPr[]): RoadmapView {
  if (!file.ok) return file.notFound ? { state: "missing" } : { state: "error", reason: file.reason };
  const r = parseRoadmap(file.data);
  const byKey = new Map(prs.map((p) => [prKeyOf(p), p]));
  const rows = r.rows?.map((row): RoadmapRowView => {
    const links: RoadmapPrLink[] = row.prs.map((ref) => {
      const pr = byKey.get(prKeyOf(ref));
      return pr
        ? { ref, url: pr.url, title: pr.title, state: pr.state }
        : { ref, url: `https://github.com/${DOC_REPOS[ref.repo].slug}/pull/${ref.number}`, title: null, state: "unread" };
    });
    return { ...row, links, hint: staleStatusHint(row.status, links) };
  }) ?? null;
  return { state: "ok", updated: r.updated, flow: r.flow, rows, warnings: r.warnings };
}

/** Plan 표에 적혔는데 목록에 없는 PR은 하나씩 읽는다(상한). */
const PLAN_PR_FETCH_LIMIT = 20;
/** 리뷰 수를 읽는 PR 수 상한(이어진 PR만). */
const REVIEW_FETCH_LIMIT = 30;

export async function loadDevProgress(
  repo: Repository,
  opts: { env?: Env; fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<DevProgressView> {
  const nowMs = opts.nowMs ?? Date.now();
  const gh = githubClient(opts.env ?? process.env, opts.fetchImpl ?? fetch);

  const [prResults, plan, roadmapFile, deploy, checks, worker, testflight, deferralsLoad, migrations] = await Promise.all([
    Promise.all(DOC_REPO_KEYS.map(async (r) => ({ repo: r, res: await readRepoPrs(gh, r) }))),
    gh.get<string>("design", contentsPath(PLAN_PATH), "Contents", { raw: true }),
    gh.get<string>("design", contentsPath(ROADMAP_PATH), "Contents", { raw: true }),
    readProductionDeploy(gh),
    Promise.all(DOC_REPO_KEYS.map((r) => readBranchChecks(gh, r))).then((xs) => ({
      failures: xs.flatMap((x) => x.failures),
      reasons: xs.flatMap((x, i) => x.reasons.map((reason) => `${DOC_REPOS[DOC_REPO_KEYS[i]].label} ${reason}`)),
    })),
    loadWorkerLag(repo, gh, nowMs),
    loadTestflight(repo),
    repo
      .listDevItemDeferrals()
      .then((rows) => ({ state: "ok" as const, rows }))
      .catch((e) => ({ state: isMissingTableError(e) ? ("missing" as const) : ("error" as const), rows: [] })),
    missingMigrations(repo),
  ]);

  const prs: GhPr[] = prResults.flatMap((x) => (x.res.ok ? x.res.data : []));
  const prReasons = prResults.flatMap((x) => (x.res.ok ? [] : [{ repo: x.repo, reason: x.res.reason }]));

  const items = plan.ok ? parsePlanItems(plan.data) : null;
  const planReason = !plan.ok ? `Plan 파일을 읽지 못했어요: ${plan.reason}` : items === null ? `Plan 파일에서 "PRD 항목별 진행" 표를 찾지 못했어요` : null;

  // Plan 표 PR 칸과 로드맵 PR 칸에 적혔는데 목록(최근 100개)에 없는 PR. 같은 상한 안에서 Plan 것을 먼저 읽는다.
  const have = new Set(prs.map(prKeyOf));
  const wanted: PrRef[] = [];
  const want = (r: PrRef) => {
    if (!have.has(prKeyOf(r)) && !wanted.some((w) => prKeyOf(w) === prKeyOf(r))) wanted.push(r);
  };
  for (const it of items ?? []) it.planPrs.forEach(want);
  if (roadmapFile.ok) for (const row of parseRoadmap(roadmapFile.data).rows ?? []) row.prs.forEach(want);
  const extra = await Promise.all(wanted.slice(0, PLAN_PR_FETCH_LIMIT).map((r) => readPr(gh, r)));
  for (const e of extra) if (e.ok) prs.push(e.data);

  const deferrals = new Map(deferralsLoad.rows.map((d) => [d.itemKey, { by: d.deferredBy, at: d.deferredAt }]));
  let rows = items ? buildItemRows({ items, prs, deferrals, reviews: new Map() }) : null;
  if (rows) {
    const linked = [...new Map(rows.flatMap((r) => r.prs).map((p) => [prKeyOf(p), p])).values()].slice(0, REVIEW_FETCH_LIMIT);
    const reviews = new Map<string, ReviewInfo>();
    await Promise.all(
      linked.map(async (p) => {
        const r = await readReviews(gh, p);
        if (r.ok) reviews.set(prKeyOf(p), r.data);
      }),
    );
    rows = buildItemRows({ items: items!, prs, deferrals, reviews });
  }

  const recentSince = new Date(nowMs - RECENT_MERGED_DAYS * 86_400_000).toISOString();
  const label = (p: GhPr) => `${DOC_REPOS[p.repo].label} #${p.number}`;
  const todoPrs = prs.filter((p) => p.state === "open" || (p.state === "merged" && p.mergedAt! >= recentSince));
  const tedTodos: TedTodo[] = [
    ...migrations.missing.map((m) => ({ text: `마이그레이션 ${m.no} 적용(${m.screen})`, from: "마이그레이션", href: m.href })),
    ...todoPrs.flatMap((p) => parseTedTodos(p.body).map((text) => ({ text, from: label(p), href: p.url }))),
  ];

  const dates = lastDays(nowMs);
  return {
    readAt: new Date(nowMs).toISOString(),
    deploy,
    checks,
    worker,
    testflight,
    prReasons,
    longOpen: longOpen(prs, nowMs),
    items: rows,
    planReason,
    unlinked: rows ? unlinkedMerged(prs, rows, recentSince) : [],
    tedTodos,
    deferrals: deferralsLoad.state,
    migrations,
    graph: { merges: mergesByDay(prs, dates), done: rows ? doneCumulative(rows, dates) : [] },
    roadmap: roadmapViewOf(roadmapFile, prs),
  };
}

// --- 홈 경고 줄 --------------------------------------------------------------

export interface DevWarning {
  key: string;
  text: string;
  href: string;
  link: string;
}

/** 배포 실패, 실행본 뒤처짐(worker/ 바뀜), 마이그레이션 미적용 문구. 홈과 이 화면 맨 위가 같이 쓴다. 순수. */
export function devWarningsOf(input: { deploy: Gh<Deploy | null>; worker: WorkerLag; missing: MigrationProbe[] }): DevWarning[] {
  const out: DevWarning[] = [];
  const d = input.deploy.ok ? input.deploy.data : null;
  if (d && (d.state === "failure" || d.state === "error"))
    out.push({ key: "deploy", text: `운영 배포가 실패했어요(${d.sha.slice(0, 8)})`, href: DEV_PROGRESS_HREF, link: "개발 진행으로" });
  if (input.worker.state === "behind-worker") {
    const prs = input.worker.prs.length ? ` ${input.worker.prs.map((n) => `#${n}`).join(" ")}` : "";
    out.push({
      key: "worker",
      text: `Roam-worker 실행본이 main보다 ${input.worker.aheadBy}커밋 뒤이고 그 사이 워커 코드가 바뀌었어요${prs}. 갱신은 Ted에게 물어요`,
      href: DEV_PROGRESS_HREF,
      link: "개발 진행으로",
    });
  }
  for (const m of input.missing)
    out.push({ key: `migration:${m.no}`, text: `마이그레이션 ${m.no} 적용 전이라 ${m.effect}`, href: m.href, link: `${m.screen} 화면 보기` });
  return out;
}

/** 홈 경고 줄용. GitHub 응답은 5분 캐시라 홈을 자주 열어도 한도에 안 걸린다. 던지지 않는다. */
export async function loadHomeDevWarnings(
  repo: Repository,
  /** 승인자 역할인가(checkAdminAccess({ role: "approver" }).ok). 아니면 GitHub를 부르지 않고 비운다. */
  canSee: boolean,
  opts: { env?: Env; fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<DevWarning[]> {
  try {
    // 개발 항목은 승인자에게만 보인다(개발 진행 화면과 같은 문, 0089 없으면 지금 관리자 기준).
    if (!canSee) return [];
    const gh = githubClient(opts.env ?? process.env, opts.fetchImpl ?? fetch);
    const [deploy, worker, migrations] = await Promise.all([
      readProductionDeploy(gh),
      loadWorkerLag(repo, gh, opts.nowMs ?? Date.now()),
      missingMigrations(repo),
    ]);
    return devWarningsOf({ deploy, worker, missing: migrations.missing });
  } catch (e) {
    console.error("[admin/home] 개발 경고 읽기 실패", e);
    return [];
  }
}
