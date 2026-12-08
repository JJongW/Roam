// 게시를 마친 카드뉴스 편의 Storage 사진 정리(2026-12-08). 규칙은 이 파일 하나다(순수, 결정론).
// 지우는 쪽(CLI scripts/storage-cleanup.ts, cron /api/cron/storage-cleanup)은 storage-cleanup-server.ts로 목록을 읽고
// 여기서 고른 경로만 지운다. 결정 기록: docs/decisions/2026-12-08_카드뉴스-사진-정리.md
//
// 지우는 것은 버킷의 사진(과 미리보기 caption.txt)뿐이다. card_news_preview(장 경로, 지문)와 card_news_approval(승인 기록)
// 줄은 그대로 둔다. 관리자 화면은 사진이 없는 미리보기를 "게시 뒤 정리한 장이에요"로 보여 준다.
import { PREVIEW_BUCKET } from "./approval";
import { PUBLISH_EPISODE_ROOT, toSlug } from "@/lib/instagram/publish-cli";
import type { CardNewsEpisode } from "@/lib/types";

/** 공개 게시 버킷(scripts/ig-publish.ts). Graph API가 가져간 뒤엔 쓰지 않는다. */
export const PUBLISH_BUCKET = "ig-publish";
export const CLEANUP_BUCKETS = [PUBLISH_BUCKET, PREVIEW_BUCKET] as const;
export type CleanupBucket = (typeof CLEANUP_BUCKETS)[number];

/** 게시하고 이만큼 지나면 그 편의 사진을 지운다. */
export const POSTED_KEEP_DAYS = 7;
/** 어느 편 것인지 모르는 옛 사진은 만든 지 이만큼 지나야 지운다. */
export const UNLINKED_KEEP_DAYS = 30;
/** cron 한 번에 지우는 개수 상한. 남은 것은 다음 날 이어서 지운다. */
export const CRON_DELETE_LIMIT = 500;

const DAY_MS = 864e5;

/** 편 하나를 가리키는 폴더 이름. ig:publish --preview(`<slug>-<번호>/<시각>/`)와 같은 규칙이다. */
export function episodeFolder(slug: string, no: number): string {
  return toSlug(`${slug}-${no}`);
}

export interface StoredObject {
  bucket: CleanupBucket;
  /** 버킷 안 경로. */
  path: string;
  /** 만든 시각. 모르면 null(그러면 옛 사진 규칙으로는 지우지 않는다). */
  createdAt: string | null;
  /** 바이트. 모르면 null. */
  size: number | null;
}

export type CleanupEpisode = Pick<CardNewsEpisode, "id" | "no" | "status" | "postedAt"> & { slug: string };

export interface CleanupCandidate extends StoredObject {
  /** posted: 게시하고 7일 지난 편의 사진, unlinked: 편을 모르는 30일 지난 사진. */
  reason: "posted" | "unlinked";
  /** posted일 때 그 편(표시용 `<slug>:<번호>`). */
  episode: string | null;
}

export interface CleanupPlan {
  candidates: CleanupCandidate[];
  /** 편과 이어졌지만 아직 지우지 않는 사진 수(게시 전, 예약, 보류, 게시 7일 안). */
  keptLinked: number;
  /** 편을 모르지만 30일이 안 된(또는 만든 시각을 모르는) 사진 수. */
  keptUnlinked: number;
}

/** 게시하고 7일이 지난 편인가. 상태가 posted이고 올린 시각이 있어야 한다(시각을 모르는 편은 지우지 않는다). */
export function postedLongAgo(ep: Pick<CardNewsEpisode, "status" | "postedAt">, now: Date): boolean {
  if (ep.status !== "posted" || !ep.postedAt) return false;
  const t = Date.parse(ep.postedAt);
  return Number.isFinite(t) && now.getTime() - t >= POSTED_KEEP_DAYS * DAY_MS;
}

function olderThan(createdAt: string | null, days: number, now: Date): boolean {
  if (!createdAt) return false;
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && now.getTime() - t >= days * DAY_MS;
}

/** 객체가 가리키는 편 폴더. 모르면 null. */
function folderOf(o: Pick<StoredObject, "bucket" | "path">): string | null {
  const parts = o.path.split("/");
  if (o.bucket === PUBLISH_BUCKET) return parts[0] === PUBLISH_EPISODE_ROOT && parts.length >= 3 ? parts[1] : null;
  return parts.length >= 2 ? parts[0] : null;
}

