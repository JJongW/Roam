/**
 * 주최 측 공개 사진을 부스 사진(booth.images)에 넣는다. 사람이 손으로 돌린다(워커, cron에 넣지 않는다).
 *
 *   npm run organizer-photos -- --manifest <organizer-photos.v1.json>            # 드라이런(기본, 운영 읽기만)
 *   npm run organizer-photos -- --manifest <organizer-photos.v1.json> --apply    # 운영에 씀(slug를 입력해 확인)
 *
 * 순서
 *   0. manifest 사진 파일을 다시 재서 해시를 맞춘다(다르면 그 부스는 건너뜀)
 *      대표 브랜드에 브랜드가 보내 준 사진(사람이 확인한 사진 칸)이 있는 부스는 건너뛴다(브랜드 사진 먼저, 2026-12-04 Ted)
 *   1. 운영 백업: 대상 부스의 지금 images를 data/intake/_backup/에 뜬다(드라이런도 뜬다)
 *   2. --apply일 때만: 이미 있는 공개 버킷(manifest.bucket)에 올린다(내용 해시 열쇠, 덮지 않음). 버킷이 없으면 멈춘다(만들지 않음)
 *   3. --apply일 때만: 쓰기 직전에 부스를 다시 읽어 아직 비어 있을 때만 booth.images를 쓴다(change_log에 남음)
 *
 * 브랜드 사진 칸과 허락(participant_permission), VOC는 쓰지 않는다. 계획 규칙은 lib/booth/organizer-photos.ts.
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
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
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const manifestPath = one("--manifest");
const apply = argv.includes("--apply");
const actor = one("--actor") ?? "ted:organizer-photos";
if (!manifestPath) {
  console.error("사용법: npm run organizer-photos -- --manifest <organizer-photos.v1.json> [--apply] [--actor <이름>]");
  process.exit(1);
}

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const { organizerPhotosManifestSchema, planOrganizerPhotos } = await import("@/lib/booth/organizer-photos");
const { brandPhotoPaths } = await import("@/lib/brands/booth-photos");
const { createClient } = await import("@supabase/supabase-js");

const manifest = organizerPhotosManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));

// 0. 디스크 재기 — 해시가 다르거나 파일이 없는 사진이 하나라도 있으면 그 부스는 빼고 계획한다.
const badDisk = new Map<string, string>();
for (const b of manifest.booths) {
  for (const p of b.photos) {
    if (!existsSync(p.file)) { badDisk.set(b.code, `파일 없음 ${p.file}`); break; }
    const got = createHash("sha256").update(readFileSync(p.file)).digest("hex");
    if (got !== p.sha256) { badDisk.set(b.code, `해시 다름 ${p.file}`); break; }
  }
}
const checked = { ...manifest, booths: manifest.booths.filter((b) => !badDisk.has(b.code)) };

const repo = await getRepository();
const exhibitionId = await repo.getExhibitionIdBySlug(manifest.exhibitionSlug);
if (!exhibitionId) {
  console.error(`✗ 행사 ${manifest.exhibitionSlug}가 운영에 없어요`);
  process.exit(1);
}
const booths = await repo.listBoothsFull(exhibitionId);
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publicUrl = (key: string) => `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${manifest.bucket}/${key}`;
// 브랜드가 보내 준 사진이 있는 부스(부스 화면이 앞에 붙이는 사진과 같은 기준, lib/brands/booth-photos.ts). 못 읽으면 멈춘다.
const links = await repo.listPrimaryBrandLinks(booths.filter((b) => b.kind !== "facility").map((b) => b.id));
const { photos: brandPhotoFields } = await repo.listBrandPhotoSources(Object.values(links));
const brandPhotoBoothIds = new Set(
  Object.entries(links).filter(([, l]) => brandPhotoPaths(brandPhotoFields[l.exhibitorId]).length > 0).map(([boothId]) => boothId),
);
const plans = planOrganizerPhotos({ manifest: checked, booths, publicUrl, brandPhotoBoothIds });

// 1. 백업(읽기만, gitignore 폴더)
const at = new Date().toISOString().replace(/[:.]/g, "-");
const backup = resolve(`data/intake/_backup/organizer-photos-${manifest.exhibitionSlug}-${apply ? "before-apply" : "dry-run"}-${at}.json`);
mkdirSync(dirname(backup), { recursive: true });
const touched = new Set(plans.flatMap((p) => (p.boothId ? [p.boothId] : [])));
writeFileSync(
  backup,
  `${JSON.stringify({ takenAt: new Date().toISOString(), manifest: manifestPath, exhibitionId, booths: booths.filter((b) => touched.has(b.id)).map((b) => ({ id: b.id, code: b.code, images: b.images })) }, null, 1)}\n`,
);
console.log(`✓ 백업 → ${backup}`);

const count = (a: string) => plans.filter((p) => p.action === a).length;
const exhibitorBooths = booths.filter((b) => b.kind !== "facility");
const listed = new Set(manifest.booths.map((b) => b.code));
console.log(`행사 ${manifest.exhibitionSlug}(${exhibitionId}), 버킷 ${manifest.bucket}/${manifest.prefix}, ${apply ? "적용" : "드라이런(쓰지 않음)"}`);
console.log(`운영 참가 부스 ${exhibitorBooths.length}곳, manifest ${manifest.booths.length}곳`);
console.log(
  `채움 ${count("fill")}곳(사진 ${plans.reduce((a, p) => a + p.uploads.length, 0)}장), 이미 사진 있음 ${count("has-images")}, 브랜드 사진 있음 ${count("brand-photos")}, 사진 없음 ${count("no-photos")}, ` +
    `운영에 없는 번호 ${count("no-booth")}, 시설 ${count("facility")}, 디스크 오류 ${badDisk.size}`,
);
for (const p of plans.filter((x) => x.action === "has-images")) console.log(`  · 건너뜀 ${p.code} ${p.name}: 이미 사진 ${p.existing}장`);
for (const p of plans.filter((x) => x.action === "brand-photos")) console.log(`  · 건너뜀 ${p.code} ${p.name}: 브랜드가 보내 준 사진 있음`);
for (const p of plans.filter((x) => x.action === "no-booth" || x.action === "no-photos")) console.log(`  · 건너뜀 ${p.code}: ${p.action}`);
// 맞추기는 번호로만 한다. manifest에 주최 측 이름이 있으면 운영 이름과 달라 보이는 채움을 사람이 보도록 낸다.
const squash = (s: string | null | undefined) => (s ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const nameOf = new Map(checked.booths.map((b) => [b.code, b.name]));
const odd = plans.filter((p) => {
  const theirs = squash(nameOf.get(p.code));
  const ours = squash(p.name);
  return p.action === "fill" && theirs !== "" && !(ours.includes(theirs) || theirs.includes(ours));
});
if (odd.length) {
  console.log(`  이름이 달라 보이는 채움 ${odd.length}곳(번호로 맞춤, 눈으로 확인):`);
  for (const p of odd) console.log(`    ${p.code} 운영 "${p.name}" / 주최 측 "${nameOf.get(p.code)}"`);
}
for (const [code, why] of badDisk) console.log(`  ✗ ${code}: ${why}`);
const notListed = exhibitorBooths.filter((b) => !listed.has(b.code ?? ""));
if (notListed.length) console.log(`  manifest에 없는 운영 부스 ${notListed.length}곳: ${notListed.map((b) => b.code).join(", ")}`);

if (!apply) {
  console.log("드라이런이라 운영 DB와 Storage에 쓰지 않았어요. 적용은 --apply");
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`운영에 씁니다. 계속하려면 ${manifest.exhibitionSlug} 를 그대로 입력하세요: `)).trim();
rl.close();
if (answer !== manifest.exhibitionSlug) {
  console.log("멈췄어요. 아무것도 쓰지 않았어요");
  process.exit(1);
}

const storage = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!).storage;
const bucket = await storage.getBucket(manifest.bucket);
if (bucket.error || !bucket.data) {
  console.error(`✗ 버킷 ${manifest.bucket}을 찾지 못했어요. 만들지 않고 멈춰요`);
  process.exit(1);
}
if (!bucket.data.public) {
  console.error(`✗ 버킷 ${manifest.bucket}이 공개가 아니에요. 앱이 주소로 열 수 없어 멈춰요`);
  process.exit(1);
}

let filled = 0;
let photos = 0;
let raced = 0;
for (const p of plans) {
  if (p.action !== "fill" || !p.boothId) continue;
  for (const u of p.uploads) {
    const { error } = await storage.from(manifest.bucket).upload(u.key, readFileSync(u.file), { contentType: "image/webp", upsert: false });
    if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`올리기 실패 ${u.key}: ${error.message}`);
  }
  // 쓰기 직전에 다시 읽는다 — 계획 뒤에 관리자나 인입이 사진을 넣었으면 덮지 않는다.
  const now = await repo.getBoothDetail(p.boothId);
  if (!now || now.booth.images.some((s) => s.trim() !== "")) {
    raced++;
    console.log(`  · ${p.code}: 그사이 사진이 생겨 건너뜀`);
    continue;
  }
  const wrote = await repo.updateBooth(p.boothId, { images: p.images }, { source: "organizer-photos", actor, reason: `${manifest.source} ${checked.booths.find((b) => b.code === p.code)?.sourceUrl ?? ""}`.trim() });
  if (!wrote) throw new Error(`${p.code} 부스를 쓰지 못했어요(부스 없음)`);
  filled++;
  photos += p.images.length;
}
console.log(`끝났어요. ${filled}곳에 사진 ${photos}장, 그사이 생겨 건너뜀 ${raced}곳. 같은 명령을 --apply 없이 다시 돌려 채움 0이 나오는지 보세요`);
