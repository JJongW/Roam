// 승인 저장소(Supabase): 겹친 승인(unique 위반)은 기존 줄을 돌려주고, 승인 기록은 1천 줄씩 끝까지 읽는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

const row = (i: number, episode = "e1") => ({
  id: `ap_${String(i).padStart(5, "0")}`,
  episode_id: episode,
  approved_by: "ted@roam.kr",
  approved_at: new Date(Date.parse("2026-12-07T00:00:00Z") - i * 60_000).toISOString(),
  planned_at: "2026-12-08T10:00:00Z",
  slide_count: 3,
  caption_sha256: "0".repeat(64),
  preview_prepared_at: "2026-12-07T01:00:00Z",
});

const h = vi.hoisted(() => ({
  insertError: null as { code?: string; message: string } | null,
  rows: [] as Record<string, unknown>[],
  ranges: [] as [number, number][],
  inserts: 0,
  upsertError: null as { code?: string; message: string } | null,
  upserts: [] as Record<string, unknown>[],
  signed: [] as { paths: string[]; expiresIn: number; opts?: unknown }[],
  signError: null as { message: string } | null,
  /** 이 경로는 항목 error로 돌려준다(없는 썸네일). */
  missing: new Set<string>(),
}));

function builder() {
  let mode: "select" | "insert" = "select";
  let range: [number, number] = [0, 999];
  let single = false;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "in", "eq", "order", "limit"]) b[m] = () => b;
  b.upsert = (row: Record<string, unknown>) => {
    h.upserts.push(row);
    return Promise.resolve({ data: null, error: h.upsertError });
  };
  b.insert = () => {
    mode = "insert";
    h.inserts++;
    return b;
  };
  b.single = () => {
    single = true;
    return b;
  };
  b.range = (f: number, t: number) => {
    h.ranges.push([f, t]);
    range = [f, t];
    return b;
  };
  b.then = (ok: (v: unknown) => unknown) => {
    if (mode === "insert") return Promise.resolve(h.insertError ? { data: null, error: h.insertError } : { data: h.rows[0], error: null }).then(ok);
    const page = h.rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000));
    return Promise.resolve({ data: single ? page[0] : page, error: null }).then(ok);
  };
  return b;
}

vi.mock("@/lib/env", () => ({ hasSupabase: true }));
const storage = {
  from: () => ({
    createSignedUrls: async (paths: string[], expiresIn: number, opts?: unknown) => {
      h.signed.push({ paths, expiresIn, opts });
      if (h.signError) return { data: null, error: h.signError };
      return {
        data: paths.map((p) => (h.missing.has(p) ? { path: p, signedUrl: "", error: "Object not found" } : { path: p, signedUrl: `https://s/${p}?token=t`, error: null })),
        error: null,
      };
    },
  }),
};
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({ from: builder, storage }) }));

import { getCardNewsApprovalStore } from "./approval-store";

const input = {
  episodeId: "e1",
  approvedBy: "ted@roam.kr",
  plannedAt: "2026-12-08T10:00:00Z",
  slideCount: 3,
  captionSha256: "0".repeat(64),
  previewPreparedAt: "2026-12-07T01:00:00Z",
};

beforeEach(() => {
  h.insertError = null;
  h.rows = [];
  h.ranges = [];
  h.inserts = 0;
  h.upsertError = null;
  h.upserts = [];
  h.signed = [];
  h.signError = null;
  h.missing = new Set();
});