/**
 * slide_urls의 http 주소에서 버킷과 버킷 안 경로를 뽑는다(공개 주소, 서명 주소). 정리 대상 버킷이 아니거나 모양이 다르면 null.
 * 예: https://x.supabase.co/storage/v1/object/public/ig-publish/2026-12-01-sdw-08/01.jpg
 */
export function storagePathFromUrl(url: string): { bucket: CleanupBucket; path: string } | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  const m = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/.exec(pathname);
  if (!m) return null;
  const bucket = CLEANUP_BUCKETS.find((b) => b === m[1]);
  return bucket ? { bucket, path: m[2] } : null;
}

const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** 뽑을 수 없는 http 주소의 마지막 폴더 이름(지우지 않게 막을 때만 쓴다). 없으면 null. */
function lastFolderOfUrl(url: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    pathname = url.split(/[?#]/)[0];
  }
  const parts = pathname.split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : null;
}

/**
 * 지울 사진을 고른다.
 * - 편과 이어진 사진: 그 편이 posted이고 게시한 지 7일이 지났을 때만. 게시 전, 예약, 보류 편은 절대 고르지 않는다.
 *   잇는 길은 셋이다. card_news_preview.slide_urls에 적힌 경로나 http 주소에서 뽑은 버킷 경로(가장 확실),
 *   그리고 편 폴더 이름(--preview와 --episode 게시). 한 폴더가 여러 편에 걸리면 모두 지울 수 있을 때만 고른다.
 * - slide_urls의 http 주소에서 경로를 뽑지 못하면, 그 편이 지울 수 있는 편이 아닌 한 그 주소의 마지막 폴더 이름과 같은
 *   폴더의 사진(두 버킷 모두)을 지우지 않는다.
 * - 편을 모르는 사진: 만든 지 30일이 지났을 때만.
 * 오래된 것부터 늘어놓는다(상한에 걸려도 오래된 것부터 지운다).
 */
export function planCleanup(input: {
  objects: StoredObject[];
  episodes: CleanupEpisode[];
  /** 편마다 card_news_preview에 적힌 장 경로(비공개 버킷 안 경로나 예전 http 주소). */
  previewPaths: { episodeId: string; paths: string[] }[];
  now: Date;
}): CleanupPlan {
  const { now } = input;
  const byId = new Map(input.episodes.map((e) => [e.id, e]));
  const byFolder = new Map<string, CleanupEpisode[]>();
  for (const e of input.episodes) {
    const k = episodeFolder(e.slug, e.no);
    byFolder.set(k, [...(byFolder.get(k) ?? []), e]);
  }
  // 미리보기 줄이 가리키는 폴더(버킷마다). 장과 caption.txt가 같이 있다.
  const rowFolder = new Map<string, CleanupEpisode[]>();
  const key = (bucket: string, dir: string) => `${bucket}\0${dir}`;
  const link = (bucket: CleanupBucket, path: string, ep: CleanupEpisode) => {
    if (!path.includes("/")) return;
    const k = key(bucket, dirOf(path));
    rowFolder.set(k, [...(rowFolder.get(k) ?? []), ep]);
  };
  // 경로를 뽑지 못한 주소의 폴더 이름. 지울 수 없는 편이 걸려 있으면 그 이름의 폴더는 남긴다.
  const guarded = new Set<string>();
  for (const p of input.previewPaths) {
    const ep = byId.get(p.episodeId);
    for (const path of p.paths) {
      if (/^https?:/i.test(path)) {
        const parsed = storagePathFromUrl(path);
        if (parsed && ep) link(parsed.bucket, parsed.path, ep);
        else if (!parsed && !(ep && postedLongAgo(ep, now))) {
          const name = lastFolderOfUrl(path);
          if (name) guarded.add(name);
        }
        continue;
      }
      if (ep) link(PREVIEW_BUCKET, path, ep);
    }
  }
  const isGuarded = (dir: string) => dir.split("/").some((seg) => guarded.has(seg));
  const label = (e: CleanupEpisode) => `${e.slug}:${e.no}`;

  const candidates: CleanupCandidate[] = [];
  let keptLinked = 0;
  let keptUnlinked = 0;
  for (const o of input.objects) {
    const dir = dirOf(o.path);
    const linked = new Set<CleanupEpisode>([...(rowFolder.get(key(o.bucket, dir)) ?? []), ...(byFolder.get(folderOf(o) ?? "\0") ?? [])]);
    if (isGuarded(dir)) {
      if (linked.size > 0) keptLinked++;
      else keptUnlinked++;
      continue;
    }
    if (linked.size > 0) {
      const eps = [...linked];
      if (eps.every((e) => postedLongAgo(e, now))) candidates.push({ ...o, reason: "posted", episode: eps.map(label).join(", ") });
      else keptLinked++;
      continue;
    }
    if (olderThan(o.createdAt, UNLINKED_KEEP_DAYS, now)) candidates.push({ ...o, reason: "unlinked", episode: null });
    else keptUnlinked++;
  }
  candidates.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.path.localeCompare(b.path));
  return { candidates, keptLinked, keptUnlinked };
}

