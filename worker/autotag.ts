/**
 * 취향 태그 자동 태깅 — Ted 맥의 claude -p(구독, 도구 끔)로 브랜드 한 곳씩 태그 데이터베이스 안에서 태그를 고른다.
 * 기획: Roam-design docs/product/2026-12-02_취향-태그-시스템-PRD.md 4절 2. 설계: docs/decisions/2026-12-03_취향-태그-자동-태깅.md
 *
 *   npm run autotag -- [--slug newyear-store-2026] [--keys ny-303,ny-299] [--limit 5]       드라이런(기본). 브랜드 파일(data/brands/<slug>.json)만 읽는다. .env, DB 없음
 *   npm run autotag -- --source db [--exhibition exh_newyear_store_2026] [--limit 5]        드라이런. 운영 DB를 읽기만 한다(허락받은 사진 포함). 쓰지 않는다
 *   npm run autotag -- --enqueue [--exhibition ...] --apply                                  브랜드마다 잡(taste_autotag)을 넣는다(Ted만)
 *   npm run autotag -- --enqueue --retag [--exhibition ...] --apply                          이미 태깅한 브랜드도 다시 넣는다. 사람이 본 태그는 남기고 안 본 자동 태그와 후보만 바꾼다
 *   npm run autotag -- --worker --apply [--once]                                             잡을 집어 태깅하고 저장한다(launchd kr.roam.autotag, 0083 적용 뒤)
 *
 * 공통: [--taxonomy ../Roam-design/taxonomy] [--out data/autotag-runs] [--no-refine]
 * 드라이런 결과는 --out 폴더(gitignore)에 JSON 하나로 남고 요약을 찍는다.
 *
 * 재료 규칙(PRD 4절 1, 11절 6): 브랜드나 주최 측이 쓴 소개 원문과 브랜드가 허락한 사진만. Roam이 쓴 글은 넣지 않는다.
 * 브랜드 파일에는 허락 기록이 없어서 파일 드라이런은 사진을 보내지 않는다(글만).
 */
import os from "node:os";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readTaxonomyDir } from "@/lib/tags/taxonomy-dir";

const argv = process.argv.slice(2).filter((a) => a !== "--");
const one = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const has = (name: string) => argv.includes(name);

const APPLY = has("--apply");
const MODE: "dry-run" | "enqueue" | "worker" = has("--worker") ? "worker" : has("--enqueue") ? "enqueue" : "dry-run";
const SOURCE = MODE === "dry-run" ? (one("--source") ?? "file") : "db";
const SLUG = one("--slug") ?? "newyear-store-2026";
const EXHIBITION = one("--exhibition") ?? "exh_newyear_store_2026";
const LIMIT = one("--limit") ? Number(one("--limit")) : undefined;
const KEYS = one("--keys")?.split(",").map((s) => s.trim()).filter(Boolean);
const TAXONOMY_DIR = resolve(one("--taxonomy") ?? "../Roam-design/taxonomy");
const OUT_DIR = resolve(one("--out") ?? "data/autotag-runs");
const REFINE = !has("--no-refine");
const ONCE = has("--once");
const RETAG = has("--retag");
const POLL_MS = Number(process.env.AUTOTAG_POLL_MS ?? 60_000);
const STALE_MS = 15 * 60_000;
const WORKER = `${os.hostname()}:${process.pid}:autotag`;

if ((MODE === "enqueue" || MODE === "worker") && !APPLY) {
  console.error(`✗ --${MODE}은 운영 DB에 써요. --apply를 같이 줘야 해요.`);
  process.exit(1);
}
if (RETAG && MODE !== "enqueue") {
  console.error("✗ --retag은 --enqueue와 같이 써요. 워커는 잡에 적힌 대로 다시 태깅해요.");
  process.exit(1);
}
if (MODE === "dry-run" && APPLY) {
  console.error("✗ 드라이런엔 --apply가 없어요. 저장은 --enqueue로 잡을 넣고 --worker가 해요.");
  process.exit(1);
}
if (SOURCE !== "file" && SOURCE !== "db") {
  console.error("✗ --source는 file이나 db예요.");
  process.exit(1);
}

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), worker: WORKER, msg, ...extra }));
}

