/**
 * 회차 원고(Roam-design docs/content/engine/runs) → 카드뉴스 편(card_news_episode, 0084). 2026-12-08 PRD 인터뷰 10, 17.
 * 원고를 읽어 드라이런으로 보여 주고, Ted가 확인한 뒤 --apply로 넣는다. 새 회차도 같은 명령이다.
 *
 *   npm run card-news:runs -- --fair newyear-store-2026 --fair hometabledeco-2026 --fair moongu-2026-winter   # 드라이런(기본): DB를 읽어 바뀔 칸만 찍는다
 *   npm run card-news:runs -- --fair <slug> --offline        # DB 없이 원고에서 읽은 편만 찍는다
 *   npm run card-news:runs -- --fair <slug> --apply          # 운영에 씀(Ted만, 박람회 slug 입력 확인)
 *   --runs <폴더>  원고 폴더(기본: 본 체크아웃 옆 ../Roam-design/docs/content/engine/runs)
 *   --include-past  이미 지난 날짜의 편성표 제안도 넣는다(기본은 드라이런에 알리고 뺀다)
 * Roam-design에서 커밋 안 된 원고를 읽으면 맨 위에 알린다.
 *
 * 읽기 규칙은 src/lib/card-news/runs.ts(순수), 쓰기는 npm run card-news와 같은 planCardNewsSync, applyCardNewsSync.
 * data/card-news/<slug>.json(헤더가 고침)이 있으면 그 편은 그 파일이 이긴다. 원고는 Roam-design에서 읽기만 한다.
 * 편(박람회 + 번호)으로 맞추므로 여러 번 돌려도 같다. 편과 브랜드 줄을 지우지 않는다.
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { config as loadEnv } from "dotenv";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const all = (n: string) => argv.flatMap((a, i) => (a === n && argv[i + 1] ? [argv[i + 1]] : []));
const one = (n: string) => all(n)[0];
const fairs = all("--fair");
const apply = argv.includes("--apply");
const offline = argv.includes("--offline");
const includePast = argv.includes("--include-past");
if (fairs.length === 0 || (apply && offline)) {
  console.error("사용법: npm run card-news:runs -- --fair <박람회 slug> [--fair ...] [--runs <폴더>] [--offline | --apply]");
  process.exit(1);
}
for (const f of fairs) {
  if (!/^[a-z0-9-]+$/.test(f)) {
    console.error(`✗ 박람회 slug가 이상해요: ${f}`);
    process.exit(1);
  }
}

function mainCheckout(): string {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  return dirname(common);
}
const runsDir = resolve(one("--runs") ?? join(mainCheckout(), "../Roam-design/docs/content/engine/runs"));
if (!existsSync(runsDir)) {
  console.error(`✗ 원고 폴더가 없어요: ${runsDir}. --runs로 알려 주세요`);
  process.exit(1);
}

const { readRunEpisodes, mergeWithDataFile, guardAgainstCurrent, applyCreateOnlyBrands, dropPastProposals, uncommittedSources, toCardNewsFile, formatRunRead } = await import(
  "@/lib/card-news/runs"
);
const { todayISO } = await import("@/lib/exhibition/current");
const today = todayISO();
const { cardNewsFileSchema } = await import("@/lib/card-news/schema");

// 원고 폴더 읽기(읽기만). runs 밖으로 나가는 경로는 읽지 않는다.
const inside = (p: string) => {
  const abs = resolve(runsDir, p);
  return abs.startsWith(`${runsDir}/`) ? abs : null;
};
const files = {
  dirs: readdirSync(runsDir).filter((n) => statSync(join(runsDir, n)).isDirectory()),
  list: (dir: string) => {
    const abs = inside(dir);
    return abs && existsSync(abs) && statSync(abs).isDirectory() ? readdirSync(abs) : [];
  },
  read: (path: string) => {
    const abs = inside(path);
    return abs && existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
  },
};

function dataFile(slug: string) {
  const p = resolve("data/card-news", `${slug}.json`);
  if (!existsSync(p)) return null;
  const parsed = cardNewsFileSchema.safeParse(JSON.parse(readFileSync(p, "utf8")));
  if (!parsed.success) {
    console.error(`✗ data/card-news/${slug}.json 형식이 맞지 않아요. npm run card-news -- --file 로 먼저 고쳐 주세요`);
    process.exit(1);
  }
  return parsed.data;
}

const reads = fairs.map((fair) => {
  const read = readRunEpisodes(files, fair);
  const file = dataFile(fair);
  return { fair, read, file, merged: mergeWithDataFile(read.episodes, file) };
});

// 커밋 안 된 원고 알림(맨 위). 원고 레포가 git이 아니거나 못 읽으면 그렇다고만 적는다.
{
  const used = reads.flatMap((r) =>
    r.merged
      .filter((e) => e.origin !== "file")
      .map((e) => e.source.replace(/^runs\//, ""))
      .map((s) => (s.endsWith(".md") ? s : `${s}/`)),
  );
  try {
    const top = execFileSync("git", ["-C", runsDir, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    const rel = runsDir.slice(top.length + 1);
    const porcelain = execFileSync("git", ["-C", top, "-c", "core.quotepath=false", "status", "--porcelain", "--untracked-files=all", "--", rel], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    const dirty = uncommittedSources(porcelain, [...new Set(used)].map((u) => `${rel}/${u}`));
    if (dirty.length) {
      console.log(`! Roam-design에 커밋 안 된 원고 ${dirty.length}개를 읽었어요. 머지된 원고와 다를 수 있어요:`);
      for (const d of dirty) console.log(`    ${d}`);
    }
  } catch {
    console.log("! 원고 폴더의 커밋 상태를 읽지 못했어요(git 아님). 커밋된 원고인지 직접 확인해 주세요");
  }
}

/** 지난 날짜 제안 빼기. 뺀 것은 알림 줄로 돌려준다(편 목록 뒤에 찍는다). */
function withoutPast(r: (typeof reads)[number], current: { no: number }[]) {
  const { kept, past } = dropPastProposals(r.merged, current, today, includePast);
  const lines = past.map(
    (p) =>
      `  ! ${p.episode.no}편 ${p.episode.title}: 제안 날짜 ${p.episode.plannedAt?.slice(0, 10)}가 이미 지났어요. ${includePast ? "--include-past라 넣어요" : "빼요(넣으려면 --include-past)"}`,
  );
  return { kept, lines };
}

