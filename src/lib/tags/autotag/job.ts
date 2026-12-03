import "server-only";
// 자동 태깅 잡. job 표(0052)의 type "taste_autotag" 하나가 브랜드 한 곳이다(펭귄과 같은 대기열, 마이그레이션 없음).
// 넣기: npm run autotag -- --enqueue --exhibition <id> --apply. 집기와 저장: 맥 워커(worker/autotag.ts --worker).
// 상시 워커(kr.roam.worker)는 WORKER_TYPES로 자기 종류만 집어 이 잡을 건드리지 않는다.
// 저장(saveAutoTags)은 0083 적용 뒤에만 된다.
import { z } from "zod";
import type { Repository } from "@/lib/repositories/types";
import type { Job } from "@/lib/types";
import { loadBrandMaterial } from "@/lib/tags/brand-context";
import { adapterFor } from "./adapters";
import { TaggerUnavailableError, type Tagger, type TaggerImage } from "./claude";
import { MAX_PHOTOS } from "./photos";
import { tagBrand, type Prepared } from "./run";

export const AUTOTAG_JOB = "taste_autotag";
/** 처음 한 번 + 다시 두 번(claude 로그인 풀림, 일시 오류). */
export const AUTOTAG_MAX_ATTEMPTS = 3;
export const AUTOTAG_RETRY_BASE_MS = 60_000;

export const autotagJobSchema = z.object({
  exhibitionId: z.string().min(1),
  exhibitorId: z.string().min(1),
  participantId: z.string().min(1),
  /** 이 박람회 표기 이름. */
  name: z.string().min(1).max(200),
  /** 주최 측 분류(부스 분류 slug). 부스가 없으면 빈 배열. */
  categories: z.array(z.string().min(1).max(80)).max(10),
  /** 이미 태깅한 브랜드를 다시 태깅한다(--retag). 사람이 본 태그는 남기고 안 본 자동 태그와 후보만 새 결과로 바꾼다. */
  retag: z.boolean().optional(),
});
export type AutotagJob = z.infer<typeof autotagJobSchema>;

export type EnqueueTarget = AutotagJob;

/**
 * 박람회 참가 브랜드 목록(잡 재료). 분류는 그 참가에 배정된 부스의 분류 slug(booth.tags)다.
 * 브랜드 먼저 인입(brands.v1)의 한글 분류(metadata.category)는 저장소가 내주지 않아 쓰지 않는다.
 */
export async function listAutotagTargets(repo: Repository, exhibitionId: string): Promise<EnqueueTarget[]> {
  const [graph, booths] = await Promise.all([repo.loadExhibitorGraph(), repo.listBoothsFull(exhibitionId)]);
  const boothById = new Map(booths.map((b) => [b.id, b]));
  const out: EnqueueTarget[] = [];
  for (const p of graph.participants) {
    if (p.exhibitionId !== exhibitionId) continue;
    const cats = new Set<string>();
    for (const a of graph.assignments) {
      if (a.participantId !== p.id) continue;
      for (const t of boothById.get(a.boothId)?.tags ?? []) cats.add(t);
    }
    out.push({ exhibitionId, exhibitorId: p.exhibitorId, participantId: p.id, name: p.displayName, categories: [...cats].sort() });
  }
  return out.sort((a, b) => a.participantId.localeCompare(b.participantId));
}

/**
 * 이미 넣은(대기, 도는 중, 끝난) 브랜드는 다시 넣지 않는다. 넣은 수.
 * retag면 끝난 잡이 있어도 다시 넣는다(대기, 도는 중인 잡만 건너뛴다). 규칙이나 사진 재료가 바뀐 뒤에 쓴다.
 */
export async function enqueueAutotag(
  repo: Repository,
  targets: EnqueueTarget[],
  opts: { retag?: boolean } = {},
): Promise<{ queued: number; skipped: number }> {
  const seen = new Set<string>();
  const statuses = opts.retag ? (["queued", "running"] as const) : (["queued", "running", "done"] as const);
  for (const status of statuses) {
    for (const j of await repo.listJobs({ type: AUTOTAG_JOB, status, limit: 5000 })) {
      const p = autotagJobSchema.safeParse(j.payload);
      if (p.success) seen.add(`${p.data.exhibitionId}|${p.data.exhibitorId}`);
    }
  }
  let queued = 0;
  let skipped = 0;
  for (const t of targets) {
    const key = `${t.exhibitionId}|${t.exhibitorId}`;
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    await repo.enqueueJob({ type: AUTOTAG_JOB, payload: opts.retag ? { ...t, retag: true } : { ...t }, maxAttempts: AUTOTAG_MAX_ATTEMPTS });
    queued += 1;
  }
  return { queued, skipped };
}

