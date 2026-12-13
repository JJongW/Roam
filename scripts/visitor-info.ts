/**
 * 관람 안내 데이터 파일 → 운영 DB(0102 exhibition.visitor_info). 기본은 드라이런이다. **`--apply`는 Ted만.**
 *
 *   npm run visitor-info                       # data/visitor-info/*.json 전부, 드라이런
 *   npm run visitor-info -- --slug hometabledeco-2026
 *   npm run visitor-info -- --apply            # 실제로 쓴다(change_log에 한 줄씩)
 *
 * - `.env`를 이 체크아웃, 없으면 본 체크아웃에서 읽는다(값은 출력하지 않는다).
 * - 못 찾은 파일(found false)은 건너뛰고, 이미 저장된 관람 안내를 지우지 않는다.
 * - 운영 시간 날짜가 행사 기간 밖이면 그 행사는 건너뛴다(planVisitorInfo).
 * - 드라이런은 저장소의 쓰기를 막아 둔다. 불리면 멈춘다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config as loadEnv } from "dotenv";

function findEnvPath(): string | null {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  // GitHub Actions: .env 없이 Secrets가 환경 변수로 들어온다.
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
const envPath = findEnvPath();
if (envPath) loadEnv({ path: envPath, quiet: true });
process.env.ROAM_WORKER = "1";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes("--apply");
const onlySlug = one("--slug");
const dir = resolve(one("--dir") ?? "data/visitor-info");

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
const { visitorInfoFileSchema, describeDay } = await import("@/lib/exhibition/visitor-info");
const { planVisitorInfo } = await import("@/lib/exhibition/visitor-info-plan");
const { saveVisitorInfo } = await import("@/lib/admin/visitor-info");

if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영이 아니라 멈춰요");
  process.exit(1);
}

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => {
    const r = visitorInfoFileSchema.safeParse(JSON.parse(readFileSync(join(dir, f), "utf8")));
    if (!r.success) {
      console.error(`✗ ${f}: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
      process.exit(1);
    }
    if (`${r.data.slug}.json` !== f) {
      console.error(`✗ ${f}: 파일 이름과 slug(${r.data.slug})가 달라요`);
      process.exit(1);
    }
    return r.data;
  })
  .filter((f) => !onlySlug || f.slug === onlySlug);
if (onlySlug && files.length === 0) {
  console.error(`✗ ${onlySlug}.json이 없어요`);
  process.exit(1);
}

const real = await getRepository();
const repo = apply
  ? real
  : new Proxy(real, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== "function") return v;
        if (prop === "setExhibitionVisitorInfo" || prop === "recordChange")
          return () => Promise.reject(new Error(`드라이런에서 쓰기(${String(prop)})가 불렸어요. 멈춰요`));
        return v.bind(target);
      },
    });

const { data: exhibitions } = await repo.listExhibitions({ includeUnpublished: true, limit: 1000 });
const columnReady = exhibitions.some((e) => e.visitorInfo !== undefined);
const plan = planVisitorInfo(files, exhibitions);

console.log(`관람 안내 ${apply ? "적용" : "드라이런(쓰지 않음)"} — 파일 ${files.length}개`);
if (!columnReady) console.log("  ! 운영 DB에 0102(visitor_info)가 아직 없어 보여요. 지금 값은 모두 비어 있다고 봤어요");
let wrote = 0;
let failed = 0;
for (const row of plan) {
  if (row.action === "skip") {
    console.log(`  - ${row.slug}: 건너뜀(${row.reason})`);
    continue;
  }
  const gap = row.missing.length ? ` / 확인 못 한 날 ${row.missing.join(", ")}` : "";
  if (row.action === "same") {
    console.log(`  = ${row.slug}: 이미 같아요${gap}`);
    continue;
  }
  console.log(`  + ${row.slug}: ${row.before ? "고침" : "새로 넣음"}${gap}`);
  for (const d of row.after.days) console.log(`      ${describeDay(d)}`);
  if (row.after.admission) console.log(`      입장료: ${row.after.admission}`);
  if (row.after.reentry) console.log(`      다시 들어오기: ${row.after.reentry}`);
  if (row.after.notes) console.log(`      알릴 것: ${row.after.notes}`);
  for (const s of row.after.sources) console.log(`      출처: ${s.label} ${s.url}`);
  if (!apply) continue;
  const r = await saveVisitorInfo(repo, {
    id: row.exhibitionId,
    info: row.after,
    actor: "script:visitor-info",
    source: "visitor-info-file",
    reason: `관람 안내 데이터 파일(data/visitor-info/${row.slug}.json)`,
  });
  if (r.ok) {
    wrote++;
    console.log(`      → 저장${r.changed ? "" : "(바뀐 것 없음)"}`);
  } else {
    failed++;
    console.log(`      ✗ ${r.reason}`);
  }
}
if (apply) console.log(`  저장 ${wrote}건, 실패 ${failed}건`);
else console.log("  쓰려면 --apply(Ted)");
if (failed) process.exit(1);
