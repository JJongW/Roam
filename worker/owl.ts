/**
 * 지표부엉이 — 웹과 iOS 지표를 매일 아침 9시(KST) 새 워크스페이스 #지표에 한 통 보낸다(2026-12-02 Ted).
 * 설계: docs/decisions/2026-12-02_지표부엉이-하루-지표.md
 *
 *   npm run owl -- --dry-run                        보낼 메시지를 콘솔에만 찍는다(슬랙, 상태 파일 안 고침)
 *   npm run owl -- --dry-run --date 2026-12-01      그날 지표를 회차와 상관없이 찍어 본다
 *   npm run owl -- --dry-run --mock [--now <ISO>]   운영 DB 없이 mock 저장소와 지어낸 표본으로 모양만 본다
 *   npm run owl                                     SLACK_OWL_BOT_TOKEN으로 보낸다(launchd kr.roam.owl, 9시)
 *   npm run owl -- --watch [--dry-run]              나빠짐 바로 알림(launchd kr.roam.owl-watch, 30분마다). 같은 경고는 하루 한 번
 *   npm run owl -- --dry-run --with-claude          9시 회차의 분석 문장을 claude로 써서 찍어 본다(저장 안 함)
 *
 * 분석 문장(2026-12-08 Ted PRD 인터뷰 14): 9시 회차가 끝난 지 14일 안의 행사 가운데 분석이 없는 것을 한 번 쓴다.
 * 숫자는 관리자 지표 화면과 같은 계산(loadFairMetrics), 문장은 맥의 claude -p(우편펭귄과 같은 안전 플래그, API 키 없음).
 * 근거 숫자가 없는 문장은 저장 전에 거르고, 지도 연 사람이 최소 표본보다 적으면 claude를 부르지 않고 "판단 보류"만 남긴다.
 * 이 둘(분석, 바로 알림 기록)과 하루 스냅샷만 운영 DB에 쓴다(0094 metric_analysis, metric_alert_sent, 0112 report_snapshot). 나머지는 읽기만.
 *
 * 읽기만 한다: analytics_event(type app), app_user(id, provider, created_at), exhibition, booth 이름,
 * 인스타 성과(0088 ig_account_daily, ig_media_snapshot)와 카드뉴스 편(0084, 게시물 이름).
 * 하루 지표와 회차 요약 문장은 lib/owl/format.ts의 틀에 숫자만 채운다(LLM 없음).
 *
 * 상태 파일(OWL_STATE_FILE, 기본 ~/Library/Application Support/Roam/owl-state.json): 끝낸 회차, 요약을 보낸 박람회.
 * 보내기가 성공한 뒤에만 고친다 — 실패하면 다음에 깼을 때 다시.
 */
import { config as loadEnv } from "dotenv";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { runWithHeartbeat } from "./heartbeat";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const MOCK = args.includes("--mock");
const WATCH = args.includes("--watch");
const WITH_CLAUDE = args.includes("--with-claude");
const argOf = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const dateArg = argOf("--date");
const nowArg = argOf("--now");

// --mock이면 .env를 읽지 않는다. 운영 DB 키가 이 프로세스에 들어오지 않게. 아니면 DB 읽기에 .env가 필요하다
// (beaver.ts와 같다). repositories가 env를 읽기 전이어야 해서 아래에서 동적으로 불러온다.
if (!MOCK) loadEnv({ quiet: true });
process.env.ROAM_WORKER = "1";

const NOW_MS = nowArg ? Date.parse(nowArg) : Date.now();
const APP_URL = process.env.SLACK_LINK_BASE_URL ?? "https://roam.ai.kr";
const STATE_FILE = process.env.OWL_STATE_FILE || join(homedir(), "Library", "Application Support", "Roam", "owl-state.json");

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