describe("카드뉴스 승인 저장소(Supabase)", () => {
  it("새 승인은 created", async () => {
    h.rows = [row(0)];
    expect(await getCardNewsApprovalStore().addApproval(input)).toMatchObject({ created: true, approval: { id: "ap_00000" } });
  });

  it("같은 승인이 이미 있으면(unique 위반) 기존 줄을 돌려준다", async () => {
    h.insertError = { code: "23505", message: "duplicate key value violates unique constraint" };
    h.rows = [row(7)];
    expect(await getCardNewsApprovalStore().addApproval(input)).toMatchObject({ created: false, approval: { id: "ap_00007" } });
  });

  it("다른 쓰기 실패는 던진다", async () => {
    h.insertError = { code: "23503", message: "foreign key" };
    await expect(getCardNewsApprovalStore().addApproval(input)).rejects.toThrow("승인 기록 남기기 실패");
  });

  it("승인 기록은 1천 줄에서 잘리지 않고 끝까지 읽는다", async () => {
    h.rows = [...Array.from({ length: 1500 }, (_, i) => row(i, "e1")), row(1500, "e2")];
    const latest = await getCardNewsApprovalStore().latestApprovals(["e1", "e2"]);
    expect(latest.map((a) => [a.episodeId, a.id]).sort()).toEqual([
      ["e1", "ap_00000"],
      ["e2", "ap_01500"],
    ]);
    expect(h.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });
});

describe("카드뉴스 미리보기(0090)", () => {
  const base = { episode_id: "e1", slide_urls: ["e/1/01.jpg", "e/1/02.jpg"], caption: "캡션", prepared_by: null, prepared_at: "2026-12-08T05:00:00Z" };

  it("0090 적용 전이라 칸이 없으면 null로 읽는다(화면은 승인 버튼을 끄고 이유를 보임)", async () => {
    h.rows = [base];
    const [p] = await getCardNewsApprovalStore().listPreviews(["e1"]);
    expect(p).toMatchObject({ slideSha256: null, source: null, gateResult: null });
  });

  it("0090 칸이 있으면 그대로 읽는다", async () => {
    const gate = { checkedAt: "x", noBrands: true, brands: [], problems: [] };
    h.rows = [{ ...base, slide_sha256: ["a".repeat(64), "b".repeat(64)], source: "publish-preview", gate_result: gate }];
    const [p] = await getCardNewsApprovalStore().listPreviews(["e1"]);
    expect(p).toMatchObject({ slideSha256: ["a".repeat(64), "b".repeat(64)], source: "publish-preview", gateResult: gate });
  });

  it("미리보기는 편마다 한 줄로 덮어쓴다", async () => {
    await getCardNewsApprovalStore().savePreview({
      episodeId: "e1",
      slideUrls: ["e/1/01.jpg"],
      caption: "c",
      preparedBy: null,
      preparedAt: "2026-12-08T05:00:00Z",
      slideSha256: ["a".repeat(64)],
      source: "publish-preview",
      gateResult: null,
    });
    expect(h.upserts[0]).toMatchObject({ episode_id: "e1", slide_sha256: ["a".repeat(64)], source: "publish-preview" });
  });

  it("칸이 없어 저장에 실패하면 0090을 적용하라고 알린다", async () => {
    h.upsertError = { code: "PGRST204", message: "Could not find the 'slide_sha256' column" };
    await expect(
      getCardNewsApprovalStore().savePreview({ episodeId: "e1", slideUrls: ["x"], caption: "c", preparedBy: null, preparedAt: "t", slideSha256: ["a"], source: "publish-preview", gateResult: null }),
    ).rejects.toThrow("0090");
  });

  it("장은 서버에서 잠깐 쓰는 서명 주소로 바꾸고, 예전 http 주소는 그대로 둔다", async () => {
    const urls = await getCardNewsApprovalStore().signSlides(["https://old/1.jpg", "e/1/02.jpg"]);
    expect(urls).toEqual(["https://old/1.jpg", "https://s/e/1/02.jpg?token=t"]);
    expect(h.signed).toEqual([{ paths: ["e/1/02.jpg"], expiresIn: 900, opts: undefined }]);
  });

  it("버킷이 없어 서명에 실패하면 던진다(화면이 받아 이유로 보임)", async () => {
    h.signError = { message: "Bucket not found" };
    await expect(getCardNewsApprovalStore().signSlides(["e/1/01.jpg"])).rejects.toThrow("Bucket not found");
  });
});

describe("카드뉴스 뷰 서명 주소(2026-12-13, egress 한도)", () => {
  it("장마다 썸네일과 원본 주소를 주고, 같은 경로는 다시 서명하지 않아 주소가 같다(브라우저 캐시)", async () => {
    const store = getCardNewsApprovalStore();
    const a = await store.signPreview(["v1/t/01.jpg", "v1/t/02.jpg"]);
    expect(a).toEqual([
      { thumb: "https://s/v1/t/thumb/01.jpg?token=t", full: "https://s/v1/t/01.jpg?token=t" },
      { thumb: "https://s/v1/t/thumb/02.jpg?token=t", full: "https://s/v1/t/02.jpg?token=t" },
    ]);
    expect(h.signed).toHaveLength(1);
    expect(h.signed[0].expiresIn).toBe(12 * 3600);
    const b = await store.signPreview(["v1/t/01.jpg", "v1/t/02.jpg"]);
    expect(b).toEqual(a);
    expect(h.signed).toHaveLength(1);
  });

  it("썸네일이 없는 예전 미리보기는 원본 주소를 썸네일로 쓴다", async () => {
    h.missing = new Set(["v2/t/thumb/01.jpg"]);
    const [s] = await getCardNewsApprovalStore().signPreview(["v2/t/01.jpg"]);
    expect(s).toEqual({ thumb: "https://s/v2/t/01.jpg?token=t", full: "https://s/v2/t/01.jpg?token=t" });
  });

  it("원본을 못 찾으면 던진다(화면이 이유로 보이고 승인을 끈다)", async () => {
    h.missing = new Set(["v3/t/01.jpg"]);
    await expect(getCardNewsApprovalStore().signPreview(["v3/t/01.jpg"])).rejects.toThrow("v3/t/01.jpg");
  });
});
