import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { installReadMeter, rowsOf, tableOf } from "@/lib/supabase/read-meter";
import { createSupabaseBeaverReads } from "./reads";

const BASE = "https://db.example.supabase.co";

/** PostgREST 흉내. 요청 모양(표, 고른 칸, head)을 남기고 표마다 정한 줄을 돌려준다. */
function fakeRest(rows: Record<string, unknown[]>, counts: Record<string, number> = {}) {
  const seen: { method: string; table: string; select: string | null }[] = [];
  const target = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const table = tableOf(url.href);
      const method = (init?.method ?? "GET").toUpperCase();
      seen.push({ method, table, select: url.searchParams.get("select") });
      const body = method === "HEAD" ? "" : JSON.stringify(rows[table] ?? []);
      const total = counts[table] ?? (rows[table] ?? []).length;
      return new Response(method === "HEAD" ? null : body, { status: 200, headers: { "content-range": `0-0/${total}`, "content-type": "application/json" } });
    }) as typeof fetch,
  };
  return { target, seen };
}

function setup(rows: Record<string, unknown[]>, counts?: Record<string, number>) {
  const { target, seen } = fakeRest(rows, counts);
  const meter = installReadMeter(BASE, target);
  const db = createClient(BASE, "service-key", { auth: { persistSession: false }, global: { fetch: (...a) => target.fetch(...a) } });
  return { reads: createSupabaseBeaverReads(db), seen, meter };
}

describe("읽기량 재기", () => {
  it("표 이름과 받은 줄 수", () => {
    expect(tableOf(`${BASE}/rest/v1/article?select=id`)).toBe("article");
    expect(tableOf(`${BASE}/storage/v1/object/x`)).toBe("storage/v1");
    expect(rowsOf("[1,2,3]")).toBe(3);
    expect(rowsOf('{"a":1}')).toBe(1);
    expect(rowsOf("")).toBe(0);
  });

  it("Supabase 주소로 가는 요청만 센다", async () => {
    const { target } = fakeRest({ article: [{ id: "a" }] });
    const meter = installReadMeter(BASE, target);
    await target.fetch(`${BASE}/rest/v1/article?select=id`);
    await target.fetch("https://slack.com/api/chat.postMessage");
    const s = meter.summary();
    expect(s.requests).toBe(1);
    expect(s.rows).toBe(1);
    expect(s.byTable[0].table).toBe("article");
    meter.uninstall();
  });
});

describe("점검비버 읽기", () => {
  it("숫자는 count head로 세고 줄을 받지 않는다", async () => {
    const { reads, seen, meter } = setup({}, { exhibitor_link_candidate: 7, enrichment_candidate: 12, issue_log: 0, booth_note: 2 });
    expect(await reads.countLinkCandidates()).toBe(7);
    expect(await reads.countPendingDrafts()).toBe(12);
    expect(await reads.countIssuesSince("2026-12-22T00:00:00Z")).toBe(0);
    expect(await reads.countNoteMismatch()).toBe(2);
    expect(seen.every((s) => s.method === "HEAD")).toBe(true);
    expect(meter.summary().rows).toBe(0);
  });

  it("목록은 필요한 칸만 고른다(select * 없음)", async () => {
    const { reads, seen } = setup({
      exhibition: [{ id: "f1", slug: "s", name: "n", start_date: "2026-12-18", end_date: "2026-12-21" }],
      article: [{ id: "a1", title: "t", created_at: "2026-12-22T00:00:00Z" }],
      card_news_episode: [{ id: "e1", exhibition_id: "f1", no: 1, title: "1편", planned_at: "2026-12-23T00:00:00Z", status: "scheduled" }],
      card_news_approval: [],
      issue_log: [{ path: "/a", message: "m", created_at: "2026-12-22T00:00:00Z" }],
      booth_enrichment: [{ updated_at: "2026-12-20T00:00:00Z" }],
      participant_permission: [{ updated_at: "2026-12-21T00:00:00Z" }],
      brand_outreach: [{ updated_at: "2026-12-19T00:00:00Z" }],
    });
    expect(await reads.fairs()).toEqual([{ id: "f1", slug: "s", name: "n", startDate: "2026-12-18", endDate: "2026-12-21" }]);
    expect((await reads.articleDrafts(20)).rows[0].title).toBe("t");
    expect((await reads.pendingEpisodes("2026-12-20T00:00:00Z"))[0].plannedAt).toBe("2026-12-23T00:00:00Z");
    expect(await reads.approvals(["e1"])).toEqual([]);
    expect(await reads.approvals([])).toEqual([]);
    expect((await reads.issuesSince("2026-12-21T00:00:00Z", 500))[0].message).toBe("m");
    expect(await reads.dataFingerprint("f1")).toMatch(/\|2026-12-20T00:00:00Z$/);
    expect(await reads.contactFingerprint()).toMatch(/\|2026-12-21T00:00:00Z\|2026-12-19T00:00:00Z$/);
    expect(seen.filter((s) => s.method === "GET").every((s) => s.select && !s.select.includes("*"))).toBe(true);
  });

  it("평소 한 회차(바뀐 것 없음) 요청 수: 고정 10번(대기 편이 있으면 승인 읽기 1번 더) + 끝나지 않은 행사마다 2번", async () => {
    const { reads, meter } = setup({ exhibition: [], article: [], card_news_episode: [] }, {});
    // worker/beaver.ts가 평소에 부르는 순서(아티클 빠짐 없음, 카드뉴스 대기 없음, 새 오류 없음, 지문 같음).
    await reads.fairs();
    await reads.articleDrafts(20);
    await reads.pendingEpisodes("2026-12-20T00:00:00Z");
    await reads.approvals([]);
    await reads.countLinkCandidates();
    await reads.countPendingDrafts();
    await reads.countNoteMismatch();
    for (const id of ["f1", "f2", "f3"]) await reads.dataFingerprint(id);
    await reads.countIssuesSince("2026-12-22T00:00:00Z");
    await reads.contactFingerprint();
    expect(meter.summary().requests).toBe(10 + 2 * 3); // approvals([])는 묻지 않는다
  });

  it("읽기 실패는 던진다(빈 목록으로 위장하지 않는다)", async () => {
    const target = {
      fetch: (async () => new Response(JSON.stringify({ message: "permission denied", code: "42501" }), { status: 401, headers: { "content-type": "application/json" } })) as typeof fetch,
    };
    const db = createClient(BASE, "k", { auth: { persistSession: false }, global: { fetch: (...a) => target.fetch(...a) } });
    const reads = createSupabaseBeaverReads(db);
    await expect(reads.articleDrafts(20)).rejects.toThrow(/승인 대기 아티클/);
    await expect(reads.countLinkCandidates()).rejects.toThrow(/브랜드 확인 대기/);
  });
});
