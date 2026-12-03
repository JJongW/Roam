/**
 * 인스타 캐러셀 게시 CLI — `npm run ig:publish -- --dir <폴더> --caption <캡션.txt> [--publish]`.
 *
 * 게시물에 나온 브랜드는 `--brands <publish-brands.v1 파일>`로, 브랜드가 없으면 `--no-brands`로 밝힌다.
 * 허락 문(src/lib/instagram/permission-gate.ts)이 허락 기록을 읽고 걸리면 멈춘다.
 *
 * 기본은 드라이런(이미지·캡션 검사만). `--check`는 업로드와 캐러셀 준비(FINISHED)까지만
 * 실제로 하고 게시하지 않는다. `--publish`를 붙여야 Supabase Storage 공개 버킷
 * `ig-publish`에 올리고 Graph API로 게시한다. 결정 근거:
 * docs/decisions/2026-10-14_instagram-auto-publish.md
 *
 * `--episode <박람회 slug>:<번호>`를 붙이면 실제 게시가 끝난 뒤 그 카드뉴스 편(0084)을 올림으로 표시한다.
 * 드라이런과 --check에선 편이 있는지 읽기만 한다.
 *
 * 토큰은 env(IG_ACCESS_TOKEN, 없으면 META_TOKEN)에서만 읽고 출력하지 않는다.
 */
import { readdir, readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { createClient } from "@supabase/supabase-js";
import { prepareCarousel, publishCarousel, type PublishConfig } from "@/lib/instagram/publish";
import { runPublishCli } from "@/lib/instagram/publish-cli";
import { createTokenStore, loadIgToken } from "@/lib/instagram/token";
import { loadPublishGate } from "@/lib/instagram/permission-gate";

// Next 밖이라 .env를 직접 읽는다(없으면 조용히 넘어간다 — 드라이런은 env가 필요 없다).
try {
  process.loadEnvFile();
} catch {
  /* .env 없음 */
}

const BUCKET = "ig-publish";

function need(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name}가 설정되지 않았어요 (.env 또는 셸 환경변수)`);
  return value;
}

let bucketReady = false;

async function upload(key: string, bytes: Uint8Array): Promise<string> {
  const supabase = createClient(
    need("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    need("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
  );
  if (!bucketReady) {
    // Graph API가 가져가야 하므로 공개 버킷이다. 이미 있으면 그대로 쓴다.
    const { error } = await supabase.storage.createBucket(BUCKET, { public: true });
    if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`버킷 생성 실패: ${error.message}`);
    bucketReady = true;
  }
  const { error } = await supabase.storage.from(BUCKET).upload(key, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error(`업로드 실패 ${key}: ${error.message}`);
  return supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
}

// 갱신된 토큰(ig_token, 0059)이 있으면 그걸 쓴다 — env 토큰은 첫 발급본이라 60일 뒤 죽는다.
async function graphConfig(): Promise<PublishConfig> {
  const envToken = process.env.IG_ACCESS_TOKEN ?? process.env.META_TOKEN;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const store = url && key ? createTokenStore(createClient(url, key)) : null;
  return {
    token: need("IG_ACCESS_TOKEN", await loadIgToken(store, envToken)),
    igUserId: need("IG_USER_ID", process.env.IG_USER_ID),
    version: process.env.IG_GRAPH_VERSION,
    log: (l) => console.log(`  ${l}`),
  };
}

const code = await runPublishCli(process.argv.slice(2), {
  listDir: (dir) => readdir(dir),
  readFile: async (p) => new Uint8Array(await readFile(p)),
  readText: (p) => readFile(p, "utf8"),
  upload,
  publish: async (input) => publishCarousel(input, await graphConfig()),
  prepare: async (input) => prepareCarousel(input, await graphConfig()),
  confirm: async (q) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(q);
    rl.close();
    return /^y(es)?$/i.test(answer.trim());
  },
  out: (l) => console.log(l),
  today: () => new Date().toISOString().slice(0, 10),
  // 허락 문은 운영 DB를 읽기만 한다(participant_permission, brand_outreach, brand_outreach_log).
  checkPermissions: async (featured) => {
    const { getRepository } = await import("@/lib/repositories");
    return loadPublishGate(await getRepository(), featured);
  },
  // 카드뉴스 편(0084, --episode). 확인은 읽기만, 올림 표시는 실제 게시가 끝난 뒤에만 불린다.
  episode: {
    check: async (ref) => {
      const { getRepository } = await import("@/lib/repositories");
      const { findEpisode } = await import("@/lib/card-news/posted");
      const r = await findEpisode(await getRepository(), ref);
      return r.ok ? { ok: true, label: `${r.episode.no}편 ${r.episode.title}` } : r;
    },
    markPosted: async (ref, res) => {
      const { getRepository } = await import("@/lib/repositories");
      const { markEpisodePosted } = await import("@/lib/card-news/posted");
      return markEpisodePosted(await getRepository(), ref, res, new Date().toISOString());
    },
  },
}).catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  return 1;
});
process.exit(code);