if (offline) {
  for (const r of reads) {
    const { kept, lines } = withoutPast(r, []);
    for (const l of [...formatRunRead(r.read, kept), ...lines]) console.log(l);
  }
  console.log("DB를 읽지 않았어요(--offline). 바뀔 칸은 --offline 없이 드라이런으로 봐요");
  process.exit(0);
}

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const main = join(mainCheckout(), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";

const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요(원고만 보려면 --offline)");
  process.exit(1);
}
const { getRepository } = await import("@/lib/repositories");
const { planCardNewsSync, formatCardNewsPlan, hasWrites, applyCardNewsSync } = await import("@/lib/card-news/sync");
const { summarizeEpisodes } = await import("@/lib/card-news/model");
const { loadCardNewsAdminEdits } = await import("@/lib/card-news/admin-edits");
const repo = await getRepository();
const graph = await repo.loadExhibitorGraph();

/** 0100(planned_tentative) 칸이 운영에 있나. 읽기만 한다. */
async function has0100(): Promise<boolean> {
  const { createServiceClient } = await import("@/lib/supabase/server");
  const { error } = await createServiceClient().from("card_news_episode").select("planned_tentative").limit(1);
  return !error;
}
const ready0100 = await has0100();
if (!ready0100) console.log("! 운영에 0100(card_news_episode.planned_tentative)이 아직 없어요. 드라이런은 되지만 --apply는 0100을 적용한 뒤에만 써요");

