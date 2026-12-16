/**
 * 카드뉴스 편 맞추기(card-news.v1 → card_news_episode, 0084). 헤더가 파일을 고치고 드라이런을 돌리고, --apply는 Ted가 돌린다.
 *
 *   npm run card-news -- --file data/card-news/<박람회 slug>.json            # 드라이런(기본): DB를 읽어 바뀔 칸만 찍는다
 *   npm run card-news -- --file data/card-news/<박람회 slug>.json --apply    # 운영에 씀(박람회 slug 입력 확인)
 *   echo <박람회 slug> | npm run card-news -- --file <파일> --apply          # 확인을 파이프로
 *   npm run card-news -- --file <파일> --planned-from-file                   # 관리자에서 정한 올릴 시각도 파일 값으로 덮기
 *   npm run card-news -- --file <파일> --admin-from-file                     # 관리자에서 고친 칸(상태, 확답 등)도 파일 값으로 덮기
 *
 * 파일에 적힌 칸만 맞춘다. 편과 브랜드 줄을 지우지 않는다 — DB에만 있는 편은 "파일에 없음"으로 찍기만 한다.
 * 올릴 시각은 관리자(/admin/content)에서 정한다. DB에 정한 시각이 있고 파일과 다르면 DB를 두고 알리기만 한다
 * (파일 시각은 DB가 비었거나 시각 미정일 때만 들어간다). 파일로 덮으려면 --planned-from-file.
 * 편 상태, 올린 시각과 주소, 메모, 브랜드 확답도 관리자에서 고친다(2026-12-16). 관리자에서 고친 칸(change_log source=admin)은
 * 파일 값이 달라도 DB를 두고 알리기만 한다. 파일은 새 편, 새 브랜드 줄, 관리자가 안 건드린 칸을 한꺼번에 넣는 길이다.
 * participantId 없이 이름만 적은 브랜드는 그 박람회 출전 표기 이름으로 찾고, 못 찾으면 쓰지 않고 알린다.
 * 계획은 src/lib/card-news/sync.ts(순수). `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { config as loadEnv } from "dotenv";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (n: string) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const filePath = one("--file");
const apply = argv.includes("--apply");
const plannedFromFile = argv.includes("--planned-from-file");
const adminFromFile = argv.includes("--admin-from-file");
if (!filePath) {
  console.error("사용법: npm run card-news -- --file data/card-news/<박람회 slug>.json [--apply] [--planned-from-file] [--admin-from-file]");
  process.exit(1);
}

const { cardNewsFileSchema } = await import("@/lib/card-news/schema");
const parsed = cardNewsFileSchema.safeParse(JSON.parse(readFileSync(filePath, "utf8")));
if (!parsed.success) {
  console.error(`✗ 파일 형식이 맞지 않아요: ${filePath}`);
  for (const i of parsed.error.issues) console.error(`  - ${i.path.join(".") || "파일"}: ${i.message}`);
  process.exit(1);
}
const file = parsed.data;

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";

const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const { getRepository } = await import("@/lib/repositories");
const { planCardNewsSync, formatCardNewsPlan, hasWrites, applyCardNewsSync } = await import("@/lib/card-news/sync");
const { summarizeEpisodes } = await import("@/lib/card-news/model");
const { loadCardNewsAdminEdits } = await import("@/lib/card-news/admin-edits");
const repo = await getRepository();

// 운영 읽기: 박람회, 이 박람회 편, 출전(이름으로 찾기용).
const exhibitionId = await repo.getExhibitionIdBySlug(file.slug);
if (exhibitionId !== file.exhibitionId) {
  console.error(`✗ slug ${file.slug}의 박람회는 ${exhibitionId ?? "(없음)"}인데 파일엔 ${file.exhibitionId}라고 적혀 있어요`);
  process.exit(1);
}
async function readPlan() {
  const current = await repo.listCardNewsEpisodes({ exhibitionId: file.exhibitionId });
  const graph = await repo.loadExhibitorGraph();
  const participants = graph.participants.filter((p) => p.exhibitionId === file.exhibitionId);
  const adminEdits = await loadCardNewsAdminEdits(repo, file.exhibitionId);
  return { plan: planCardNewsSync(file, current, participants, { plannedFromFile, adminEdits, adminFromFile }), current };
}

const { plan, current } = await readPlan();
console.log(`${file.slug}: DB ${summarizeEpisodes(current)} / 파일 ${summarizeEpisodes(file.episodes)}`);
for (const l of formatCardNewsPlan(plan)) console.log(l);
const unresolved = plan.episodes.reduce((n, e) => n + e.unresolved.length, 0);
if (unresolved) console.log(`! 출전을 못 정한 브랜드 ${unresolved}곳은 쓰지 않아요. participantId를 적거나 이름을 출전 표기대로 고쳐 주세요`);

if (!hasWrites(plan)) {
  console.log("바뀔 것이 없어요");
  process.exit(0);
}
if (!apply) {
  console.log("드라이런이에요. 운영에 쓰려면 --apply를 붙여요(Ted만)");
  process.exit(0);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`운영 card_news_episode에 씁니다. 계속하려면 박람회 slug ${file.slug} 를 그대로 입력하세요: `)).trim();
rl.close();
if (answer !== file.slug) {
  console.log("멈췄어요. 아무것도 쓰지 않았어요");
  process.exit(0);
}
const n = await applyCardNewsSync(repo, plan);
console.log(`✓ 편 ${n.episodes}개, 브랜드 줄 ${n.brands}개를 썼어요`);
// 다시 읽어 전부 같은지 본다.
const after = await readPlan();
console.log(hasWrites(after.plan) ? "! 다시 읽었더니 아직 다른 칸이 있어요. 드라이런으로 확인해 주세요" : `✓ 다시 읽었더니 파일과 같아요(${summarizeEpisodes(after.current)})`);
