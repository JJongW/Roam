/**
 * 부스 짧은 요약 만들기(0104, 2026-12-11 Ted 16번) — Ted가 손으로 돌린다. 워커와 cron에 넣지 않는다.
 * 결정 기록: docs/decisions/2026-12-12_부스-짧은-요약.md
 *
 *   # 드라이런(기본): 운영은 읽기만. 모델로 요약을 써서 계획 파일과 표를 낸다(운영에 안 씀)
 *   npm run booth-summary:short -- --slug newyear-store-2026
 *   npm run booth-summary:short -- --slug newyear-store-2026 --limit 10        # 앞에서 10곳만(표본)
 *   npm run booth-summary:short -- --slug newyear-store-2026 --codes A01,A02   # 고른 부스만
 *   npm run booth-summary:short -- --slug newyear-store-2026 --force           # 소개가 그대로여도 자동 요약을 다시 쓴다
 *   # 적용: 드라이런이 낸 계획 파일 그대로 쓴다(모델을 다시 부르지 않는다). 행사 slug를 그대로 입력해 확인
 *   npm run booth-summary:short -- --apply --plan data/intake/_backup/booth-short-summary-plan-<slug>-<시각>.json
 *   echo <slug> | npm run booth-summary:short -- --apply --plan <계획 파일>     # 확인을 파이프로
 *
 * 부스마다 할 일(lib/booth/short-summary.ts planShortSummaryAction)
 *   write    소개를 한두 줄로 줄여 쓴다. 규칙 검사(generatedSummaryIssues)에 걸리면 글과 걸린 점을 같이 저장하고, 앱은 태그 한 줄을 본다
 *   tagline  요약은 그대로, 태그 한 줄만(사람이 확인한 취향 태그. 없으면 비워 두고 API가 분류 이름을 쓴다)
 *   clear    소개가 없어져 자동 요약을 비운다
 *   keep     사람이 고쳤거나 숨긴 줄. 글은 건드리지 않는다
 *   same     할 일 없음
 * 재료는 부스 화면 소개 순서와 같다: 브랜드가 보낸 소개 > Roam이 다시 쓴 브랜드 소개 > 부스 저작 요약 > 주최 측 원문(시드 합성 빼고).
 * 쓰기는 조건부: 드라이런 뒤 그 줄이 바뀌었으면(사람이 어드민에서 고침 등) 건너뛴다. 바뀐 칸은 change_log(booth_short_summary)에 남는다.
 * 끝나면 --apply 없이 다시 돌려 전부 same이나 keep인지 본다.
 *
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다. 계획과 백업은 data/intake/_backup/(gitignore).
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { config as loadEnv } from "dotenv";
import type { BoothShortSummary } from "@/lib/types";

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
const apply = argv.includes("--apply");
const force = argv.includes("--force");
const planPath = one("--plan");
const slugArg = one("--slug");
const limit = one("--limit") ? Number(one("--limit")) : Infinity;
const codes = one("--codes")?.split(",").map((c) => c.trim()).filter(Boolean);
const concurrency = Math.max(1, Number(one("--concurrency") ?? 4));
const actor = one("--actor") ?? "ted:booth-short-summary";
const outDir = resolve(one("--out-dir") ?? "data/intake/_backup");
const SOURCE = "script:booth-short-summary";

if (apply ? !planPath : !slugArg) {
  console.error(
    "사용법: npm run booth-summary:short -- --slug <행사 slug> [--limit N] [--codes A01,A02] [--force]\n" +
      "        npm run booth-summary:short -- --apply --plan <계획 파일>",
  );
  process.exit(1);
}

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const { isMissingTableError } = await import("@/lib/repositories/errors");
const repo = await getRepository();
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
mkdirSync(outDir, { recursive: true });

type Action = import("@/lib/booth/short-summary").ShortSummaryAction;
interface Entry {
  boothId: string;
  code: string | null;
  name: string;
  action: Action;
  /** 드라이런 때 줄(없으면 null). 적용 때 updatedAt이 다르면 건너뛴다. */
  before: Pick<BoothShortSummary, "text" | "origin" | "hidden" | "tagLine" | "issues" | "updatedAt"> | null;
  material: { source: NonNullable<BoothShortSummary["inputSource"]>; hash: string; text: string } | null;
  /** write일 때 모델이 쓴 글과 걸린 점. */
  draft: { text: string; issues: string[]; tries: number } | null;
  tagLine: string | null;
  error?: string;
}
interface Plan {
  version: "booth-short-summary.v1";
  createdAt: string;
  slug: string;
  exhibitionId: string;
  tableMissing: boolean;
  entries: Entry[];
}