/** 사람이 읽는 바이트. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)}KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)}MB`;
  return `${(n / 1024 ** 3).toFixed(2)}GB`;
}

export interface CleanupStorage {
  /** 버킷의 모든 파일(하위 폴더까지). 버킷이 없으면 null(빈 버킷 []과 다르다). */
  list(bucket: CleanupBucket): Promise<StoredObject[] | null>;
  /** 지우고 실제로 지운 경로를 돌려준다. */
  remove(bucket: CleanupBucket, paths: string[]): Promise<string[]>;
}

export interface CleanupData {
  episodes(): Promise<CleanupEpisode[]>;
  previewPaths(): Promise<{ episodeId: string; paths: string[] }[]>;
}

export interface CleanupReport {
  apply: boolean;
  /** 버킷이 없어 건너뛴 곳. */
  missingBuckets: CleanupBucket[];
  scanned: number;
  candidates: CleanupCandidate[];
  candidateBytes: number;
  keptLinked: number;
  keptUnlinked: number;
  /** 이번에 지운 경로 수(드라이런은 0). */
  removed: number;
  removedBytes: number;
  /** 상한에 걸려 다음으로 미룬 수. */
  deferred: number;
}

const REMOVE_BATCH = 100;

/**
 * 한 번 돈다. apply가 아니면 storage.remove를 부르지 않는다(드라이런). limit은 이번에 지울 최대 개수.
 */
export async function runStorageCleanup(deps: {
  storage: CleanupStorage;
  data: CleanupData;
  now: Date;
  apply: boolean;
  limit?: number;
}): Promise<CleanupReport> {
  const [episodes, previewPaths] = await Promise.all([deps.data.episodes(), deps.data.previewPaths()]);
  const objects: StoredObject[] = [];
  const missingBuckets: CleanupBucket[] = [];
  for (const b of CLEANUP_BUCKETS) {
    const listed = await deps.storage.list(b);
    if (listed === null) missingBuckets.push(b);
    else objects.push(...listed);
  }
  const plan = planCleanup({ objects, episodes, previewPaths, now: deps.now });
  const sum = (xs: StoredObject[]) => xs.reduce((s, x) => s + (x.size ?? 0), 0);
  const report: CleanupReport = {
    apply: deps.apply,
    missingBuckets,
    scanned: objects.length,
    candidates: plan.candidates,
    candidateBytes: sum(plan.candidates),
    keptLinked: plan.keptLinked,
    keptUnlinked: plan.keptUnlinked,
    removed: 0,
    removedBytes: 0,
    deferred: 0,
  };
  if (!deps.apply) return report;

  const limit = deps.limit ?? Infinity;
  const take = plan.candidates.slice(0, limit);
  report.deferred = plan.candidates.length - take.length;
  for (const b of CLEANUP_BUCKETS) {
    const mine = take.filter((c) => c.bucket === b);
    for (let i = 0; i < mine.length; i += REMOVE_BATCH) {
      const chunk = mine.slice(i, i + REMOVE_BATCH);
      const gone = new Set(await deps.storage.remove(b, chunk.map((c) => c.path)));
      const done = chunk.filter((c) => gone.has(c.path));
      report.removed += done.length;
      report.removedBytes += sum(done);
    }
  }
  return report;
}

/** 자동화 기록(bot_heartbeat summary)에 남길 한 줄. 경로는 싣지 않는다. */
export function reportSummary(r: CleanupReport): string {
  const head = r.apply
    ? `${r.removed}개 지움(${formatBytes(r.removedBytes)})`
    : `지울 대상 ${r.candidates.length}개(${formatBytes(r.candidateBytes)}), 드라이런`;
  const rest = [
    r.deferred ? `다음으로 미룸 ${r.deferred}개` : null,
    `남김 ${r.keptLinked + r.keptUnlinked}개`,
    r.missingBuckets.length ? `없는 버킷 ${r.missingBuckets.join(", ")}` : null,
  ].filter(Boolean);
  return [head, ...rest].join(", ");
}
