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
 * `--publish`가 끝나면 --episode와 상관없이 수집 표(ig_media_snapshot, 0088)에 숫자 없는 기본 줄을 남긴다. 관리자 > 콘텐츠의
 * 인스타 게시물 잇기 목록에 다음 날 수집을 기다리지 않고 바로 뜨게 하려는 것(docs/decisions/2026-12-14_인스타-게시물-잇기-수집-전에도.md).
 *
 * `--episode <박람회 slug>:<번호>`를 붙이면 실제 게시가 끝난 뒤 그 카드뉴스 편(0084)을 올림으로 표시한다.
 * 드라이런과 --check에선 편이 있는지 읽기만 한다. --check, --preview, --publish는 드라이런(--check), 허락 문, 미리보기 결과를
 * 그 편의 검사 기록(card_news_check, 0092)에 한 줄씩 남긴다. 기본 드라이런은 아무 데도 쓰지 않는다.
 *
 * `--preview --episode <slug>:<번호>`는 관리자 승인용 미리보기만 만든다(2026-12-08, 0090). 인스타 API를 부르지 않고
 * 20장까지 받는다. 장과 캡션을 **비공개** 버킷 `card-preview`에 올리고 card_news_preview에 장 지문, 허락 문 결과와 함께 남긴다.
 * `--publish`는 그 편에 미리보기가 있으면 디스크 장과 캡션이 관리자에서 승인한 것과 같을 때만 게시한다. 미리보기가 없거나
 * `--episode`가 없으면 REQUIRE_APPROVAL(publish-cli.ts, 지금 false)인 동안 경고와 approval: "none"을 남기고 예전처럼 게시한다.
 * 결정 근거: docs/decisions/2026-12-08_관리자-개편-게시-미리보기.md
 *
 * 편의 게시 방법(0110 publish_via)이 인스타 웹 예약이나 앱에서 직접이면 `--publish`는 그 편을 받지 않는다(두 번 올라가지 않게).
 * `--check`, `--preview`, 드라이런은 그 이유를 보여 주고 계속한다. `--check`, `--preview`, `--publish`는 읽은 폴더의 장 묶음 지문을
 * 편에 남겨(0110 slides_seen) 관리자가 옛 미리보기를 알아채게 한다. docs/decisions/2026-12-22_카드뉴스-어드민-지우기-게시방법-장묶음.md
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
import { PREVIEW_BUCKET, PREVIEW_SOURCE, THUMB_WIDTH } from "@/lib/card-news/approval";

// Next 밖이라 .env를 직접 읽는다(없으면 조용히 넘어간다 — 드라이런은 env가 필요 없다).
try {
  process.loadEnvFile();
} catch {
  /* .env 없음 */
}
// 요청 밖에서 돈다. 이게 없으면 --episode의 편 찾기(getExhibitionIdBySlug)가 Next cookies()를 불러
// "cookies was called outside a request scope"로 멈춘다(2026-12-13 홈테이블데코 드라이런에서 겪음). card-news.ts와 같은 자세.
process.env.ROAM_WORKER = "1";

const BUCKET = "ig-publish";
/** 미리보기 장은 경로에 만든 시각이 들어가 바뀌지 않는다. 브라우저가 오래 들고 있게 한다(Supabase egress 한도, 2026-12-13). */
const PREVIEW_CACHE_SECONDS = String(365 * 24 * 3600);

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

let previewBucketReady = false;

/**
 * 비공개 미리보기 버킷에 올리고 버킷 안 경로를 돌려준다. 버킷은 Ted가 만든다(0090 머리말). 없거나 공개면 올리지 않고 멈춘다.
 */
