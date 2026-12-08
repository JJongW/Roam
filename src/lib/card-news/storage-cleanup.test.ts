// 게시 뒤 사진 정리 규칙과 CLI. 운영 Storage에 닿지 않는다(메모리 저장소만).
import { describe, expect, it, vi } from "vitest";
import {
  POSTED_KEEP_DAYS,
  UNLINKED_KEEP_DAYS,
  planCleanup,
  postedLongAgo,
  reportSummary,
  storagePathFromUrl,
  runStorageCleanup,
  type CleanupBucket,
  type CleanupData,
  type CleanupEpisode,
  type CleanupStorage,
  type StoredObject,
} from "./storage-cleanup";
import { runCleanupCli } from "./storage-cleanup-cli";
import { publishPrefix } from "@/lib/instagram/publish-cli";

const NOW = new Date("2026-12-08T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 864e5).toISOString();

const ep = (over: Partial<CleanupEpisode> = {}): CleanupEpisode => ({
  id: "e6",
  slug: "newyear-store-2026",
  no: 6,
  status: "posted",
  postedAt: daysAgo(POSTED_KEEP_DAYS),
  ...over,
});
const obj = (bucket: CleanupBucket, path: string, createdAt: string | null = daysAgo(1), size: number | null = 1000): StoredObject => ({
  bucket,
  path,
  createdAt,
  size,
});
const publishObj = (episode: string, file = "01.jpg", createdAt?: string) =>
  obj("ig-publish", `${publishPrefix({ today: "2026-12-01", episode, fallbackName: "x" })}/${file}`, createdAt);
const previewObj = (folder: string, file = "01.jpg", createdAt?: string) => obj("card-preview", `${folder}/20261201T050000Z/${file}`, createdAt);

const plan = (objects: StoredObject[], episodes: CleanupEpisode[], previewPaths: { episodeId: string; paths: string[] }[] = []) =>
  planCleanup({ objects, episodes, previewPaths, now: NOW });

describe("publishPrefix(ig:publish 공개 버킷 폴더)", () => {
  it("--episode가 있으면 편 폴더, 없으면 예전 날짜-폴더 이름", () => {
    expect(publishPrefix({ today: "2026-12-01", episode: "newyear-store-2026:6", fallbackName: "SDW 08" })).toBe("episode/newyear-store-2026-6/2026-12-01");
    expect(publishPrefix({ today: "2026-12-01", fallbackName: "SDW 08" })).toBe("2026-12-01-sdw-08");
  });
});

describe("postedLongAgo", () => {
  it("게시 6일은 남기고 7일은 지운다", () => {
    expect(postedLongAgo(ep({ postedAt: daysAgo(6) }), NOW)).toBe(false);
    expect(postedLongAgo(ep({ postedAt: daysAgo(6.99) }), NOW)).toBe(false);
    expect(postedLongAgo(ep({ postedAt: daysAgo(7) }), NOW)).toBe(true);
  });

  it("posted가 아니면 올린 시각이 있어도 지우지 않는다", () => {
    for (const status of ["planning", "making", "brand_review", "ready", "scheduled", "held"] as const)
      expect(postedLongAgo(ep({ status, postedAt: daysAgo(60) }), NOW)).toBe(false);
  });

  it("posted인데 올린 시각을 모르면 지우지 않는다", () => {
    expect(postedLongAgo(ep({ postedAt: null }), NOW)).toBe(false);
  });
});

describe("planCleanup", () => {
  it("게시 7일 지난 편의 ig-publish와 card-preview 사진을 고른다", () => {
    const p = plan([publishObj("newyear-store-2026:6"), previewObj("newyear-store-2026-6"), previewObj("newyear-store-2026-6", "caption.txt")], [ep()]);
    expect(p.candidates.map((c) => [c.bucket, c.reason, c.episode]).sort()).toEqual([
      ["card-preview", "posted", "newyear-store-2026:6"],
      ["card-preview", "posted", "newyear-store-2026:6"],
      ["ig-publish", "posted", "newyear-store-2026:6"],
    ]);
    expect(p.keptLinked).toBe(0);
  });

  it("게시 6일 편은 남긴다", () => {
    const p = plan([publishObj("newyear-store-2026:6"), previewObj("newyear-store-2026-6")], [ep({ postedAt: daysAgo(6) })]);
    expect(p.candidates).toEqual([]);
    expect(p.keptLinked).toBe(2);
  });

  it("게시 전, 예약, 보류 편의 사진은 오래돼도 절대 고르지 않는다", () => {
    for (const status of ["planning", "making", "brand_review", "ready", "scheduled", "held"] as const) {
      const old = daysAgo(90);
      const p = plan([publishObj("newyear-store-2026:6", "01.jpg", old), previewObj("newyear-store-2026-6", "01.jpg", old)], [ep({ status, postedAt: null })]);
      expect(p.candidates).toEqual([]);
      expect(p.keptLinked).toBe(2);
    }
  });

  it("card_news_preview에 적힌 경로로도 잇는다(폴더 이름이 편 규칙과 달라도)", () => {
    const path = "newyear-store-2026-06/20261101T050000Z/01.jpg";
    const scheduled = ep({ status: "scheduled", postedAt: null });
    const kept = plan([obj("card-preview", path, daysAgo(60))], [scheduled], [{ episodeId: "e6", paths: [path] }]);
    expect(kept.candidates).toEqual([]);
    expect(kept.keptLinked).toBe(1);
    const gone = plan([obj("card-preview", path, daysAgo(1))], [ep()], [{ episodeId: "e6", paths: [path] }]);
    expect(gone.candidates.map((c) => c.reason)).toEqual(["posted"]);
  });

  it("편을 모르는 옛 사진은 만든 지 29일은 남기고 30일은 고른다", () => {
    const objects = [
      obj("ig-publish", "2026-11-01-sdw-08/01.jpg", daysAgo(29)),
      obj("ig-publish", "2026-10-01-sdw-07/01.jpg", daysAgo(UNLINKED_KEEP_DAYS)),
      obj("card-preview", "gone-fair-1/20261001T050000Z/01.jpg", daysAgo(29)),
      obj("card-preview", "gone-fair-1/20261001T050000Z/02.jpg", daysAgo(30)),
    ];
    const p = plan(objects, [ep()]);
    expect(p.candidates.map((c) => c.path)).toEqual(["2026-10-01-sdw-07/01.jpg", "gone-fair-1/20261001T050000Z/02.jpg"]);
    expect(p.candidates.every((c) => c.reason === "unlinked")).toBe(true);
    expect(p.keptUnlinked).toBe(2);
  });

  it("만든 시각을 모르는 옛 사진은 남긴다", () => {
    const p = plan([obj("ig-publish", "2026-10-01-sdw-07/01.jpg", null)], []);
    expect(p.candidates).toEqual([]);
    expect(p.keptUnlinked).toBe(1);
  });

  it("옛 키(날짜-폴더)는 편 이름이 들어 있어도 편과 잇지 않는다(30일 규칙)", () => {
    const p = plan([obj("ig-publish", "2026-12-01-newyear-store-2026-6/01.jpg", daysAgo(8))], [ep()]);
    expect(p.candidates).toEqual([]);
    expect(p.keptUnlinked).toBe(1);
  });

  it("다른 편의 게시는 영향을 주지 않는다", () => {
    const p = plan([publishObj("newyear-store-2026:7"), previewObj("newyear-store-2026-7")], [ep(), ep({ id: "e7", no: 7, status: "ready", postedAt: null })]);
    expect(p.candidates).toEqual([]);
    expect(p.keptLinked).toBe(2);
  });

  it("slide_urls의 http 주소에서 버킷 경로를 뽑아 편과 잇는다(예약, 보류 편의 예전 키 사진을 30일 규칙으로 지우지 않음)", () => {
    const url = "https://abc.supabase.co/storage/v1/object/public/ig-publish/2026-10-01-sdw-08/01.jpg";
    const old = obj("ig-publish", "2026-10-01-sdw-08/02.jpg", daysAgo(60));
    for (const status of ["scheduled", "held"] as const) {
      const p = plan([old], [ep({ status, postedAt: null })], [{ episodeId: "e6", paths: [url] }]);
      expect(p.candidates).toEqual([]);
      expect(p.keptLinked).toBe(1);
    }
    const gone = plan([old], [ep()], [{ episodeId: "e6", paths: [url] }]);
    expect(gone.candidates.map((c) => [c.reason, c.episode])).toEqual([["posted", "newyear-store-2026:6"]]);
  });

  it("서명 주소와 card-preview 주소도 뽑는다", () => {
    expect(storagePathFromUrl("https://abc.supabase.co/storage/v1/object/sign/card-preview/a-1/20261201T050000Z/01.jpg?token=x")).toEqual({
      bucket: "card-preview",
      path: "a-1/20261201T050000Z/01.jpg",
    });
    expect(storagePathFromUrl("https://cdn.example.com/2026-10-01-sdw-08/01.jpg")).toBeNull();
    expect(storagePathFromUrl("https://abc.supabase.co/storage/v1/object/public/other/x/01.jpg")).toBeNull();
  });

  it("뽑을 수 없는 주소는 지울 수 없는 편이면 그 폴더 이름의 사진을 남기고, 게시 7일 지난 편이면 막지 않는다", () => {
    const url = "https://cdn.example.com/files/2026-10-01-sdw-08/01.jpg";
    const old = obj("ig-publish", "2026-10-01-sdw-08/01.jpg", daysAgo(60));
    const kept = plan([old], [ep({ status: "held", postedAt: null })], [{ episodeId: "e6", paths: [url] }]);
    expect(kept.candidates).toEqual([]);
    expect(kept.keptUnlinked).toBe(1);
    const free = plan([old], [ep()], [{ episodeId: "e6", paths: [url] }]);
    expect(free.candidates.map((c) => c.reason)).toEqual(["unlinked"]);
  });

  it("한 폴더가 두 편에 걸리면 둘 다 지울 수 있을 때만 고른다", () => {
    const path = "shared/20261101T050000Z/01.jpg";
    const p = plan(
      [obj("card-preview", path)],
      [ep(), ep({ id: "e7", no: 7, status: "scheduled", postedAt: null })],
      [
        { episodeId: "e6", paths: [path] },
        { episodeId: "e7", paths: [path] },
      ],
    );
    expect(p.candidates).toEqual([]);
  });
});

function memory(objects: StoredObject[], opts: { missing?: CleanupBucket[] } = {}) {
  const store = [...objects];
  const remove = vi.fn(async (bucket: CleanupBucket, paths: string[]) => {
    const gone = paths.filter((p) => store.some((o) => o.bucket === bucket && o.path === p));
    for (const p of gone) store.splice(store.findIndex((o) => o.bucket === bucket && o.path === p), 1);
    return gone;
  });
  const storage: CleanupStorage = {
    list: async (bucket) => (opts.missing?.includes(bucket) ? null : store.filter((o) => o.bucket === bucket)),
    remove,
  };
  return { storage, remove, store };
}
const data = (episodes: CleanupEpisode[]): CleanupData => ({ episodes: async () => episodes, previewPaths: async () => [] });

describe("runStorageCleanup", () => {
  const objects = [publishObj("newyear-store-2026:6", "01.jpg", daysAgo(9)), publishObj("newyear-store-2026:6", "02.jpg", daysAgo(9)), previewObj("newyear-store-2026-6")];

  it("드라이런은 지우지 않고 대상과 용량만 돌려준다", async () => {
    const m = memory(objects);
    const r = await runStorageCleanup({ storage: m.storage, data: data([ep()]), now: NOW, apply: false });
    expect(m.remove).not.toHaveBeenCalled();
    expect(m.store).toHaveLength(3);
    expect(r.candidates).toHaveLength(3);
    expect(r.candidateBytes).toBe(3000);
    expect(r.removed).toBe(0);
    expect(reportSummary(r)).toContain("드라이런");
  });

  it("--apply면 지우고, 상한을 넘는 것은 오래된 것부터 지우고 나머지는 미룬다", async () => {
    const m = memory(objects);
    const r = await runStorageCleanup({ storage: m.storage, data: data([ep()]), now: NOW, apply: true, limit: 2 });
    expect(r.removed).toBe(2);
    expect(r.deferred).toBe(1);
    expect(m.store.map((o) => o.path)).toEqual([objects[2].path]);
  });

  it("없는 버킷은 건너뛰고 알린다", async () => {
    const m = memory(objects, { missing: ["card-preview"] });
    const r = await runStorageCleanup({ storage: m.storage, data: data([ep()]), now: NOW, apply: false });
    expect(r.missingBuckets).toEqual(["card-preview"]);
    expect(r.scanned).toBe(2);
  });

  it("편을 읽지 못하면 아무것도 지우지 않고 던진다", async () => {
    const m = memory(objects);
    const bad: CleanupData = { episodes: async () => Promise.reject(new Error("읽기 실패")), previewPaths: async () => [] };
    await expect(runStorageCleanup({ storage: m.storage, data: bad, now: NOW, apply: true })).rejects.toThrow("읽기 실패");
    expect(m.remove).not.toHaveBeenCalled();
  });
});

describe("runCleanupCli", () => {
  const objects = [publishObj("newyear-store-2026:6", "01.jpg", daysAgo(9))];
  const cli = async (argv: string[]) => {
    const m = memory(objects);
    const lines: string[] = [];
    const code = await runCleanupCli(argv, { storage: m.storage, data: data([ep()]), out: (l) => lines.push(l), now: () => NOW });
    return { code, lines, ...m };
  };

  it("기본은 드라이런이다: 목록과 개수, 용량만 찍고 지우지 않는다", async () => {
    const { code, lines, remove } = await cli([]);
    expect(code).toBe(0);
    expect(remove).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("지울 대상 1개, 1000B");
    expect(lines.join("\n")).toContain("ig-publish/episode/newyear-store-2026-6/2026-12-01/01.jpg");
    expect(lines.at(-1)).toContain("드라이런이라 아무것도 지우지 않았어요");
  });

  it("--apply일 때만 지운다", async () => {
    const { code, lines, remove } = await cli(["--", "--apply"]);
    expect(code).toBe(0);
    expect(remove).toHaveBeenCalledOnce();
    expect(lines.at(-1)).toContain("1개를 지웠어요");
  });

  it("--now와 --apply를 같이 주면 아무것도 하지 않고 멈춘다", async () => {
    const { code, lines, remove } = await cli(["--apply", "--now", "2027-01-01T00:00:00Z"]);
    expect(code).toBe(1);
    expect(remove).not.toHaveBeenCalled();
    expect(lines[0]).toContain("--now는 드라이런에서만 쓸 수 있어요");
  });

  it("--now만 주면 그 시각으로 드라이런한다", async () => {
    const { code, remove } = await cli(["--now", "2027-01-01T00:00:00Z"]);
    expect(code).toBe(0);
    expect(remove).not.toHaveBeenCalled();
  });

  it("모르는 옵션이면 아무것도 하지 않고 멈춘다", async () => {
    const { code, remove } = await cli(["--aply"]);
    expect(code).toBe(1);
    expect(remove).not.toHaveBeenCalled();
  });
});