async function main() {
  if (MOCK && !DRY) throw new Error("--mock은 --dry-run과 같이만 돌아요(지어낸 숫자를 슬랙에 보내지 않게)");
  if (Number.isNaN(NOW_MS)) throw new Error(`--now를 읽지 못했어요: ${nowArg}`);
  if (dateArg && !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) throw new Error(`--date는 2026-12-01 모양이에요: ${dateArg}`);

  const { addDays, kstToday } = await import("@/lib/tokki/dates");
  const { createSlackClient } = await import("@/lib/slack/client");
  const owlState = await import("@/lib/owl/state");
  const { endedFairsToSummarize } = await import("@/lib/owl/fairs");
  const { formatDailyReport, formatFairSummary } = await import("@/lib/owl/format");
  const { kstDayStart, topBoothsByHeart, topBoothsByOpen } = await import("@/lib/owl/metrics");
  type Repo = import("@/lib/repositories/types").Repository;

  const repo: Repo = MOCK ? await mockRepo() : await (await import("@/lib/repositories")).getRepository();
  if (!MOCK && repo.mode !== "supabase") log("운영 DB 키가 없어 mock 저장소로 돌아요(숫자가 전부 0일 수 있어요)");

  const readState = () => {
    if (MOCK || !existsSync(STATE_FILE)) return { ...owlState.EMPTY_OWL_STATE, summarized: [] };
    try {
      return owlState.parseOwlState(JSON.parse(readFileSync(STATE_FILE, "utf8")));
    } catch (e) {
      // 깨진 파일을 빈 상태로 덮으면 요약을 다시 보낸다. 멈추고 사람이 보게 한다.
      throw new Error(`상태 파일을 읽지 못했어요: ${STATE_FILE} (${e instanceof Error ? e.message : e})`);
    }
  };
  const writeState = (s: import("@/lib/owl/state").OwlState) => {
    if (DRY || dateArg) return;
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2));
    renameSync(tmp, STATE_FILE);
  };

  let state = readState();
  const slot = dateArg ? null : owlState.dueSlot(state, NOW_MS);
  if (!dateArg && !slot) {
    log("이번 회차는 이미 끝냈어요", { lastSlot: state.lastSlot });
    return;
  }
  // --date는 손으로 돌려 보는 것이라 회차, 빠진 날과 상관없이 그날 하루만.
  const days = dateArg ? [dateArg] : owlState.reportDays(state, slot!);
  const day = days[days.length - 1];
  const reportDay = addDays(day, 1);
  log("지표부엉이 시작", { dryRun: DRY, mock: MOCK, mode: repo.mode, slot, days, state: MOCK ? null : STATE_FILE });

  // 새 기기와 다시 온 비율이 7일 + 30일을 거슬러 본다.
  const events = await repo.listAppEventStats(kstDayStart(addDays(day, -37)), kstDayStart(reportDay));
  const accounts = await repo.listAccountsCreated(kstDayStart(addDays(days[0] < day ? days[0] : day, -1)), kstDayStart(reportDay));
  const { data: exhibitions } = await repo.listExhibitions({ limit: 200, includeUnpublished: true });
  const fairs = exhibitions.map((e) => ({ id: e.id, slug: e.slug, name: e.name, startDate: e.startDate, endDate: e.endDate }));

  const instagramLine = MOCK ? null : await readInstagramLine(repo, day, fairs);
  const slack = createSlackClient({ bot: "owl", dryRun: DRY });
  const dailyInput = {
    instagramLine,
    day,
    isYesterday: reportDay === kstToday(NOW_MS),
    events,
    accounts,
    fairs,
    missedDays: days.slice(0, -1),
  };
  const report = formatDailyReport(dailyInput);
  await slack.postMessage({ text: report.text });
  log(DRY ? "지표 찍음(dry-run)" : "지표 보냄", { events: events.length, accounts: accounts.length, todo: report.todo });
  if (!DRY) await saveSnapshot(dailyInput, report);
  if (slot) {
    state = { ...state, lastSlot: slot };
    writeState(state);
  }

  // 끝난 다음 날 아침 회차 요약. 빠진 날에 끝난 박람회도 같이(요약을 보낸 박람회는 상태 파일로 거른다).
  const done = new Set(dateArg ? [] : state.summarized);
  for (const fair of endedFairsToSummarize(fairs, days[0], day, done)) {
    const from = kstDayStart(fair.startDate.slice(0, 10));
    const to = kstDayStart(addDays(fair.endDate.slice(0, 10), 1));
    const fairEvents = await repo.listAppEventStats(from, to, { exhibitionId: fair.id });
    const fairAccounts = await repo.listAccountsCreated(from, to);
    const top = { opens: topBoothsByOpen(fairEvents), hearts: topBoothsByHeart(fairEvents) };
    const boothNames = new Map<string, { name: string; code?: string }>();
    for (const id of new Set([...top.opens, ...top.hearts].map((r) => r.boothId))) {
      const b = await repo.getBooth(id);
      if (b) boothNames.set(id, { name: b.name, code: b.code });
    }
    const text = formatFairSummary({ fair, events: fairEvents, accounts: fairAccounts, boothNames }, top);
    await slack.postMessage({ text });
    log(DRY ? "회차 요약 찍음(dry-run)" : "회차 요약 보냄", { fair: fair.slug, events: fairEvents.length });
    state = { ...state, summarized: owlState.rememberSummarized(state.summarized, [fair.id]) };
    writeState(state);
  }
  if (!dateArg) await writeAnalyses(repo, exhibitions, kstToday(NOW_MS));
  if (DRY) log("dry-run — 슬랙과 상태 파일을 고치지 않음");
}

