/**
 * 태그 데이터베이스 불러오기 — Roam-design taxonomy/*.json을 taxonomy_tag(0083)에 넣는다.
 * 원천은 Roam-design이다. 여기서 태그를 고치지 않는다(틀리면 Roam-design 파일을 고치고 다시 돌린다).
 *
 *   npm run taxonomy:load -- [--dir ../Roam-design/taxonomy] [--version <버전>]            # 드라이런(기본): 파일만 읽고 수를 센다
 *   npm run taxonomy:load -- [--dir ...] [--version <버전>] --apply                       # 운영에 씀(Ted만, 확인 입력)
 *
 * 드라이런은 .env도 DB도 읽지 않는다. --apply만 .env(이 체크아웃, 없으면 본 체크아웃)를 읽고 값은 출력하지 않는다.
 * 검사에 걸리면(errors) --apply여도 쓰지 않는다. 0083이 적용된 DB에서만 된다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseTaxonomyFiles } from "@/lib/tags/taxonomy-file";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes("--apply");
const dir = resolve(one("--dir") ?? "../Roam-design/taxonomy");

if (!existsSync(dir) || !statSync(dir).isDirectory()) {
  console.error(`✗ taxonomy 폴더가 없어요: ${dir}`);
  console.error("사용법: npm run taxonomy:load -- [--dir <Roam-design/taxonomy>] [--version <버전>] [--apply]");
  process.exit(1);
}

/** 폴더 아래 *.json 전부(하위 폴더 포함, ._ 파일과 숨김 파일은 거른다). */
function jsonFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith(".")) continue;
    const p = join(root, name);
    if (statSync(p).isDirectory()) out.push(...jsonFiles(p));
    else if (name.endsWith(".json")) out.push(p);
  }
  return out;
}

const files = jsonFiles(dir).map((path) => {
  try {
    return { path, json: JSON.parse(readFileSync(path, "utf8")) as unknown };
  } catch (e) {
    return { path, json: { __parseError: String(e) } };
  }
});
const result = parseTaxonomyFiles(files, { version: one("--version") });
const fmt = (m: Record<string, number>) =>
  Object.entries(m)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");

console.log(`폴더 ${dir}, 파일 ${files.length}개, 버전 ${result.version ?? "(없음)"}`);
console.log(`태그 ${result.counts.total}개`);
console.log(`  축: ${fmt(result.counts.byAxis)}`);
console.log(`  갈래: ${fmt(result.counts.byFacet)}`);
console.log(`  출처: ${fmt(result.counts.bySource)}`);
console.log(`  깊이: ${fmt(result.counts.byDepth)}`);
console.log(`  더 쓰지 않음 ${result.counts.deprecated}, 한글 이름 없음 ${result.counts.withoutNameKo}, 동의어 있음 ${result.counts.withSynonyms}`);
for (const w of result.warnings) console.log(`  ! ${w}`);
if (result.errors.length) {
  console.error(`✗ 검사에 걸렸어요 ${result.errors.length}건. 넣지 않아요`);
  for (const e of result.errors) console.error(`  - ${e}`);
  process.exit(1);
}
if (!apply) {
  console.log("드라이런이에요. 운영에 쓰려면 --apply를 붙여요(Ted만)");
  process.exit(0);
}

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
const { config: loadEnv } = await import("dotenv");
loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`운영 taxonomy_tag에 ${result.counts.total}개를 덮어써요. 계속하려면 버전 ${result.version} 을 그대로 입력하세요: `)).trim();
rl.close();
if (answer !== result.version) {
  console.log("멈췄어요. 아무것도 쓰지 않았어요");
  process.exit(0);
}
const { getRepository } = await import("@/lib/repositories");
const repo = await getRepository();
const n = await repo.upsertTaxonomyTags(result.tags);
console.log(`✓ ${n}개를 넣었어요(버전 ${result.version})`);
