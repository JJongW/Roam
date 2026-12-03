/**
 * 취향 태그 정답 묶음 만들기. 브랜드 파일(data/brands/<slug>.json)만 읽는다. .env와 DB를 읽지 않는다.
 *
 *   npm run tags:gold -- --from-files newyear-store-2026,sdf-2026,hometabledeco-2026 [--per-fair 20] [--out data/tag-gold/gold-v1.json]
 *
 * 박람회마다 소개 원문이 있는 브랜드 중 브랜드 key 해시 순 앞 N곳을 뽑는다(lib/tags/learning/gold.ts). 같은 파일이면 늘 같은 결과다.
 * 결과 파일은 커밋한다. 검토 화면이 이 브랜드를 먼저 보이게 하는 연결과 평가(npm run autotag -- --eval)가 읽는다.
 * 설계: docs/decisions/2026-12-03_태그-학습-고리.md
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { adapterFor } from "@/lib/tags/autotag/adapters";
import { buildGoldSet, fileBrandsWithIntro, GOLD_PER_FAIR, type BrandFileJson } from "@/lib/tags/learning/gold";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const slugs = one("--from-files")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
const perFair = one("--per-fair") ? Number(one("--per-fair")) : GOLD_PER_FAIR;
const out = resolve(one("--out") ?? "data/tag-gold/gold-v1.json");

if (slugs.length < 2) {
  console.error("✗ 박람회를 둘 이상 주세요. 한 박람회만으로 만든 정답 묶음은 그 박람회에 맞춰져요(12-03 Ted).");
  console.error("사용법: npm run tags:gold -- --from-files newyear-store-2026,sdf-2026,hometabledeco-2026 [--per-fair 20]");
  process.exit(1);
}
if (!Number.isInteger(perFair) || perFair < 1) {
  console.error("✗ --per-fair는 1 이상의 정수예요.");
  process.exit(1);
}

const fairs = slugs.map((slug) => {
  const json = JSON.parse(readFileSync(resolve(`data/brands/${slug}.json`), "utf8")) as BrandFileJson;
  const adapter = adapterFor({ slug });
  return { slug, exhibitionId: adapter.exhibitionIds[0] ?? null, brands: fileBrandsWithIntro(json) };
});
const gold = buildGoldSet(fairs, perFair);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(gold, null, 2)}\n`);
for (const f of gold.fairs) {
  console.log(`${f.slug}: 소개 있는 ${f.population}곳 중 ${f.brands.length}곳${f.exhibitionId ? ` (${f.exhibitionId})` : " (운영 박람회 id는 평가 때 slug로 찾아요)"}`);
}
console.log(`결과: ${out}`);