/** taxonomy 폴더의 생성 파일(what.json, form/*.json)만. 불러오기와 같은 규칙(lib/tags/taxonomy-dir.ts). */
function readTaxonomy(dir: string) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`✗ taxonomy 폴더가 없어요: ${dir} (Roam-design taxonomy/, --taxonomy로 줄 수 있어요)`);
    process.exit(1);
  }
  const r = readTaxonomyDir(dir);
  if (r.errors.length) log("태그 데이터베이스 파일 경고", { errors: r.errors.slice(0, 5) });
  return r.files;
}

async function main() {
  // .env는 DB를 쓰는 모드에서만 읽는다(값은 찍지 않는다). 저장소를 부르기 전이어야 한다.
  if (SOURCE === "db") {
    const { config } = await import("dotenv");
    config({ quiet: true });
    process.env.ROAM_WORKER = "1";
  }
  const { buildTaxonomyIndex } = await import("@/lib/tags/autotag/taxonomy-index");
  const { prepare, tagBrand } = await import("@/lib/tags/autotag/run");
  const { createClaudeTagger, autotagModel } = await import("@/lib/tags/autotag/claude");
  const { readLocalPhoto, MAX_PHOTOS } = await import("@/lib/tags/autotag/photos");

  const started = Date.now();
  const { index, errors } = buildTaxonomyIndex(readTaxonomy(TAXONOMY_DIR));
  if (errors.length) log("태그 데이터베이스 경고", { count: errors.length, first: errors.slice(0, 5) });
  if (!index.byId.size) {
    console.error("✗ 태그를 하나도 못 읽었어요");
    process.exit(1);
  }
  const prepared = prepare(index);
  const tagger = createClaudeTagger();
  const publicDir = resolve("public");
  log("자동 태깅 시작", { mode: MODE, source: SOURCE, taxonomy: TAXONOMY_DIR, version: index.version, tags: index.byId.size, terms: prepared.terms.length, model: autotagModel() ?? "claude 기본값", prepMs: Date.now() - started });

  if (MODE === "dry-run") return dryRun();
  const { getRepository } = await import("@/lib/repositories");
  const repo = await getRepository();
  if (repo.mode !== "supabase") {
    console.error("✗ 운영 DB 자격증명이 없어요(.env). 잡 넣기와 워커는 Supabase에서만 돌아요.");
    process.exit(1);
  }
  const job = await import("@/lib/tags/autotag/job");
  if (MODE === "enqueue") {
    const targets = await job.listAutotagTargets(repo, EXHIBITION);
    const r = await job.enqueueAutotag(repo, LIMIT ? targets.slice(0, LIMIT) : targets, { retag: RETAG });
    log("잡을 넣었어요", { exhibitionId: EXHIBITION, brands: targets.length, retag: RETAG, ...r });
    return;
  }
  return workerLoop();

  async function dryRun() {
    type Target = { key: string; exhibitorId: string; name: string; categories: string[]; intro: string | null; photos: string[] };
    let targets: Target[] = [];
    let photosAllowed = false;
    if (SOURCE === "file") {
      const file = resolve(`data/brands/${SLUG}.json`);
      const json = JSON.parse(readFileSync(file, "utf8")) as {
        brands: { key: string; name: string; exhibitorId?: string; category?: string; intro?: { text?: string; status?: string; source?: string } }[];
      };
      targets = json.brands
        // 브랜드 파일의 소개는 주최 측 사이트에서 모은 원문(status collected)이다. 그 밖의 상태는 쓰지 않는다.
        .filter((b) => b.intro?.status === "collected" && (b.intro.text?.trim().length ?? 0) > 0)
        .map((b) => ({
          key: b.key,
          exhibitorId: b.exhibitorId ?? `dry-run:${b.key}`,
          name: b.name,
          categories: b.category ? [b.category] : [],
          intro: b.intro?.text?.trim() ?? null,
          photos: [],
        }));
    } else {
      const { getRepository } = await import("@/lib/repositories");
      const { listAutotagTargets } = await import("@/lib/tags/autotag/job");
      const { loadBrandMaterial } = await import("@/lib/tags/brand-context");
      const repo = await getRepository();
      if (repo.mode !== "supabase") {
        console.error("✗ 운영 DB 자격증명이 없어요(.env).");
        process.exit(1);
      }
      photosAllowed = true;
      let list = await listAutotagTargets(repo, EXHIBITION);
      if (KEYS) list = list.filter((t) => KEYS.includes(t.exhibitorId) || KEYS.includes(t.participantId));
      if (LIMIT) list = list.slice(0, LIMIT * 3);
      for (const t of list) {
        const m = await loadBrandMaterial(repo, t.exhibitorId, { participantId: t.participantId, exhibitionId: t.exhibitionId });
        if (!m.intro && !m.photos.length) continue;
        targets.push({ key: t.participantId, exhibitorId: t.exhibitorId, name: t.name, categories: t.categories, intro: m.intro, photos: m.photos });
      }
    }
    if (KEYS && SOURCE === "file") targets = targets.filter((t) => KEYS.includes(t.key));
    if (LIMIT) targets = targets.slice(0, LIMIT);
    if (!targets.length) {
      console.error("✗ 태깅할 브랜드가 없어요(소개 글이나 허락받은 사진이 있는 곳).");
      process.exit(1);
    }

    const results: unknown[] = [];
    let ms = 0;
    let cost = 0;
    for (const t of targets) {
      const photos: { assetId: string; image: import("@/lib/tags/autotag/claude").TaggerImage }[] = [];
      if (photosAllowed)
        for (const p of t.photos.slice(0, MAX_PHOTOS)) {
          const r = readLocalPhoto(publicDir, p);
          if ("image" in r) photos.push({ assetId: p, image: r.image });
        }
      const t0 = Date.now();
      try {
        const r = await tagBrand(prepared, { exhibitorId: t.exhibitorId, name: t.name, categories: t.categories, intro: t.intro, photos }, tagger, { refine: REFINE });
        const wall = Date.now() - t0;
        ms += wall;
        if (r.status === "skipped") {
          results.push({ key: t.key, name: t.name, status: r.status, reason: r.reason });
          continue;
        }
        const c = r.calls.reduce((n, x) => n + (x.costUsd ?? 0), 0);
        cost += c;
        results.push({
          key: t.key,
          name: t.name,
          categories: t.categories,
          intro: t.intro,
          photosSent: photos.map((p) => p.assetId),
          wallMs: wall,
          calls: r.calls,
          menuSize: r.menuSize,
          refineMenuSize: r.refineMenuSize,
          lexicalHits: r.hits,
          unknownCategories: r.unknownCategories,
          organizerFallback: r.organizerFallback,
          tags: r.tags.map((x) => ({ id: x.id, path: x.path.join(" > "), axis: x.axis, facet: x.facet, confidence: x.confidence, evidence: x.evidence, ...(x.from ? { from: x.from } : {}) })),
          candidates: r.candidates,
          dropped: r.dropped,
          batch: r.batch,
        });
        console.log(`\n■ ${t.name} (${t.key}) ${t.categories.join(", ")}  메뉴 ${r.menuSize}${r.refineMenuSize ? ` + 세부 ${r.refineMenuSize}` : ""}, ${(wall / 1000).toFixed(1)}초, 정가 환산 $${c.toFixed(3)}`);
        for (const x of r.tags) {
          const ev = x.evidence
            .map((e) =>
              e.kind === "quote" ? `"${e.text}"` : e.kind === "photo" ? `사진 ${photos.findIndex((p) => p.assetId === e.assetId) + 1}` : `주최 측 분류: ${e.value}`,
            )
            .join(" / ");
          console.log(`  ${x.confidence.toFixed(2)}  ${x.id}  ${x.path.slice(-3).join(" > ")}  ← ${ev}`);
        }
        for (const c2 of r.candidates) console.log(`  후보  ${c2.label} (${c2.axis ?? "?"}${c2.facet ? `/${c2.facet}` : ""})  ← ${c2.evidence.map((e) => (e.kind === "quote" ? `"${e.text}"` : "사진")).join(" / ")}`);
        for (const d of r.dropped) console.log(`  뺌    ${d.what}: ${d.why}`);
      } catch (e) {
        ms += Date.now() - t0;
        results.push({ key: t.key, name: t.name, status: "error", error: e instanceof Error ? e.message : String(e) });
        console.log(`\n■ ${t.name} (${t.key}) 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    mkdirSync(OUT_DIR, { recursive: true });
    const out = join(OUT_DIR, `${SOURCE === "file" ? SLUG : EXHIBITION}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(
      out,
      JSON.stringify({ mode: "dry-run", source: SOURCE, taxonomyDir: TAXONOMY_DIR, taxonomyVersion: index.version, model: autotagModel(), refine: REFINE, brands: results.length, totalMs: ms, totalCostUsd: cost, results }, null, 2),
    );
    console.log(`\n브랜드 ${results.length}곳, ${(ms / 1000).toFixed(1)}초(한 곳 평균 ${(ms / results.length / 1000).toFixed(1)}초), 정가 환산 $${cost.toFixed(3)}(구독이라 청구 없음)`);
    console.log(`결과: ${out}`);
  }

  async function workerLoop() {
    const { getRepository } = await import("@/lib/repositories");
    const { createServiceClient } = await import("@/lib/supabase/server");
    const repo = await getRepository();
    const deps = { repo, prepared, tagger, readPhoto: (p: string) => readLocalPhoto(publicDir, p), log };
    let stopping = false;
    let wake: (() => void) | null = null;
    for (const sig of ["SIGINT", "SIGTERM"] as const)
      process.on(sig, () => {
        log("종료 신호 — 지금 잡을 마치고 멈춥니다");
        stopping = true;
        wake?.();
      });
    // 이 워커가 죽으며 남긴 자동 태깅 잡만 큐로 되돌린다(다른 종류는 건드리지 않는다, 펭귄과 같은 이유).
    try {
      const { data, error } = await createServiceClient()
        .from("job")
        .update({ status: "queued", claimed_by: null, last_error: "자동 태깅 워커가 응답 없이 사라짐(회수됨)" })
        .eq("type", job.AUTOTAG_JOB)
        .eq("status", "running")
        .lt("claimed_at", new Date(Date.now() - STALE_MS).toISOString())
        .select("id");
      if (error) throw new Error(error.message);
      if (data?.length) log("유령 잡 회수", { count: data.length });
    } catch (e) {
      log("회수 실패(계속 진행)", { error: e instanceof Error ? e.message : String(e) });
    }
    while (!stopping) {
      let worked = false;
      try {
        const j = await repo.claimJob(WORKER, [job.AUTOTAG_JOB]);
        if (j) {
          worked = true;
          const t0 = Date.now();
          log("잡 시작", { jobId: j.id, attempt: j.attempts });
          const outcome = await job.runAutotagJob(j, deps);
          log("잡 끝", { jobId: j.id, outcome, ms: Date.now() - t0 });
        }
      } catch (e) {
        log("루프 오류", { error: e instanceof Error ? e.message : String(e) });
      }
      if (ONCE) break;
      if (!worked)
        await new Promise<void>((r) => {
          const timer = setTimeout(r, POLL_MS);
          wake = () => {
            clearTimeout(timer);
            r();
          };
        });
    }
    log("자동 태깅 워커 종료");
  }
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