async function planFor(r: (typeof reads)[number], exhibitionId: string) {
  const current = await repo.listCardNewsEpisodes({ exhibitionId });
  const { kept, lines: pastLines } = withoutPast(r, current);
  const guarded = guardAgainstCurrent(kept, current);
  const file = cardNewsFileSchema.safeParse(toCardNewsFile(r.fair, exhibitionId, guarded));
  if (!file.success) {
    return { error: file.error.issues.map((i) => `${i.path.join(".") || "파일"}: ${i.message}`), current, guarded, pastLines };
  }
  const participants = graph.participants.filter((p) => p.exhibitionId === exhibitionId);
  // 이 스크립트는 있는 브랜드 줄을 고치지 않는다(새로 만들기만).
  // 관리자에서 고친 칸(상태 등)은 앞으로만 규칙으로도 옮기지 않는다(lib/card-news/admin-edits.ts).
  const adminEdits = await loadCardNewsAdminEdits(repo, exhibitionId);
  return { plan: applyCreateOnlyBrands(planCardNewsSync(file.data, current, participants, { adminEdits })), current, guarded, pastLines };
}

let anyWrites = false;
const ready: { fair: string; exhibitionId: string; r: (typeof reads)[number] }[] = [];
for (const r of reads) {
  const exhibitionId = await repo.getExhibitionIdBySlug(r.fair);
  if (!exhibitionId) {
    console.log(`✗ ${r.fair}: 운영에 이 slug의 박람회가 없어요. 행사 행을 먼저 넣어요(/admin/intake). 건너뛰어요`);
    continue;
  }
  if (r.file && r.file.exhibitionId !== exhibitionId) {
    console.log(`✗ ${r.fair}: data 파일엔 ${r.file.exhibitionId}, 운영엔 ${exhibitionId}예요. 건너뛰어요`);
    continue;
  }
  const p = await planFor(r, exhibitionId);
  for (const l of [...formatRunRead(r.read, p.guarded), ...p.pastLines]) console.log(l);
  if ("error" in p) {
    console.log(`✗ ${r.fair}: 편 모양이 맞지 않아 쓰지 않아요`);
    for (const e of p.error ?? []) console.log(`    - ${e}`);
    continue;
  }
  console.log(`  DB ${summarizeEpisodes(p.current)}`);
  for (const l of formatCardNewsPlan(p.plan)) console.log(`  ${l}`);
  if (hasWrites(p.plan)) {
    anyWrites = true;
    ready.push({ fair: r.fair, exhibitionId, r });
  } else console.log("  바뀔 것이 없어요");
}

if (!anyWrites) process.exit(0);
if (!apply) {
  console.log("드라이런이에요. 운영에 쓰려면 --apply를 붙여요(Ted만)");
  process.exit(0);
}
if (!ready0100) {
  console.error("✗ 0100이 운영에 없어 아무것도 쓰지 않고 멈춰요. Supabase SQL Editor에서 0100_card_news_planned_tentative.sql을 적용한 뒤 다시 돌려 주세요");
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
for (const x of ready) {
  const answer = (await rl.question(`운영 card_news_episode에 씁니다(${x.fair}). 계속하려면 박람회 slug ${x.fair} 를 그대로 입력하세요: `)).trim();
  if (answer !== x.fair) {
    console.log(`  ${x.fair}: 멈췄어요. 쓰지 않았어요`);
    continue;
  }
  // 입력을 기다리는 사이 바뀌었을 수 있어 다시 읽어 계획을 만든다.
  const p = await planFor(x.r, x.exhibitionId);
  if ("error" in p || !p.plan) continue;
  const n = await applyCardNewsSync(repo, p.plan);
  console.log(`  ✓ ${x.fair}: 편 ${n.episodes}개, 브랜드 줄 ${n.brands}개를 썼어요`);
  const after = await planFor(x.r, x.exhibitionId);
  console.log("plan" in after && after.plan && !hasWrites(after.plan) ? `  ✓ 다시 읽었더니 원고와 같아요(${summarizeEpisodes(after.current)})` : "  ! 다시 읽었더니 아직 다른 칸이 있어요. 드라이런으로 확인해 주세요");
}
rl.close();