const show = (s: string | null | undefined, n = 60) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : "—");

// ---------------------------------------------------------------------------
// 적용
// ---------------------------------------------------------------------------
if (apply) {
  const plan = JSON.parse(readFileSync(planPath!, "utf8")) as Plan;
  if (plan.version !== "booth-short-summary.v1") throw new Error(`계획 파일 모양이 달라요: ${plan.version}`);
  const todo = plan.entries.filter((e) => e.action === "write" || e.action === "tagline" || e.action === "clear");
  console.log(`행사 ${plan.slug}(${plan.exhibitionId}) 계획 ${plan.createdAt}, 쓸 것 ${todo.length}곳`);
  if (todo.length === 0) {
    console.log("쓸 것이 없어요. 아무것도 쓰지 않았어요");
    process.exit(0);
  }
  let current: BoothShortSummary[];
  try {
    current = await repo.listBoothShortSummaries(todo.map((e) => e.boothId));
  } catch (e) {
    if (isMissingTableError(e)) {
      console.error("✗ booth_short_summary 표(0104)가 없어요. supabase/migrations/0104_booth_short_summary.sql을 먼저 적용해 주세요");
      process.exit(1);
    }
    throw e;
  }
  const backup = join(outDir, `booth-short-summary-apply-before-${plan.slug}-${stamp}.json`);
  writeFileSync(backup, `${JSON.stringify({ takenAt: new Date().toISOString(), plan: planPath, rows: current }, null, 1)}\n`);
  console.log(`✓ 백업 → ${backup}`);

  const answer = await new Promise<string>((done) => {
    if (process.stdin.isTTY) process.stdout.write(`운영에 씁니다. 계속하려면 ${plan.slug} 를 그대로 입력하세요: `);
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
  if (answer !== plan.slug) {
    console.log("멈췄어요. 아무것도 쓰지 않았어요");
    process.exit(1);
  }

  const byBooth = new Map(current.map((r) => [r.boothId, r]));
  let written = 0;
  let skipped = 0;
  for (const e of todo) {
    const now = byBooth.get(e.boothId) ?? null;
    if ((now?.updatedAt ?? null) !== (e.before?.updatedAt ?? null)) {
      console.log(`건너뜀 ${e.code ?? e.boothId} ${e.name}: 드라이런 뒤에 줄이 바뀌었어요`);
      skipped += 1;
      continue;
    }
    const audit = { source: SOURCE, actor };
    if (e.action === "write" && e.draft && e.material) {
      await repo.saveBoothShortSummary(
        e.boothId,
        {
          text: e.draft.text,
          origin: "auto",
          issues: e.draft.text ? e.draft.issues : [],
          tagLine: e.tagLine,
          inputSource: e.material.source,
          inputHash: e.material.hash,
          generatedAt: plan.createdAt,
        },
        audit,
      );
    } else if (e.action === "clear") {
      await repo.saveBoothShortSummary(e.boothId, { text: "", issues: [], inputSource: null, inputHash: null, tagLine: e.tagLine }, audit);
    } else if (e.action === "tagline") {
      await repo.saveBoothShortSummary(e.boothId, { tagLine: e.tagLine }, audit);
    } else continue;
    written += 1;
  }
  console.log(`✓ ${written}곳 썼어요${skipped ? `, ${skipped}곳 건너뜀` : ""}. --apply 없이 다시 돌려 전부 same이나 keep인지 확인해 주세요`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 드라이런
// ---------------------------------------------------------------------------
const { brandIntroForBooth } = await import("@/lib/brands/intro");
const { withBrandIds } = await import("@/lib/booth/brand-ids");
const { hasRealBlurb } = await import("@/lib/booth/blurb");
const { pickShortSummaryMaterial, planShortSummaryAction, boothTagLine } = await import("@/lib/booth/short-summary");
const { writeShortSummary, hasShortSummaryWriter } = await import("@/lib/booth/short-summary-llm");
const { effectiveTagId, tagLabel, LOW_CONFIDENCE } = await import("@/lib/tags/review");

const slug = slugArg!;
const detail = await repo.getExhibition(slug, { includeUnpublished: true });
if (!detail) {
  console.error(`✗ 행사 ${slug}가 운영에 없어요`);
  process.exit(1);
}
const exhibition = detail.exhibition;
const exhibitionId = exhibition.id;
const categories = detail.categories;
const allBooths = await repo.listBoothsFull(exhibitionId);
const categoryName = new Map(categories.map((c) => [c.id, c.name]));
let booths = allBooths.filter((b) => b.kind !== "facility");
if (codes?.length) booths = booths.filter((b) => b.code && codes.includes(b.code));
booths = booths.sort((a, b) => (a.code ?? "").localeCompare(b.code ?? "") || a.name.localeCompare(b.name)).slice(0, limit);
const withIds = await withBrandIds(repo, booths, { names: true });

let tableMissing = false;
let rows: BoothShortSummary[] = [];
try {
  rows = await repo.listBoothShortSummaries(booths.map((b) => b.id));
} catch (e) {
  if (!isMissingTableError(e)) throw e;
  tableMissing = true;
  console.log("! booth_short_summary 표(0104)가 아직 없어요. 드라이런은 줄이 하나도 없는 것으로 보고 계속해요(적용 전에 0104를 먼저)");
}
const rowByBooth = new Map(rows.map((r) => [r.boothId, r]));

// 태그 한 줄: 사람이 확인한 "무엇" 태그 먼저, 모자라면 확신 높은(LOW_CONFIDENCE 이상) 자동 태그. 없으면 null(API가 분류 이름).
const exhibitorIds = [...new Set(withIds.map((b) => b.exhibitorId).filter((x): x is string => !!x))];
const tagNamesByExhibitor = new Map<string, string[]>();
try {
  const tags = exhibitorIds.length ? await repo.listBrandTags({ exhibitorIds }) : [];
  const usable = tags
    .map((t) => ({ t, id: effectiveTagId(t) }))
    .filter((x): x is { t: (typeof tags)[number]; id: string } => !!x.id)
    .filter(({ t }) => t.verdict === "correct" || t.verdict === "replaced" || (t.confidence ?? 0) >= LOW_CONFIDENCE);
  const taxonomy = new Map((await repo.getTaxonomyTags([...new Set(usable.map((x) => x.id))])).map((t) => [t.id, t]));
  const rank = (v: string) => (v === "correct" || v === "replaced" ? 0 : 1);
  for (const { t, id } of usable.sort((a, b) => rank(a.t.verdict) - rank(b.t.verdict) || (b.t.confidence ?? 1) - (a.t.confidence ?? 1))) {
    const tag = taxonomy.get(id);
    if (!tag || tag.axis !== "what") continue;
    const list = tagNamesByExhibitor.get(t.exhibitorId) ?? [];
    list.push(tagLabel(tag));
    tagNamesByExhibitor.set(t.exhibitorId, list);
  }
} catch (e) {
  console.log(`! 취향 태그를 못 읽어 태그 한 줄은 분류 이름으로 둬요: ${e instanceof Error ? e.message : String(e)}`);
}

const fairNames = [exhibition.name];
const hash = (name: string, text: string) =>
  createHash("sha256").update(`${name}\n${text.replace(/\s+/g, " ").trim()}`).digest("hex").slice(0, 16);

const entries: Entry[] = [];
for (const b of withIds) {
  const brandIntro = await brandIntroForBooth(repo, b.id);
  const blurb = (b.longDescription || b.description || "").trim();
  const material = pickShortSummaryMaterial({
    brandIntro,
    enrichmentSummary: b.enrichment?.summary,
    blurb,
    blurbIsReal: hasRealBlurb(blurb, { name: b.name, code: b.code, company: b.company }),
  });
  const row = rowByBooth.get(b.id) ?? null;
  const tagLine = boothTagLine(b.exhibitorId ? (tagNamesByExhibitor.get(b.exhibitorId) ?? []) : []);
  const materialHash = material ? hash(b.name, material.text) : null;
  entries.push({
    boothId: b.id,
    code: b.code ?? null,
    name: b.name,
    action: planShortSummaryAction({ row, materialHash, tagLine, force }),
    before: row ? { text: row.text, origin: row.origin, hidden: row.hidden, tagLine: row.tagLine, issues: row.issues, updatedAt: row.updatedAt } : null,
    material: material && materialHash ? { source: material.source, hash: materialHash, text: material.text } : null,
    draft: null,
    tagLine,
  });
}

const toWrite = entries.filter((e) => e.action === "write");
if (toWrite.length && !hasShortSummaryWriter()) {
  console.error("✗ Gemini 키가 없어 요약을 쓸 수 없어요(워커 초안기와 같은 키를 써요)");
  process.exit(1);
}
let next = 0;
let done = 0;
await Promise.all(
  Array.from({ length: Math.min(concurrency, toWrite.length) }, async () => {
    while (next < toWrite.length) {
      const e = toWrite[next++];
      const b = withIds.find((x) => x.id === e.boothId)!;
      try {
        e.draft = await writeShortSummary({
          boothName: b.name,
          brandName: b.exhibitorName,
          categoryName: categoryName.get(b.categoryId),
          material: e.material!.text,
          protectedTerms: [b.name, b.company, b.exhibitorName ?? "", ...(b.aliases ?? [])].filter(Boolean),
          fairNames,
        });
      } catch (err) {
        e.error = err instanceof Error ? err.message : String(err);
        e.action = "same"; // 못 쓴 부스는 이번에 쓰지 않는다. 다시 돌리면 다시 시도한다
      }
      done += 1;
      if (done % 10 === 0) console.log(`  … ${done}/${toWrite.length}`);
    }
  }),
);

const plan: Plan = { version: "booth-short-summary.v1", createdAt: new Date().toISOString(), slug, exhibitionId, tableMissing, entries };
const planFile = join(outDir, `booth-short-summary-plan-${slug}-${stamp}.json`);
writeFileSync(planFile, `${JSON.stringify(plan, null, 1)}\n`);

console.log(`행사 ${exhibition.name}(${slug}), 참가 부스 ${entries.length}곳, 드라이런(쓰지 않음)`);
for (const e of entries) {
  const head = `${e.action.padEnd(7)} ${(e.code ?? "").padEnd(6)} ${show(e.name, 20)}`;
  if (e.action === "write") {
    const verdict = !e.draft?.text ? "요약 못 씀 → 태그 한 줄" : e.draft.issues.length ? "검사에 걸림 → 태그 한 줄" : "요약";
    console.log(`${head} [${e.material?.source}] ${verdict}: ${show(e.draft?.text)}`);
    for (const i of e.draft?.issues ?? []) console.log(`           - ${i}`);
  } else if (e.action === "tagline" || e.action === "clear") {
    console.log(`${head} 태그 한 줄: ${show(e.before?.tagLine)} → ${show(e.tagLine)}${e.action === "clear" ? " (소개가 없어져 요약을 비움)" : ""}`);
  } else if (e.error) {
    console.log(`${head} 오류: ${e.error}`);
  }
}
const count = (a: Action) => entries.filter((e) => e.action === a).length;
const passed = toWrite.filter((e) => e.draft?.text && e.draft.issues.length === 0).length;
console.log(
  `짧은 요약 ${entries.length}곳 → write ${count("write")}(통과 ${passed}, 태그 한 줄로 갈 것 ${count("write") - passed}), ` +
    `tagline ${count("tagline")}, clear ${count("clear")}, keep ${count("keep")}, same ${count("same")}` +
    `${entries.some((e) => e.error) ? `, 오류 ${entries.filter((e) => e.error).length}` : ""}`,
);
console.log(`✓ 계획 → ${planFile}`);
console.log("드라이런이라 운영 DB에 쓰지 않았어요. 적용은 --apply --plan <계획 파일>");
if (tableMissing) console.log("! 적용 전에 0104 마이그레이션을 먼저 적용해 주세요");