export interface AutotagJobDeps {
  repo: Repository;
  prepared: Prepared;
  tagger: Tagger;
  readPhoto: (assetPath: string) => { image: TaggerImage } | { why: string };
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type AutotagOutcome = "tagged" | "skipped" | "retry" | "failed";

/** 집은 잡 하나를 끝까지 처리하고 finishJob까지 부른다. 던지지 않는다. */
export async function runAutotagJob(job: Job, deps: AutotagJobDeps): Promise<AutotagOutcome> {
  const log = deps.log ?? (() => {});
  const parsed = autotagJobSchema.safeParse(job.payload);
  if (!parsed.success) {
    await deps.repo.finishJob(job.id, { ok: false, error: "payload 모양이 틀림", retryAfterMs: 0 });
    return "failed";
  }
  const p = parsed.data;
  try {
    // 이미 자동 태그가 있는 브랜드는 다시 돌리지 않는다(후보가 두 번 쌓이지 않게, 사람이 본 것을 건드리지 않게).
    // retag 잡만 예외다. 새 결과가 나온 뒤에 안 본 자동 태그와 후보를 지우고 넣는다(사람이 본 줄은 saveAutoTags가 건너뛴다).
    const detail = await deps.repo.getBrandTagDetail(p.exhibitorId, p.exhibitionId);
    if (!detail) {
      await deps.repo.finishJob(job.id, { ok: true, result: { skipped: "브랜드가 없어요" } });
      return "skipped";
    }
    if (!p.retag && (detail.brandTags.some((t) => t.source === "auto") || detail.candidates.length > 0)) {
      await deps.repo.finishJob(job.id, { ok: true, result: { skipped: "이미 자동 태그가 있어요" } });
      return "skipped";
    }
    const material = await loadBrandMaterial(deps.repo, p.exhibitorId, { participantId: p.participantId, exhibitionId: p.exhibitionId });
    const photos: { assetId: string; image: TaggerImage }[] = [];
    for (const assetId of material.photos.slice(0, MAX_PHOTOS)) {
      const r = deps.readPhoto(assetId);
      if ("image" in r) photos.push({ assetId, image: r.image });
      else log("사진을 못 읽음", { jobId: job.id, why: r.why });
    }
    const r = await tagBrand(deps.prepared, { exhibitorId: p.exhibitorId, name: p.name, categories: p.categories, intro: material.intro, photos, adapter: adapterFor({ exhibitionId: p.exhibitionId }) }, deps.tagger);
    if (r.status === "skipped") {
      await deps.repo.finishJob(job.id, { ok: true, result: { skipped: r.reason } });
      return "skipped";
    }
    // 모델 답이 나온 뒤에 지운다. 모델이 실패하면 옛 결과가 그대로 남는다.
    const cleared = p.retag ? await deps.repo.clearPendingAutoTags(p.exhibitorId) : null;
    const saved = await deps.repo.saveAutoTags(r.batch);
    await deps.repo.finishJob(job.id, {
      ok: true,
      result: { ...saved, ...(cleared ? { cleared } : {}), dropped: r.dropped.length, menu: r.menuSize, ms: r.calls.reduce((n, c) => n + (c.durationMs ?? 0), 0) },
    });
    return "tagged";
  } catch (e) {
    const reason = e instanceof TaggerUnavailableError ? e.message : "처리 중 오류";
    log("자동 태깅 실패", { jobId: job.id, attempt: job.attempts, max: job.maxAttempts, reason, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    await deps.repo.finishJob(job.id, { ok: false, error: reason, retryAfterMs: AUTOTAG_RETRY_BASE_MS * job.attempts });
    return job.attempts >= job.maxAttempts ? "failed" : "retry";
  }
}
