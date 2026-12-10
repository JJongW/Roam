/**
 * 브랜드에게 받은 자료(소개 글, 사진, 허락) 인입 — Ted가 손으로 돌린다. 워커와 cron에 넣지 않는다.
 * 결정 기록 docs/decisions/2026-12-04_부스-소개와-사진-받은-자료-먼저.md, 계획 규칙 src/lib/brands/received-intake.ts.
 *
 *   # 1) 디스크만 읽어 manifest 만들기(운영 안 읽음, .env 필요 없음). 외장 디스크가 꽂혀 있어야 한다
 *   npm run brand-received -- --scan --slug newyear-store-2026 \
 *     --root "/Volumes/One Touch/작업 폴더/Roam/brand/새해준비상점"
 *   #    → data/brand-received/newyear-store-2026.json(사람이 고칠 수 있음) + .review.md(사람이 볼 목록)
 *
 *   # 2) 드라이런(기본): 운영은 읽기만. 백업을 뜨고 무엇을 쓸지 낸다
 *   npm run brand-received -- --manifest data/brand-received/newyear-store-2026.json
 *
 *   # 3) 적용: 같은 계산을 다시 하고 slug를 입력해 확인한 뒤 운영에 쓴다
 *   echo newyear-store-2026 | npm run brand-received -- --manifest data/brand-received/newyear-store-2026.json --apply
 *
 * 쓰는 것(--apply만)
 *   - Storage 공개 버킷(manifest.bucket)에 고른 사진(내용 해시 열쇠, 덮지 않음, 8MB 넘으면 줄여서)
 *   - brand_profile_field photos(reviewed), intro(artist_confirmed, 브랜드가 쓴 그대로) — 조건부 쓰기라 드라이런 뒤 바뀐 칸은 건너뜀
 *   - participant_permission(granted + sent-photo)과 VOC 한 줄
 *   가져온 사진, 서비스만(manifest brands[].mode "service-only", 소개.md "## 가져온 사진" + "## 공식 페이지 원문"):
 *   - 사진은 같은 버킷에 올리고 photos 칸(reviewed, 사진마다 원본 주소 source, 출처 `roam-fetched:`)에 쓴다
 *   - 소개는 "## Roam 부스 요약"을 intro 칸 reviewed로(말투 게이트 통과만, 원문은 "## 공식 페이지 원문")
 *   - participant_permission과 VOC는 쓰지도 바꾸지도 않는다(인스타 게시 허락이 아니다)
 * 되돌리기: 적용 직전 백업(data/intake/_backup/brand-received-…-before-apply-….json)의 칸을 그대로 되쓴다(--restore).
 *
 * `.env`는 이 체크아웃, 없으면 본 체크아웃에서 읽는다. 값은 출력하지 않는다.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes("--apply");
const actor = one("--actor") ?? "ted:brand-received";

const nfc = (s: string) => s.normalize("NFC");
/** exFAT가 만드는 AppleDouble(._*)과 숨김 파일은 건너뛴다. 디스크 이름은 NFD일 수 있어 NFC로 맞춘다. */
const listDir = (dir: string) => readdirSync(dir).filter((n) => !n.startsWith("."));
const findIn = (dir: string, name: string) => listDir(dir).find((n) => nfc(n) === nfc(name));
const sha256 = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

