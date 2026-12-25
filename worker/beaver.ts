/**
 * 점검비버 — 어드민 처리 대기와 Aside 감시를 #어드민에 항목당 메시지 하나로 둔다. launchd(kr.roam.beaver)가 10분마다 부른다.
 * 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md(1차), 2026-12-02_슬랙-봇-다섯과-점검비버.md(처음)
 *
 *   npm run beaver -- --dry-run             보낼 메시지를 콘솔에만 찍는다(토큰 없이, 상태 파일과 기록 표도 안 고친다)
 *   npm run beaver -- --dry-run --measure   위와 같이 돌고 운영 DB에서 읽은 양(요청, 줄, KB)을 표마다 찍는다
 *   npm run beaver                          SLACK_BEAVER_BOT_TOKEN으로 보낸다
 *
 * 감시 항목(lib/beaver/watch.ts): 아티클 승인 대기, 카드뉴스 게시 승인 대기, 브랜드 확인 대기, 초안 검수 대기, 데이터 이슈, 오류 로그,
 * 브랜드 연락 대기(숫자만), 맥 저장 공간, Aside 멈춤. 항목마다 메시지 하나를 고쳐 쓰고(lib/slack/publish.ts upsert, 0112),
 * 바뀐 내용은 그 스레드에, 0건이면 "해소됨"으로 닫는다.
 *
 * 운영 DB 읽기(12-13 전송 한도 초과의 주범이 비버였다): 숫자는 count head, 목록은 필요한 칸만(lib/beaver/reads.ts).
 * 무거운 계산 둘(데이터 이슈, 연락 대기)은 지문(줄 수, 마지막 고친 시각)이 바뀐 회차에만 관리자 홈과 같은 함수로 다시 센다.
 * 오류 로그는 처음 한 번만 30일 치를 읽고, 그 뒤로는 지난번 본 시각 뒤의 새 줄만 읽는다.
 *
 * 상태 파일(BEAVER_STATE_FILE, 기본 ~/Library/Application Support/Roam/beaver-state.json): 항목마다 지난 숫자와 본문 지문, 지문들.
 * 메시지 ts는 slack_message(0112)에 있다. 운영 DB에 쓰는 것은 공통 기반의 기록 표(0112)와 돌았다는 기록(0085)뿐이다.
 */
import { config as loadEnv } from "dotenv";
// 맨 Node라 .env를 직접 읽는다. repositories가 env를 읽기 전이어야 한다(sweep.ts와 같은 이유).
loadEnv({ quiet: true });
process.env.ROAM_WORKER = "1";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { installReadMeter, meterLine } from "@/lib/supabase/read-meter";
import type { BeaverState, ItemKey, ItemPlan } from "@/lib/beaver/watch";
import type { FairRow } from "@/lib/beaver/reads";
import type { MentionEvent } from "@/lib/slack/mentions";
import type { Repository } from "@/lib/repositories/types";
import { runWithHeartbeat } from "./heartbeat";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const MEASURE = args.includes("--measure");
const STATE_FILE = process.env.BEAVER_STATE_FILE || join(homedir(), "Library", "Application Support", "Roam", "beaver-state.json");
const APP_URL = process.env.SLACK_LINK_BASE_URL ?? "https://roam.ai.kr";
/** 맥 남은 공간 기준(GB). Aside가 12-14에 14.3GB에서 알렸다. */
const DISK_MIN_GB = Number(process.env.BEAVER_DISK_MIN_GB) || 15;
/** 이만큼(분) Aside 파일이 그대로면 멈춤으로 본다. 12-15~12-20 기록에서 돌기 사이 간격은 대부분 1시간 안이고 2시간 넘는 날이 주에 몇 번 있었다. */
const ASIDE_STALE_MIN = Number(process.env.BEAVER_ASIDE_STALE_MIN) || 180;
const DESIGN_ROOT = process.env.BEAVER_DESIGN_ROOT || join(homedir(), "ted.urssu", "Roam-design");
const ASIDE_FILES = (process.env.BEAVER_ASIDE_FILES ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const DEFAULT_ASIDE_FILES = [
  join(DESIGN_ROOT, "docs", "outreach", "aside-today.md"),
  join(DESIGN_ROOT, "docs", "outreach", "slack-aside-log.md"),
  // Aside 루틴(8~23시 10분마다)이 맨 처음 touch한다. Aside 환경은 ~/Library/Application Support에 쓸 수 없어 ted.urssu 아래에 둔다.
  join(homedir(), "ted.urssu", ".aside-heartbeat"),
];

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

const errText = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0] : String(e));

