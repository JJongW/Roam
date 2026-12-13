/**
 * 부스 고치기(booth-fix.v1) — Ted가 손으로 돌린다. 자동으로 돌지 않는다(워커, cron에 넣지 않는다).
 * brand-fix와 같은 순서와 같은 확인을 쓴다. 다른 점은 고치는 대상이 브랜드가 아니라 부스 본체라는 것뿐이다.
 *
 *   npm run booth-fix -- --manifest data/booth-fixes/<파일>.json            # 드라이런(기본, 쓰지 않음)
 *   npm run booth-fix -- --manifest data/booth-fixes/<파일>.json --apply    # 운영에 씀(행사 slug 입력 확인)
 *   echo <행사 slug> | npm run booth-fix -- --manifest <파일> --apply       # 확인을 파이프로
 *
 * 순서
 *   1. 운영 읽기: 이 행사에서 파일에 적힌 code의 부스
 *   2. 백업: 읽은 행 전부를 data/intake/_backup/에 뜬다(드라이런도 뜬다, gitignore)
 *   3. 계획 출력: 작업마다 write / same / conflict 와 옛 값 → 새 값
 *   4. --apply일 때만, slug를 그대로 입력하면 write만 쓴다. 읽은 뒤 이름이나 company가 바뀌었으면 쓰지 않는다(compare-and-set)
 * 끝나면 --apply 없이 다시 돌려 전부 same인지 본다.
 *
 * 계획은 src/lib/intake/booth-fix.ts(순수). `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { config as loadEnv } from "dotenv";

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

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (n: string) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const manifestPath = one("--manifest");
const apply = argv.includes("--apply");
if (!manifestPath) {
  console.error("사용법: npm run booth-fix -- --manifest <booth-fix.v1.json> [--apply]");
  process.exit(1);
}

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const { createServiceClient } = await import("@/lib/supabase/server");
const { boothFixFileSchema, planBoothFix, summarizeBoothFix } = await import("@/lib/intake/booth-fix");
type Row = Record<string, unknown>;

const file = boothFixFileSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
const repo = await getRepository();
const db = createServiceClient();
const exhibitionId = await repo.getExhibitionIdBySlug(file.exhibitionSlug);
if (!exhibitionId) {
  console.error(`✗ 행사 ${file.exhibitionSlug}가 운영에 없어요`);
  process.exit(1);
}

/** PostgREST는 실패해도 예외를 안 던진다. 읽기 실패를 "0건"으로 보지 않게 여기서 던진다. */
function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} 실패: ${res.error.message}`);
  if (res.data == null) throw new Error(`${what} 실패: 결과가 없어요`);
  return res.data;
}

// 1. 읽기
const codes = [...new Set(file.ops.map((o) => o.code))];
const rows = must(
  await db.from("booth").select("id,code,kind,name,company").eq("exhibition_id", exhibitionId).in("code", codes),
  "부스 읽기",
) as Row[];
const booths = new Map<string, { id: string; code: string; kind: string; name: string; company: string }[]>();
for (const r of rows) {
  const b = { id: String(r.id), code: String(r.code), kind: String(r.kind), name: String(r.name), company: String(r.company) };
  booths.set(b.code, [...(booths.get(b.code) ?? []), b]);
}
const plans = planBoothFix(file, { exhibitionId, booths });

// 2. 백업
const at = new Date().toISOString().replace(/[:.]/g, "-");
const backup = resolve(`data/intake/_backup/booth-fix-${file.exhibitionSlug}-${apply ? "before-apply" : "dry-run"}-${at}.json`);
mkdirSync(dirname(backup), { recursive: true });
writeFileSync(backup, `${JSON.stringify({ takenAt: new Date().toISOString(), manifest: manifestPath, exhibitionId, booths: rows }, null, 1)}\n`);
console.log(`✓ 백업 → ${backup}`);

// 3. 계획
console.log(`행사 ${file.exhibitionSlug}(${exhibitionId}), ${apply ? "적용" : "드라이런(쓰지 않음)"}`);
for (const p of plans) {
  console.log(`${p.action.padEnd(8)} ${p.op.key} ${p.op.op} — ${p.message}`);
  if (p.action === "write") for (const c of p.changes) console.log(`           ${c.what}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
}
const s = summarizeBoothFix(plans);
console.log(`booth-fix ${plans.length}건 → 쓸 것 ${s.write}, 같음 ${s.same}, 충돌 ${s.conflict}`);

if (!apply) {
  console.log("드라이런이라 운영 DB에 쓰지 않았어요. 적용은 --apply");
  process.exit(0);
}
if (s.write === 0) {
  console.log("쓸 것이 없어요. 아무것도 쓰지 않았어요");
  process.exit(0);
}

// 4. 확인(터미널 입력 또는 파이프 한 줄)
const answer = await new Promise<string>((done) => {
  if (process.stdin.isTTY) process.stdout.write(`운영에 씁니다. 계속하려면 ${file.exhibitionSlug} 를 그대로 입력하세요: `);
  const rl = createInterface({ input: process.stdin, terminal: false });
  let got = false;
  rl.once("line", (line) => {
    got = true;
    rl.close();
    done(line.trim());
  });
  rl.once("close", () => {
    if (!got) done("");
  });
});
if (answer !== file.exhibitionSlug) {
  console.log("멈췄어요. 아무것도 쓰지 않았어요");
  process.exit(1);
}

let written = 0;
for (const p of plans) {
  if (p.action !== "write" || !p.write) continue;
  const w = p.write;
  // compare-and-set: 읽은 이름과 company가 그대로일 때만 바뀐다. 0행이면 그사이 누가 고친 것.
  const res = must(
    await db
      .from("booth")
      .update({ name: w.set.name, company: w.set.company })
      .eq("id", w.boothId)
      .eq("exhibition_id", exhibitionId)
      .eq("name", w.expected.name)
      .eq("company", w.expected.company)
      .select("id"),
    "부스 이름 바꾸기",
  ) as Row[];
  if (res.length !== 1) {
    console.log(`  ! ${p.op.key}: 읽은 뒤 부스가 바뀌어 쓰지 않았어요(${res.length}행)`);
    continue;
  }
  written++;
  console.log(`  ✓ ${p.op.key} ${p.op.op}`);
}
console.log(`끝났어요. ${written}건 씀. 같은 명령을 --apply 없이 다시 돌려 전부 같음이 나오는지 보세요`);