function ask(prompt: string): Promise<string> {
  return new Promise<string>((done) => {
    if (process.stdin.isTTY) process.stdout.write(prompt);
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
}

// ── 1) scan: 디스크만 ─────────────────────────────────────────────────────────
if (argv.includes("--scan")) {
  const slug = one("--slug");
  const root = one("--root");
  if (!slug || !root) {
    console.error('사용법: npm run brand-received -- --scan --slug <slug> --root "<브랜드 폴더들이 있는 곳>" [--out <manifest.json>]');
    process.exit(1);
  }
  if (!existsSync(root)) {
    console.error(`✗ 폴더가 없어요: ${root} (외장 디스크가 꽂혀 있는지 보세요)`);
    process.exit(1);
  }
  const { scanToManifest, summarizeManifest } = await import("@/lib/brands/received-intake");
  const { isPhotoFile } = await import("@/lib/brands/photo-intake");
  const out = resolve(one("--out") ?? `data/brand-received/${slug}.json`);

  const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
  const brandsFile = readJson(resolve(`data/brands/${slug}.json`));
  const intakeFile = readJson(resolve(`data/intake/${slug}.json`));
  const local = {
    brands: (brandsFile?.brands ?? []).map((b: { key: string; name: string; instagramUrl?: string }) => ({ key: b.key, name: b.name, instagramUrl: b.instagramUrl })),
    booths: (intakeFile?.booths ?? []).map((b: { code: string; name: string; instagramUrl?: string; logoUrl?: string; images?: string[] }) => ({
      code: b.code,
      name: b.name,
      instagramUrl: b.instagramUrl,
      logoUrl: b.logoUrl,
      images: b.images,
    })),
  };
  console.log(`로컬 대조: brands.v1 ${local.brands.length}곳, intake 부스 ${local.booths.length}곳`);

  /** 사진 크기(macOS sips). 못 읽으면 비워 둔다(manifest에서 선택값). */
  const dims = (p: string): { width?: number; height?: number } => {
    try {
      const o = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", p], { encoding: "utf8" });
      const w = Number(o.match(/pixelWidth:\s*(\d+)/)?.[1]);
      const h = Number(o.match(/pixelHeight:\s*(\d+)/)?.[1]);
      return w && h ? { width: w, height: h } : {};
    } catch {
      return {};
    }
  };

  const folders = listDir(root)
    .filter((n) => statSync(join(root, n)).isDirectory())
    .sort((a, b) => nfc(a).localeCompare(nfc(b), "ko"))
    .map((n) => {
      const dir = join(root, n);
      const files = listDir(dir);
      const mdName = files.find((f) => nfc(f) === "소개.md");
      const photos = files
        .filter(isPhotoFile)
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
        .map((f) => ({ file: nfc(f), sha256: sha256(join(dir, f)), bytes: statSync(join(dir, f)).size, ...dims(join(dir, f)) }));
      const sourcesName = files.find((f) => nfc(f) === "sources.md");
      const otherFiles = files.filter((f) => !isPhotoFile(f) && nfc(f) !== "소개.md" && nfc(f) !== "sources.md").map(nfc);
      return {
        folder: nfc(n),
        md: mdName ? readFileSync(join(dir, mdName), "utf8") : null,
        sourcesMd: sourcesName ? readFileSync(join(dir, sourcesName), "utf8") : null,
        photos,
        otherFiles,
      };
    });

  const manifest = scanToManifest({ exhibitionSlug: slug, bucket: "brand-photos", root, scannedAt: new Date().toISOString().slice(0, 10), folders, local });
  // 연락처는 git에 올리지 않는다. 메일과 전화번호가 든 소개 후보는 가리고(어차피 review) 사람이 고친다.
  const redact = (s: string) => s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[메일 주소 뺌]").replace(/\d{2,4}-\d{3,4}-\d{4}/g, "[전화번호 뺌]");
  for (const b of manifest.brands) {
    if (b.intro) {
      const t = redact(b.intro.text);
      if (t !== b.intro.text) b.intro = { ...b.intro, text: t, status: "review" };
      b.intro.removed = b.intro.removed.map(redact);
    }
    if (b.permission.quote) b.permission.quote = redact(b.permission.quote);
    if (b.roamIntro) {
      const d = redact(b.roamIntro.display);
      const o = redact(b.roamIntro.original);
      b.roamIntro = { ...b.roamIntro, display: d, original: o, ...(b.roamIntro.evidence ? { evidence: redact(b.roamIntro.evidence) } : {}) };
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(manifest, null, 1)}\n`);

  const s = summarizeManifest(manifest);
  const review = [
    `# 받은 자료 확인 목록 (${slug}, ${manifest.scannedAt})`,
    "",
    "manifest에서 intro.status를 \"use\"로 바꾸면 적용 때 그 글을 브랜드가 쓴 그대로 부스 소개로 써요. 글을 고칠 때는 브랜드가 쓴 문장을 줄이거나 앞뒤 인사를 빼는 것만 해요(새 문장을 지어 넣지 않아요).",
    "사진은 photos[].use와 permission.status(\"use\")가 둘 다 서야 올라가요.",
    "",
    `폴더 ${s.folders}, 로컬 파일과 맞춤 ${s.matchedLocal}, 못 맞춤 ${s.unmatchedLocal.length}`,
    `소개 그대로 씀 ${s.introUse}, 소개 사람 확인 ${s.introReview}`,
    `사진 씀 ${s.photoBrandsUse}곳 ${s.photosUse}장, 사진 사람 확인 ${s.photoBrandsReview}곳, 사진 있는데 허락 없음 ${s.photoBrandsNone}곳`,
    `가져온 사진, 서비스만 ${s.serviceOnly}곳: 사진 고름 ${s.serviceOnlyPhotoBrands}곳 ${s.serviceOnlyPhotos}장, Roam 부스 요약 씀 ${s.serviceOnlyIntroUse}곳 (허락 기록은 쓰지 않아요)`,
    s.duplicates.length ? `같은 번호 폴더 여럿: ${s.duplicates.join(", ")}` : "",
    "",
  ];
  for (const b of manifest.brands) {
    const needs = b.intro?.status === "review" || b.roamIntro?.status === "review" || b.permission.status === "review" || !b.brandKey || b.notes.length;
    if (!needs) continue;
    review.push(`## ${b.name} (${b.folder})`, "");
    if (!b.brandKey) review.push("- 로컬 파일과 못 맞췄어요");
    for (const n of b.notes) review.push(`- ${n}`);
    if (b.permission.status === "review") review.push(`- 사진 확인: ${[...b.permission.restrictions, b.photoOrigin !== "sent" ? `출처 ${b.photoOrigin}` : ""].filter(Boolean).join(", ")}`);
    if (b.mode === "service-only") review.push("- 가져온 사진, 서비스만(사진과 Roam 부스 요약만, 허락 기록 안 씀)");
    if (b.roamIntro?.status === "review") review.push(`- Roam 부스 요약 확인: ${b.roamIntro.reasons.join(", ")}`);
    if (b.intro?.status === "review") review.push(`- 소개 확인(${b.intro.heading}): ${b.intro.reasons.join(", ")}`, "", "```", b.intro.text, "```");
    review.push("");
  }
  writeFileSync(out.replace(/\.json$/, ".review.md"), `${review.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n")}\n`);
  console.log(`✓ manifest → ${out}`);
  console.log(`✓ 확인 목록 → ${out.replace(/\.json$/, ".review.md")}`);
  console.log(JSON.stringify(s, null, 1));
  process.exit(0);
}

// ── 2) 드라이런, 3) 적용: 운영 읽기 ────────────────────────────────────────────
const manifestPath = one("--manifest");
const restorePath = one("--restore");
if (!manifestPath && !restorePath) {
  console.error("사용법: npm run brand-received -- --manifest <brand-received.v1.json> [--apply] | --restore <백업 파일>");
  process.exit(1);
}

const { config: loadEnv } = await import("dotenv");
function findEnvPath(): string {
  const localEnv = resolve(".env");
  if (existsSync(localEnv)) return localEnv;
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  const main = join(dirname(common), ".env");
  if (existsSync(main)) return main;
  throw new Error(".env를 찾지 못했어요(이 체크아웃과 본 체크아웃 모두)");
}
loadEnv({ path: findEnvPath(), quiet: true });
process.env.ROAM_WORKER = "1";

const { getRepository } = await import("@/lib/repositories");
const { hasSupabase } = await import("@/lib/env");
if (!hasSupabase) {
  console.error("✗ Supabase 자격증명이 없어 mock으로 돌게 돼요. 운영 작업이 아니라 멈춰요");
  process.exit(1);
}
const repo = await getRepository();
const outDir = resolve("data/intake/_backup");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

if (restorePath) {
  const backup = JSON.parse(readFileSync(restorePath, "utf8")) as { fields: import("@/lib/types").ProfileField[] };
  const rows = backup.fields.filter((f) => f.exhibitorId && (f.field === "intro" || f.field === "photos"));
  console.log(`되돌릴 칸 ${rows.length} (${restorePath}). 백업에 없던 칸(새로 생긴 칸)은 지우지 않아요 — 관리자 화면에서 비워 주세요`);
  if ((await ask("운영에 씁니다. 되돌리려면 restore 를 입력하세요: ")) !== "restore") {
    console.error("✗ 입력이 restore와 달라서 멈춰요");
    process.exit(1);
  }
  let n = 0;
  for (const f of rows) if (await repo.upsertProfileField({ subject: { exhibitorId: f.exhibitorId! }, field: f.field, value: f.value, sources: f.sources, status: f.status, actor })) n++;
  console.log(`되돌렸어요 ${n}/${rows.length}`);
  process.exit(0);
}

const { receivedManifestSchema, planReceivedIntake, summarizePlan, brandSentSource, roamFetchedSource, describePlanWrites } = await import(
  "@/lib/brands/received-intake"
);
const { parseFieldValue } = await import("@/lib/brands/profile");
const { RESIZE } = await import("@/lib/brands/photo-intake");
const { createClient } = await import("@supabase/supabase-js");

const manifest = receivedManifestSchema.parse(JSON.parse(readFileSync(manifestPath!, "utf8")));
if (!existsSync(manifest.root)) {
  console.error(`✗ 사진 폴더가 없어요: ${manifest.root} (외장 디스크가 꽂혀 있는지 보세요)`);
  process.exit(1);
}

// 디스크 다시 재기(고른 사진만)
const disk = new Map<string, { sha256: string; bytes: number }>();
for (const b of manifest.brands) {
  const dirName = findIn(manifest.root, b.folder);
  if (!dirName) continue;
  for (const p of b.photos.filter((x) => x.use)) {
    const name = findIn(join(manifest.root, dirName), p.file);
    if (!name) continue;
    const full = join(manifest.root, dirName, name);
    disk.set(nfc(`${b.folder}/${p.file}`), { sha256: sha256(full), bytes: statSync(full).size });
  }
}

const exhibitionId = await repo.getExhibitionIdBySlug(manifest.exhibitionSlug);
const exhibitionName = exhibitionId
  ? (await repo.getExhibition(manifest.exhibitionSlug, { includeUnpublished: true }))?.exhibition.name
  : undefined;
const [graph, outreach] = await Promise.all([repo.loadExhibitorGraph(), repo.hasParticipantOutreach()]);
if (!outreach) {
  console.error("✗ participant_permission 테이블이 운영에 없어요(0062). 허락을 쓸 자리가 없어 멈춰요");
  process.exit(1);
}
const booths = exhibitionId ? await repo.listBoothsFull(exhibitionId) : [];
const exIds = [...new Set(graph.participants.filter((p) => p.exhibitionId === exhibitionId).map((p) => p.exhibitorId))];
const fields = (await repo.listProfileFields({ exhibitorIds: exIds })).filter((f) => f.field === "intro" || f.field === "photos");
const permissionRows = exhibitionId ? await repo.listParticipantPermissions(exhibitionId) : [];
const permissions = Object.fromEntries(permissionRows.map((p) => [p.participantId, { status: p.status, allowedUse: p.allowedUse }]));
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publicUrl = (key: string) => `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${manifest.bucket}/${key}`;

// brands.v1 파일의 웹 주소로도 운영 브랜드를 맞춘다(파일 키가 운영에 안 남은 브랜드). 파일이 없으면 빈 목록.
const brandsV1Path = resolve(`data/brands/${manifest.exhibitionSlug}.json`);
const localBrandsFile: { key: string; instagramUrl?: string; websiteUrl?: string }[] = existsSync(brandsV1Path)
  ? (JSON.parse(readFileSync(brandsV1Path, "utf8")).brands ?? []).map((b: { key: string; instagramUrl?: string; websiteUrl?: string }) => ({
      key: b.key,
      instagramUrl: b.instagramUrl,
      websiteUrl: b.websiteUrl,
    }))
  : [];

const plans = planReceivedIntake({
  manifest,
  graph,
  exhibitionId,
  booths: booths.map((b) => ({ id: b.id, code: b.code ?? "", logoUrl: b.logoUrl, images: b.images })),
  fields,
  permissions,
  disk,
  publicUrl,
  evidenceBase: manifest.root,
  fairNames: exhibitionName ? [exhibitionName] : [],
  localBrands: localBrandsFile,
});

const backup = join(outDir, `brand-received-${manifest.exhibitionSlug}-${apply ? "before-apply" : "dry-run"}-${stamp}.json`);
writeFileSync(backup, `${JSON.stringify({ takenAt: new Date().toISOString(), manifest: manifestPath, exhibitionId, fields, permissionRows }, null, 1)}\n`);
const planFile = join(outDir, `brand-received-plan-${manifest.exhibitionSlug}-${stamp}.json`);
writeFileSync(planFile, `${JSON.stringify(plans, null, 1)}\n`);
console.log(`✓ 백업 → ${backup}`);
console.log(`✓ 계획 → ${planFile}`);
console.log(`행사 ${manifest.exhibitionSlug}: ${exhibitionId ?? "운영에 없음"}, ${apply ? "적용" : "드라이런(쓰지 않음)"}`);
for (const p of plans) {
  const mark = p.errors.length ? "✗" : "·";
  console.log(
    `${mark} ${p.name}${p.mode === "service-only" ? " [가져온 사진, 서비스만]" : ""}: 브랜드 ${p.exhibitorId ?? "?"}(${p.matchedBy.join("+") || "-"}), 소개 ${p.intro.action}, 사진 ${p.photos.action}${p.photos.uploads.length ? ` ${p.photos.uploads.length}장` : ""}, 허락 ${p.permission.action}`,
  );
  for (const e of p.errors) console.log(`    오류 ${e}`);
  const { writes, skips } = describePlanWrites(p);
  if (writes.length) console.log(`    쓰는 것: ${writes.join(", ")}`);
  if (skips.length) console.log(`    안 쓰는 것: ${skips.join(", ")}`);
  for (const w of p.warnings.filter((x) => x.startsWith("소개 말투 게이트") || x.startsWith("소개 확인"))) console.log(`    ${w}`);
}
console.log(JSON.stringify(summarizePlan(plans), null, 1));

if (!apply) {
  console.log("드라이런이라 운영 DB와 Storage에 쓰지 않았어요.");
  console.log(`적용: echo ${manifest.exhibitionSlug} | npm run brand-received -- --manifest ${manifestPath} --apply`);
  process.exit(0);
}

const answer = await ask(`운영에 씁니다. 계속하려면 ${manifest.exhibitionSlug} 를 그대로 입력하세요: `);
if (answer !== manifest.exhibitionSlug) {
  console.error("✗ 멈췄어요. 아무것도 쓰지 않았어요");
  process.exit(1);
}

const shrinkDir = mkdtempSync(join(tmpdir(), "brand-received-"));
function shrink(src: string): Buffer {
  const outPath = join(shrinkDir, `${createHash("sha256").update(src).digest("hex").slice(0, 12)}.jpg`);
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", String(RESIZE.quality), "-Z", String(RESIZE.maxEdge), src, "--out", outPath], { stdio: "ignore" });
  return readFileSync(outPath);
}
const storage = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!).storage;
const made = await storage.createBucket(manifest.bucket, { public: true });
if (made.error && !/already exists|duplicate/i.test(made.error.message)) throw new Error(`버킷 만들기 실패: ${made.error.message}`);

const result = { intro: 0, photos: 0, permission: 0, changed: 0 };
for (const p of plans) {
  if (p.errors.length || !p.exhibitorId) continue;
  const b = manifest.brands.find((x) => x.key === p.key && x.folder === p.folder)!;
  const source = p.mode === "service-only" ? roamFetchedSource(manifest.exhibitionSlug, b.folder) : brandSentSource(manifest.exhibitionSlug, b.folder);
  const subject = { exhibitorId: p.exhibitorId };

  // 보낸 사진은 허락을 먼저 쓰고 사진을 쓴다. 서비스만(가져온 사진)은 허락을 쓰지 않는다 — 인스타 게시 허락이 아니다.
  if (p.mode !== "service-only" && (p.permission.action === "write" || p.permission.action === "extend") && p.participantId && p.permission.patch) {
    const saved = await repo.upsertParticipantPermission(p.participantId, p.permission.patch, actor);
    if (saved) {
      result.permission++;
      await repo.addBrandOutreachLog(
        {
          exhibitorId: p.exhibitorId,
          participantId: p.participantId,
          direction: "inbound",
          kind: "permission",
          channel: "instagram",
          summary: `사진 허락(sent-photo): ${p.permission.patch.reply}. brand-received.v1에서 옮김`.slice(0, 2000),
          occurredAt: new Date().toISOString(),
        },
        actor,
      );
    }
  }

  if (p.photos.action === "fill" || p.photos.action === "replace-organizer") {
    const dirName = findIn(manifest.root, b.folder)!;
    for (const u of p.photos.uploads) {
      const full = join(manifest.root, dirName, findIn(join(manifest.root, dirName), u.file)!);
      const bytes = u.resize ? shrink(full) : readFileSync(full);
      const { error } = await storage.from(manifest.bucket).upload(u.key, bytes, { contentType: u.contentType, upsert: false });
      if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`올리기 실패 ${u.key}: ${error.message}`);
    }
    const value = parseFieldValue(subject, "photos", p.photos.value);
    if (!value.ok) throw new Error(`${p.name} 사진 칸 값이 틀려요: ${value.message}`);
    const r = await repo.upsertProfileFieldIfUnchanged({ subject, field: "photos", value: value.value, sources: [source], status: "reviewed", actor }, p.photos.expected);
    if (r.ok) result.photos++;
    else result.changed++;
  }

  if (p.intro.action === "write" && p.intro.write) {
    // 보낸 글: artist_confirmed { original=display=보낸 글 }. 서비스만: reviewed { original 공식 원문, display Roam 요약, gate }.
    const value = parseFieldValue(subject, "intro", p.intro.write.value);
    if (!value.ok) throw new Error(`${p.name} 소개 값이 틀려요: ${value.message}`);
    const r = await repo.upsertProfileFieldIfUnchanged({ subject, field: "intro", value: value.value, sources: [source], status: p.intro.write.status, actor }, p.intro.expected);
    if (r.ok) result.intro++;
    else result.changed++;
  }
}
console.log(`끝: 소개 ${result.intro}, 사진 칸 ${result.photos}, 허락 ${result.permission}, 드라이런 뒤 바뀌어 건너뜀 ${result.changed}`);
console.log(`되돌리기: echo restore | npm run brand-received -- --restore ${backup}`);
console.log("같은 명령을 --apply 없이 다시 돌려 소개 same, 사진 same, 허락 same이 나오는지 보세요");
