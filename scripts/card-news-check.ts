/**
 * 카드뉴스 편 검사 기록 넣기(0092, PRD 인터뷰 10). Roam 밖(Roam-design)에서 도는 윤문, 문구 검사, 브랜드 검토 결과를
 * 그 편의 기록에 한 줄 덧붙인다. 드라이런, 허락 문, 미리보기는 ig:publish가 스스로 남기므로 여기서 받지 않는다.
 *
 *   npm run card-news:check -- --episode newyear-store-2026:6 --step copy_lint --exit-code $?
 *   npm run card-news:check -- --episode newyear-store-2026:6 --step brand_review --result fail --summary "3장 '전시' 표현"
 *   ... --dry-run   # 쓰지 않고 남길 줄만 찍는다
 *
 * 덧붙이기만 한다(고치거나 지우지 않는다). 사람이 화면에서 입력하는 칸은 없다.
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config as loadEnv } from "dotenv";

const { parseRecordArgs, CHECK_STEP_LABEL, CHECK_SOURCE_RECORD } = await import("@/lib/card-news/check-log");
const parsed = parseRecordArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(`✗ ${parsed.reason}`);
  process.exit(1);
}
const args = parsed.args;
const line = `${args.episode} ${CHECK_STEP_LABEL[args.step]} ${args.result === "pass" ? "통과" : "걸림"}${args.summary ? `: ${args.summary}` : ""}`;

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}

if (args.dryRun) {
  console.log(`드라이런, 남기지 않았어요: ${line}`);
  process.exit(0);
}

loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 기록이 아니라 멈춰요");
  process.exit(1);
}
const { getRepository } = await import("@/lib/repositories");
const { findEpisode } = await import("@/lib/card-news/posted");
const { getCardNewsCheckStore } = await import("@/lib/card-news/check-log-store");

const found = await findEpisode(await getRepository(), args.episode);
if (!found.ok) {
  console.error(`✗ ${found.reason}`);
  process.exit(1);
}
try {
  await getCardNewsCheckStore().add({
    episodeId: found.episode.id,
    step: args.step,
    result: args.result,
    source: CHECK_SOURCE_RECORD,
    summary: args.summary,
    detail: null,
  });
} catch (e) {
  console.error(`✗ 기록을 남기지 못했어요. 마이그레이션 0092를 적용했는지 확인해 주세요: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
console.log(`남겼어요: ${line}`);