/**
 * 날짜별 리포트 스냅샷(0112, /reports/owl/<날짜>, 2026-12-22 Ted 결정 공통 기반). 보낸 숫자와 같은 입력으로 만든다(새 읽기 없음).
 * 보낸 뒤에 넣고, 실패해도 보고는 끝난 것으로 둔다. 이미 있는 날은 덮지 않는다. 0112 적용 전이면 한 줄 로그만.
 * 빠진 날은 남기지 않는다. 그날 기준 37일 치를 읽지 않아 새 기기와 다시 온 비율이 보고 날과 다르게 나올 수 있어서다.
 */
async function saveSnapshot(input: import("@/lib/owl/format").DailyInput, report: import("@/lib/owl/format").DailyReport) {
  const { buildOwlSnapshot, OWL_SNAPSHOT_VERSION } = await import("@/lib/owl/snapshot");
  const { getReportSnapshotStore } = await import("@/lib/reports/snapshot-server");
  const { isMissingTableError } = await import("@/lib/repositories/errors");
  try {
    const saved = await getReportSnapshotStore().insert({ bot: "owl", day: input.day, version: OWL_SNAPSHOT_VERSION, data: buildOwlSnapshot(input, report) });
    log(saved ? "스냅샷 저장" : "스냅샷이 이미 있어요(덮지 않음)", { day: input.day });
  } catch (e) {
    if (isMissingTableError(e)) log("0112 적용 전이라 스냅샷을 남기지 않아요");
    else log("스냅샷 저장 실패", { day: input.day, error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
  }
}

/** 끝난 행사 분석 문장(하루 한 번 회차). 0094 적용 전이면 건너뛴다. */
async function writeAnalyses(repo: import("@/lib/repositories/types").Repository, exhibitions: import("@/lib/types").Exhibition[], today: string) {
  const { getMetricAlertStore, loadThresholds } = await import("@/lib/admin/metric-alert-server");
  const { loadFairMetrics } = await import("@/lib/admin/metrics-load");
  const { writeAnalysis, ANALYSIS_SYSTEM } = await import("@/lib/admin/metric-analysis");
  const { writeFairAnalyses } = await import("@/lib/owl/alerts");
  const { createClaudeCliWriter } = await import("@/lib/penguin/claude");
  const store = getMetricAlertStore();
  const t = await loadThresholds(store);
  if (t.source === "missing") {
    log("0094 적용 전이라 분석 문장을 쓰지 않아요");
    return;
  }
  // dry-run은 claude를 부르지 않는다(--with-claude면 불러서 찍기만). 표본이 적은 행사는 어느 쪽이든 부르지 않는다.
  const claude = createClaudeCliWriter({ systemPrompt: ANALYSIS_SYSTEM });
  const write = DRY && !WITH_CLAUDE ? async () => '{"sentences":[]}' : claude;
  const r = await writeFairAnalyses({
    fairs: exhibitions,
    today,
    store,
    dryRun: DRY,
    log,
    build: async (fair) => {
      const v = await loadFairMetrics(repo, fair, exhibitions, today, { thresholds: t, skipAnalysis: true });
      if (v.eventsError) return null;
      return { fair, during: v.during, comparison: v.comparison, series: v.series, boothsByOpen: v.boothsByOpen, boothsByHeart: v.boothsByHeart };
    },
    make: (input) => writeAnalysis(input, t.thresholds, write, new Date(NOW_MS).toISOString()),
  });
  for (const a of r.written) {
    if (DRY && !WITH_CLAUDE && a.status !== "hold") {
      log("분석 근거만 찍음(dry-run, claude를 부르지 않았어요. --with-claude면 문장까지)", { fairId: a.fairId, facts: a.facts.map((f) => f.text) });
      continue;
    }
    log(DRY ? "분석 찍음(dry-run, 저장 안 함)" : "분석 저장", { fairId: a.fairId, status: a.status, sentences: a.sentences, reason: a.reason, facts: DRY ? a.facts.map((f) => f.text) : a.facts.length, dropped: a.dropped });
  }
  log("분석 문장 회차", { written: r.written.length, existing: r.existing, failed: r.failed, claude: !DRY || WITH_CLAUDE });
}

/**
 * 나빠짐 바로 알림(--watch). 홈 경고 줄과 같은 판정을 #지표로 보낸다. 같은 경고는 하루 한 번(0094 metric_alert_sent).
 * 0094 적용 전이면 하루 한 번을 지킬 수 없어 보내지 않는다(dry-run은 찍는다).
 */
async function watch() {
  if (MOCK && !DRY) throw new Error("--mock은 --dry-run과 같이만 돌아요(지어낸 숫자를 슬랙에 보내지 않게)");
  if (Number.isNaN(NOW_MS)) throw new Error(`--now를 읽지 못했어요: ${nowArg}`);
  const { kstToday } = await import("@/lib/tokki/dates");
  const { createSlackClient } = await import("@/lib/slack/client");
  const { getMetricAlertStore, loadThresholds } = await import("@/lib/admin/metric-alert-server");
  const { loadHomeMetricWarnings } = await import("@/lib/admin/metrics-load");
  const { sendMetricAlerts } = await import("@/lib/owl/alerts");
  const repo = MOCK ? await mockRepo() : await (await import("@/lib/repositories")).getRepository();
  const store = getMetricAlertStore();
  const t = await loadThresholds(store);
  if (t.source === "missing" && !DRY) {
    log("0094 적용 전이라 바로 알림을 보내지 않아요(같은 경고 하루 한 번을 지킬 수 없어요)");
    return;
  }
  const today = kstToday(NOW_MS);
  const { data: exhibitions } = await repo.listExhibitions({ limit: 200, includeUnpublished: true });
  const warnings = await loadHomeMetricWarnings(repo, exhibitions, today, { thresholds: t.thresholds, nowMs: NOW_MS });
  const slack = createSlackClient({ bot: "owl", dryRun: DRY });
  const r = await sendMetricAlerts({ warnings, day: today, store, appUrl: APP_URL, dryRun: DRY, log, post: (text) => slack.postMessage({ text }) });
  log(DRY ? "바로 알림 찍음(dry-run)" : "바로 알림 회차", { warnings: warnings.length, ...r, thresholds: t.source });
}

/**
 * 어제 인스타 한 줄(0088 표, 수집은 Vercel Cron ig-insights). 운영 DB 키가 없거나 표가 비었거나 읽지 못하면 null — 줄을 뺀다.
 * 읽기만 한다. 도달 가장 큰 게시물이 행사 회차와 이어져 있으면 "행사 N편"으로 부른다.
 */
async function readInstagramLine(
  repo: import("@/lib/repositories/types").Repository,
  day: string,
  fairs: Array<{ id: string; name: string }>,
): Promise<string | null> {
  if (repo.mode !== "supabase") return null;
  try {
    const { addDays } = await import("@/lib/tokki/dates");
    const { owlInstagramLine } = await import("@/lib/instagram/insights");
    const { createSupabaseInsightsStore } = await import("@/lib/instagram/insights-store");
    const { createServiceClient } = await import("@/lib/supabase/server");
    const { shortFairName } = await import("@/lib/card-news/calendar");
    const store = createSupabaseInsightsStore(createServiceClient());
    const days = await store.listAccountDays(addDays(day, -1));
    if (!days.some((d) => d.day === day)) return null;
    const snaps = await store.listMediaSnapshots({ postedSince: new Date(Date.parse(day) - 31 * 864e5).toISOString() });
    const episodes = await repo.listCardNewsEpisodes().catch(() => []);
    const nameOf = new Map(fairs.map((f) => [f.id, f.name]));
    const label = new Map(
      episodes.filter((e) => e.mediaId).map((e) => [e.mediaId!, `${shortFairName(nameOf.get(e.exhibitionId) ?? "행사")} ${e.no}편`]),
    );
    return owlInstagramLine(day, days, snaps, (id) => label.get(id) ?? null);
  } catch (e) {
    log("인스타 줄을 빼요(읽지 못함)", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** --mock: mock 저장소에 마곡리빙마켓(mock 시드, 2026-09-10~13) 둘레의 표본 이벤트를 심는다. */
async function mockRepo() {
  const { MockRepository } = await import("@/lib/mock/repository");
  const { owlSample } = await import("@/lib/owl/sample");
  const repo = new MockRepository();
  const ex = (await repo.listExhibitions({ limit: 200, includeUnpublished: true })).data.find((e) => e.slug === "magok-livingmarket-2026");
  if (!ex) throw new Error("mock 시드에 마곡리빙마켓이 없어요");
  const booths = await repo.listBoothsByExhibitionId(ex.id);
  const sample = owlSample({ exhibitionId: ex.id, boothIds: booths.map((b) => b.id), startDate: ex.startDate, endDate: ex.endDate });
  repo.seedAppEvents(sample.rows, sample.accounts);
  return repo;
}

// 돌았다는 기록(0085, 관리자 자동화 화면). dry-run과 손으로 돌려 보는 옵션은 남기지 않는다.
// 바로 알림은 따로 "owl-watch"로 남긴다(30분마다라 9시 회차와 늦음 기준이 다르다, lib/ops/bots.ts).
void (WATCH ? runWithHeartbeat("owl-watch", watch, { skip: DRY }) : runWithHeartbeat("owl", main, { skip: DRY || !!dateArg })).catch((e) => {
  console.error(e);
  process.exit(1);
});