async function uploadPreview(path: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const supabase = createClient(
    need("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    need("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
  );
  if (!previewBucketReady) {
    const { data, error } = await supabase.storage.getBucket(PREVIEW_BUCKET);
    if (error || !data)
      throw new Error(`비공개 버킷 ${PREVIEW_BUCKET}가 없어요. Supabase Storage에서 Public을 끈 채로 만들어 주세요`);
    if (data.public) throw new Error(`${PREVIEW_BUCKET} 버킷이 공개로 되어 있어요. 미리보기는 비공개 버킷에만 올려요`);
    previewBucketReady = true;
  }
  // 경로에 만든 시각이 들어가 겹치지 않는다. 겹치면(같은 초에 두 번) 덮어쓰지 않고 멈춘다.
  const { error } = await supabase.storage
    .from(PREVIEW_BUCKET)
    .upload(path, bytes, { contentType, upsert: false, cacheControl: PREVIEW_CACHE_SECONDS });
  if (error) throw new Error(`미리보기 업로드 실패 ${path}: ${error.message}`);
  return path;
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
      return r.ok ? { ok: true, label: `${r.episode.no}편 ${r.episode.title}`, publishVia: r.episode.publishVia ?? null } : r;
    },
    // 이번에 읽은 폴더의 장(0110). 0110 적용 전이면 칸이 없어 이유를 돌려주고 CLI는 경고만 찍는다.
    noteSlides: async (ref, seen) => {
      const { getRepository } = await import("@/lib/repositories");
      const { findEpisode } = await import("@/lib/card-news/posted");
      const repo = await getRepository();
      const found = await findEpisode(repo, ref);
      if (!found.ok) return found;
      try {
        await repo.updateCardNewsEpisode(found.episode.id, { slidesSeen: { ...seen, at: new Date().toISOString() } });
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
    markPosted: async (ref, res) => {
      const { getRepository } = await import("@/lib/repositories");
      const { markEpisodePosted } = await import("@/lib/card-news/posted");
      return markEpisodePosted(await getRepository(), ref, res, new Date().toISOString());
    },
    // 실제 게시 전 승인 확인(읽기만). 승인 표(0086)나 지문 칸(0090)이 없으면 이유로 멈춘다.
    approved: async (ref) => {
      const { getRepository } = await import("@/lib/repositories");
      const { findEpisode } = await import("@/lib/card-news/posted");
      const { approvedForPublish } = await import("@/lib/card-news/approval");
      const { getCardNewsApprovalStore } = await import("@/lib/card-news/approval-store");
      const found = await findEpisode(await getRepository(), ref);
      if (!found.ok) return found;
      const store = getCardNewsApprovalStore();
      let preview;
      try {
        [preview] = await store.listPreviews([found.episode.id]);
      } catch {
        // 0086 표가 없으면 미리보기를 만들 수 없었던 편이다. 미리보기 없음으로 본다(REQUIRE_APPROVAL이 판단).
        return { ok: "none" as const };
      }
      if (!preview) return { ok: "none" as const };
      try {
        const [approval] = await store.latestApprovals([found.episode.id]);
        return approvedForPublish(found.episode, preview, approval);
      } catch (e) {
        // 미리보기가 있는데 승인을 못 읽으면 올리지 않는다.
        return { ok: false as const, reason: `승인 기록을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  },
  // 검사 기록(0092). --check, --preview, --publish에서 드라이런, 허락 문, 미리보기 결과를 편에 한 줄씩 덧붙인다.
  // 0092 적용 전이면 이유를 돌려주고 CLI는 경고만 찍는다.
  checkLog: {
    record: async (ref, entry) => {
      const { getRepository } = await import("@/lib/repositories");
      const { findEpisode } = await import("@/lib/card-news/posted");
      const { getCardNewsCheckStore } = await import("@/lib/card-news/check-log-store");
      const { CHECK_SOURCE_PUBLISH } = await import("@/lib/card-news/check-log");
      const found = await findEpisode(await getRepository(), ref);
      if (!found.ok) return found;
      try {
        await getCardNewsCheckStore().add({ episodeId: found.episode.id, ...entry, source: CHECK_SOURCE_PUBLISH });
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
  },
  // 게시 직후 수집 표(0088)에 숫자 없는 기본 줄. 관리자 잇기 목록에 바로 뜨게 한다. cron이 다른 fetched_at으로 숫자 줄을 쌓는다.
  recordPost: async (post) => {
    const { createSupabaseInsightsStore } = await import("@/lib/instagram/insights-store");
    const { stubSnapshot } = await import("@/lib/instagram/insights");
    const db = createClient(
      need("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
      need("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
    );
    const now = Date.now();
    const row = stubSnapshot(
      { id: post.mediaId, timestamp: post.timestamp ?? new Date(now).toISOString(), media_type: "CAROUSEL_ALBUM", permalink: post.permalink, caption: post.caption },
      now,
    );
    await createSupabaseInsightsStore(db).addMediaSnapshots([row]);
    return { ok: true };
  },
  // --preview. 인스타 API는 부르지 않는다. 비공개 버킷에 올리고 편의 미리보기 한 줄을 덮어쓴다.
  preview: {
    now: () => new Date().toISOString(),
    upload: uploadPreview,
    // 관리자 썸네일. sharp는 next가 이미 깔아 두는 것을 devDependency로 밝혀 쓴다(Ted 맥에서만 도는 CLI).
    thumbnail: async (bytes) => {
      const { default: sharp } = await import("sharp");
      return new Uint8Array(await sharp(bytes).resize({ width: THUMB_WIDTH, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer());
    },
    save: async (ref, row) => {
      const { getRepository } = await import("@/lib/repositories");
      const { findEpisode } = await import("@/lib/card-news/posted");
      const { getCardNewsApprovalStore } = await import("@/lib/card-news/approval-store");
      const found = await findEpisode(await getRepository(), ref);
      if (!found.ok) return found;
      try {
        await getCardNewsApprovalStore().savePreview({
          episodeId: found.episode.id,
          slideUrls: row.slidePaths,
          caption: row.caption,
          preparedBy: null,
          preparedAt: row.preparedAt,
          slideSha256: row.slideSha256,
          source: PREVIEW_SOURCE,
          gateResult: row.gateResult,
        });
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
      return { ok: true, line: `${found.episode.no}편 ${found.episode.title} 미리보기를 남겼어요(${row.slidePaths.length}장, 만든 시각 ${row.preparedAt})` };
    },
  },
}).catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  return 1;
});
process.exit(code);
