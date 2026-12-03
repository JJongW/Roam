/**
 * 취향 태그 자동 태깅 품질 재기. 운영 DB를 읽기만 한다(쓰기 없음).
 *
 *   npm run tags:quality -- [--exhibition exh_newyear_store_2026[,exh_...]] [--out data/tag-quality] [--min-reviews 3]
 *   npm run tags:quality -- --mock        mock 저장소로 모양만 본다(.env를 읽지 않는다)
 *
 * 사람이 본 자동 태그(맞음, 아님, 바꾸기)로 정밀도를 박람회별, 갈래별, 근거별, 확신 구간별, 태그별로 세고(lib/tags/learning/quality.ts),
 * 사람이 붙인 태그와 바꾸기로 고른 태그를 놓친 태그 대리값으로 센다. 요약은 표준 출력, 전체는 --out 폴더(gitignore)에 JSON.
 * .env는 이 체크아웃, 없으면 본 체크아웃에서 읽고 값은 찍지 않는다.
 * 설계: docs/decisions/2026-12-03_태그-학습-고리.md
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const MOCK = argv.includes("--mock");
const EXHIBITIONS = one("--exhibition")?.split(",").map((s) => s.trim()).filter(Boolean);
const OUT_DIR = resolve(one("--out") ?? "data/tag-quality");
const MIN_REVIEWS = one("--min-reviews") ? Number(one("--min-reviews")) : 3;

function findEnvPath(): string {
  const local = resolve(".env");
  if (existsSync(local)) return local;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}

async function main() {
  if (!MOCK) {
    const { config } = await import("dotenv");
    config({ path: findEnvPath(), quiet: true });
  }
  process.env.ROAM_WORKER = "1";
  const { getRepository } = await import("@/lib/repositories");
  const { measureTagQuality, formatQualityReport } = await import("@/lib/tags/learning/quality");
  const repo = await getRepository();
  if (!MOCK && repo.mode !== "supabase") {
    console.error("✗ 운영 DB 자격증명이 없어요(.env). 모양만 보려면 --mock.");
    process.exit(1);
  }

  const graph = await repo.loadExhibitorGraph();
  const participations = graph.participants.map((p) => ({ exhibitorId: p.exhibitorId, exhibitionId: p.exhibitionId }));
  const exhibitorIds = EXHIBITIONS ? [...new Set(participations.filter((p) => EXHIBITIONS.includes(p.exhibitionId)).map((p) => p.exhibitorId))] : undefined;
  const brandTags = await repo.listBrandTags(exhibitorIds ? { exhibitorIds } : undefined);
  const tagIds = [...new Set(brandTags.flatMap((t) => (t.replacementTagId ? [t.tagId, t.replacementTagId] : [t.tagId])))];
  const tags = tagIds.length ? await repo.getTaxonomyTags(tagIds) : [];
  const report = measureTagQuality({ brandTags, tags, participations, exhibitionIds: EXHIBITIONS, minTagReviews: MIN_REVIEWS });

  console.log(formatQualityReport(report));
  mkdirSync(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, `quality-${MOCK ? "mock-" : ""}${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(out, JSON.stringify({ mode: MOCK ? "mock" : "supabase", exhibitions: EXHIBITIONS ?? null, brandTags: brandTags.length, ...report }, null, 2));
  console.log(`\n결과: ${out}`);
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