/** 읽기 하나가 실패해도 그 항목만 이번에 건너뛴다(0으로 보지 않는다). */
async function tryRead<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    log(`${what} 읽기 실패, 이번엔 건너뛰어요`, { error: errText(e) });
    return null;
  }
}

async function main() {
  // supabase-js는 클라이언트를 만들 때 전역 fetch를 잡는다. 저장소를 처음 부르기 전에 감싼다.
  const meter = MEASURE ? installReadMeter(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") : null;
  const { hasSupabase } = await import("@/lib/env");
  const { kstHour, kstToday, addDays } = await import("@/lib/tokki/dates");
  const w = await import("@/lib/beaver/watch");
  const { openBotSlack } = await import("@/lib/slack/records-server");
  const { mentionsFor } = await import("@/lib/slack/mentions");

  if (!hasSupabase) {
    log("운영 DB 키가 없어 돌지 않아요(점검비버는 운영 DB만 봐요)");
    return;
  }
  const { createServiceClient } = await import("@/lib/supabase/server");
  const { createSupabaseBeaverReads } = await import("@/lib/beaver/reads");
  const reads = createSupabaseBeaverReads(createServiceClient());
  const { slack } = openBotSlack("beaver", { dryRun: DRY, log });

  const state = readState(w.parseBeaverState);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const today = kstToday(nowMs);
  const prev = (k: ItemKey) => state.items[k]?.count;
  let repo: Repository | null = null;
  const getRepo = async () => (repo ??= await (await import("@/lib/repositories")).getRepository());
  log("점검비버 시작", { dryRun: DRY, measure: MEASURE, state: STATE_FILE, firstRun: !state.lastCheckedAt });

  // 행사 목록은 카드뉴스 이름, 데이터 이슈 범위에 쓴다. 이것도 못 읽으면 이번 회차는 끝낸다(던지면 돌았다는 기록에 실패로 남는다).
  const fairs = await reads.fairs();
  const plans: ItemPlan[] = [];

  // ① 아티클(단순 건: 슬랙 [승인] [반려], 결정 뒤 스레드에 [되돌리기])
  const drafts = await tryRead("아티클", () => reads.articleDrafts(20));
  let left: { id: string; title: string; status: string | null }[] = [];
  if (drafts) {
    const current = new Set(drafts.rows.map((a) => a.id));
    const gone = state.articles.filter((a) => !current.has(a.id));
    const statuses = gone.length ? ((await tryRead("빠진 아티클 상태", () => reads.articleStatuses(gone.map((a) => a.id)))) ?? []) : [];
    const statusOf = new Map(statuses.map((s) => [s.id, s.status]));
    left = gone.map((a) => ({ ...a, status: statusOf.get(a.id) ?? null }));
    state.articles = drafts.rows.map((a) => ({ id: a.id, title: a.title }));
  }
  plans.push(w.articlesItem({ drafts, left, prev: prev("articles"), appUrl: APP_URL, nowMs }));

  // ② 카드뉴스 게시 승인 대기(새 콘텐츠: 미리보기 링크만)
  const episodes = await tryRead("카드뉴스", async () => {
    const eps = await reads.pendingEpisodes(new Date(nowMs - w.PUBLISH_LATE_KEEP_HOURS * 3_600_000).toISOString());
    return w.unapproved(eps, await reads.approvals(eps.map((e) => e.id)));
  });
  const card = w.cardNewsItem({ episodes, fairs, prev: prev("card-news"), soon: state.soon, late: state.late, appUrl: APP_URL, nowMs });
  plans.push(card.plan);

  // ③ 숫자 하나짜리
  const linkCount = await tryRead("브랜드 확인", () => reads.countLinkCandidates());
  plans.push(w.countItem({ key: "brand-links", label: "브랜드 확인 대기", count: linkCount, prev: prev("brand-links"), href: "/admin/brands/links", appUrl: APP_URL, nowMs }));
  const draftCount = await tryRead("초안 검수", () => reads.countPendingDrafts());
  plans.push(
    w.countItem({ key: "drafts", label: "초안 검수 대기", count: draftCount, prev: prev("drafts"), href: "/admin/enrichment", hint: "직접 조사 포함", appUrl: APP_URL, nowMs }),
  );

  // ④ 데이터 이슈: 지문이 바뀐 행사만 관리자 화면과 같은 함수(dataIssueQueue)로 다시 센다. 저작 정보를 채우는 워커가 도는 동안
  //    지문이 자주 바뀌어도 한 행사는 한 시간에 한 번만 다시 센다(그사이엔 지난 숫자, 지문은 지난 것으로 두어 다음에 다시 본다).
  const dataIssues = await tryRead("데이터 이슈", async () => {
    const notEnded = fairs.filter((f) => f.endDate.slice(0, 10) >= today);
    const notes = await reads.countNoteMismatch();
    const out: { fair: FairRow; count: number }[] = [];
    const next: BeaverState["data"] = {};
    for (const fair of notEnded) {
      const fp = `${await reads.dataFingerprint(fair.id)}|${notes}`;
      const memo = state.data[fair.id];
      if (memo && (memo.fp === fp || nowMs - Date.parse(memo.at) < w.DATA_RECOUNT_MIN * 60_000)) {
        next[fair.id] = memo;
        out.push({ fair, count: memo.count });
        continue;
      }
      const { dataIssueQueue } = await import("@/lib/admin/queues");
      const count = (await dataIssueQueue(await getRepo(), fair.id)).count;
      log("데이터 이슈 다시 셈", { fair: fair.slug, count });
      next[fair.id] = { fp, count, at: now };
      out.push({ fair, count });
    }
    state.data = next;
    state.notes = notes;
    return out;
  });
  plans.push(w.dataIssuesItem({ byFair: dataIssues, prev: prev("data-issues"), appUrl: APP_URL, nowMs }));

  // ⑤ 오류 로그: 처음만 30일, 그 뒤는 지난번 본 시각 뒤의 새 줄만.
  const issues = await tryRead("오류 로그", async () => {
    const seen = state.issues.seenAt;
    let rows: Awaited<ReturnType<typeof reads.issuesSince>> = [];
    if (!seen) rows = await reads.issuesSince(new Date(nowMs - w.ISSUE_DAYS * 86_400_000).toISOString(), 1000);
    else if ((await reads.countIssuesSince(seen)) > 0) rows = await reads.issuesSince(seen, 500);
    const merged = w.mergeIssues(state.issues.groups, rows, nowMs);
    const newest = rows.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), seen ?? now);
    state.issues = { seenAt: newest, groups: merged.groups };
    return merged;
  });
  plans.push(w.errorsItem({ groups: issues?.groups ?? null, fresh: issues?.fresh ?? [], prev: prev("errors"), appUrl: APP_URL, nowMs }));

  // ⑥ 연락 대기(숫자만): 날이 바뀌었거나(7일 넘은 무응답은 날짜로 바뀐다), 지문이 바뀌고 지난 셈에서 한 시간이 지난 회차에만
  //    연락 보드로 다시 센다. 연락이 몰리는 날 허락 줄이 자주 바뀌어도 무거운 셈(브랜드 그래프, 부스 목록)은 한 시간에 한 번이다.
  const contacts = await tryRead("연락 대기", async () => {
    const fp = await reads.contactFingerprint();
    const c = state.contacts;
    if (c && c.day === today && (c.fp === fp || nowMs - Date.parse(c.at) < w.CONTACT_RECOUNT_MIN * 60_000)) return c.count;
    const { withRunMemo } = await import("@/lib/repositories/read-memo");
    const { loadContactBoard } = await import("@/lib/brands/board-load");
    const { funnel } = await import("@/lib/brands/board");
    const { CONTACT_LOOKBACK_DAYS } = await import("@/lib/admin/today-load");
    const runRepo = withRunMemo(await getRepo());
    const { data: exhibitions } = await runRepo.listExhibitions({ limit: 100, includeUnpublished: true });
    let count = 0;
    for (const e of exhibitions.filter((x) => x.endDate >= addDays(today, -CONTACT_LOOKBACK_DAYS))) {
      count += funnel((await loadContactBoard(runRepo, e, today)).rows).todo;
    }
    state.contacts = { fp, day: today, count, at: now };
    log("연락 대기 다시 셈", { count });
    return count;
  });
  plans.push(w.contactsItem({ count: contacts, prev: prev("contacts"), appUrl: APP_URL, nowMs }));

  // ⑦ Aside 감시: 맥에서 읽는다(DB 없음).
  let freeBytes: number | null = null;
  try {
    const s = statfsSync(homedir());
    freeBytes = s.bavail * s.bsize;
  } catch (e) {
    log("남은 공간을 읽지 못했어요", { error: errText(e) });
  }
  plans.push(w.diskItem({ freeBytes, minGb: DISK_MIN_GB, prev: prev("aside-disk"), nowMs }));
  const files = ASIDE_FILES.length ? ASIDE_FILES : DEFAULT_ASIDE_FILES;
  const mtimes = files.flatMap((f) => (existsSync(f) ? [statSync(f).mtimeMs] : []));
  plans.push(
    w.asideStallItem({
      mtimeMs: mtimes.length ? Math.max(...mtimes) : null,
      fileLabel: files.map((f) => basename(f)).join(", "),
      staleMin: ASIDE_STALE_MIN,
      prev: prev("aside-stall"),
      nowMs,
      kstHour: kstHour(nowMs),
      dayStartMs: Date.parse(`${today}T${String(w.ASIDE_START_HOUR).padStart(2, "0")}:00:00+09:00`),
    }),
  );

  /** 한 항목을 슬랙에 맞춘다. 무엇이든 보냈거나 고쳤으면 true. */
  async function apply(plan: ItemPlan): Promise<boolean> {
    const target = { kind: w.BEAVER_KIND, targetKey: plan.key };
    const memo = state.items[plan.key];
    if (plan.state === "skip") return false;

    const thread = async (r: { channel: string; ts: string }, text: string, blocks?: unknown[], mention?: MentionEvent) => {
      const m = mention ? mentionsFor(mention, { env: process.env }) : null;
      if (m?.missing.length) log("부를 사람의 슬랙 id가 없어요", { missing: m.missing });
      await slack.post({ text: m?.text ? `${m.text} ${text}` : text, blocks, channel: r.channel, threadTs: r.ts, ...target });
    };

    if (plan.state === "closed") {
      const wasOpen = !!memo && memo.count > 0;
      if (!wasOpen && !plan.extras.length) {
        state.items[plan.key] = { count: 0, hash: "" };
        return false;
      }
      // 되돌리기 버튼처럼 스레드에 남길 글이 있으면 먼저 해소 문구로 고쳐 ts를 받고, 그 스레드에 단 뒤 닫는다.
      if (plan.extras.length) {
        const r = await slack.upsert(target, { text: plan.text, notify: false });
        for (const x of plan.extras) await thread(r, x.text, x.blocks, x.mention);
        await slack.close(target);
      } else {
        await slack.close(target, { text: plan.text });
      }
      state.items[plan.key] = { count: 0, hash: "" };
      return true;
    }

    const hash = w.textHash(plan.text, plan.blocks);
    const dailyDue = !!plan.daily && memo?.mentionDay !== today;
    const isNew = !memo || memo.count === 0;
    if (!isNew && memo.hash === hash && !plan.extras.length && !dailyDue) return false;

    const r = await slack.upsert(target, {
      text: plan.text,
      blocks: plan.blocks,
      threadNote: plan.note ?? undefined,
      // 새로 생긴 항목만 알림으로 센다. 숫자만 바뀐 고쳐 쓰기는 조용히(공통 규칙 4).
      notify: isNew,
    });
    for (const x of plan.extras) await thread(r, x.text, x.blocks, x.mention);
    let mentionDay = memo?.mentionDay ?? null;
    if (dailyDue && plan.daily) {
      await thread(r, plan.daily.line, undefined, plan.daily.event);
      mentionDay = today;
    }
    state.items[plan.key] = { count: plan.count, hash, mentionDay };
    return true;
  }

  // 슬랙: 항목마다 고쳐 쓰기. 한 항목이 실패해도 나머지는 간다(실패는 publish가 기록하고 #어드민에 알린다).
  // 실패한 항목은 상태를 고치지 않아 다음 회차에 다시 맞춘다.
  let touched = 0;
  for (const plan of plans) {
    try {
      if (await apply(plan)) touched += 1;
    } catch (e) {
      log("항목 보내기 실패, 다음 회차에 다시", { item: plan.key, error: errText(e) });
    }
  }
  state.soon = card.soon;
  state.late = card.late;
  state.lastCheckedAt = now;
  log(DRY ? "점검 찍음(dry-run)" : "점검 끝", { items: plans.map((p) => `${p.key}:${p.state}:${p.count}`), touched });
  if (meter) {
    log("운영 DB 읽기량", meterLine(meter.summary()));
    meter.uninstall();
  }
  if (DRY) {
    log("dry-run — 상태 파일과 기록 표를 고치지 않음");
    return;
  }
  writeState(state);
}

function readState(parse: (raw: unknown) => BeaverState): BeaverState {
  if (!existsSync(STATE_FILE)) return parse(null);
  try {
    return parse(JSON.parse(readFileSync(STATE_FILE, "utf8")));
  } catch (e) {
    // 깨진 파일을 빈 상태로 덮으면 30일 치 오류를 다시 읽고 항목을 새로 올린다. 멈추고 사람이 보게 한다.
    throw new Error(`상태 파일을 읽지 못했어요: ${STATE_FILE} (${errText(e)})`);
  }
}

function writeState(s: BeaverState) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, STATE_FILE);
}

// 돌았다는 기록(0085, 관리자 자동화 화면). dry-run은 남기지 않는다.
void runWithHeartbeat("beaver", main, { skip: DRY }).catch((e) => {
  console.error(e);
  process.exit(1);
});
