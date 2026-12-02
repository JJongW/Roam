import { describe, expect, it } from "vitest";
import { articlesToSend, diffAdminToday, formatBeaverReport, parseBeaverState, EMPTY_BEAVER_STATE, BEAVER_MAX_LINES } from "./beaver";
import { buildTodayItems, QUEUE_KEYS, type QueueCount, type QueueKey } from "./today";
import type { IssueGroup } from "./issue-grouping";

const zero: QueueCount = { state: "ok", count: 0 };
function items(over: Partial<Record<QueueKey, QueueCount>>) {
  return buildTodayItems(Object.fromEntries(QUEUE_KEYS.map((k) => [k, over[k] ?? zero])) as Record<QueueKey, QueueCount>);
}
const fair = (id: string, name: string, count: number) => ({ exhibitionId: id, slug: `s-${id}`, name, count });
const group = (key: string, lastSeenAt: string, count = 1): IssueGroup => ({
  key,
  component: "지도",
  path: "/exhibitions/a/map",
  message: `오류 ${key}`,
  count,
  firstSeenAt: lastSeenAt,
  lastSeenAt,
  sample: { id: key, source: "client", message: `오류 ${key}`, createdAt: lastSeenAt } as IssueGroup["sample"],
});
const NOW = "2026-12-02T05:00:00Z";

describe("점검비버 고르기", () => {
  it("주소에 이미 ?가 있으면 박람회는 &fair=로 붙인다", () => {
    const d = diffAdminToday({
      items: items({ dataIssues: { state: "ok", count: 3, byFair: [fair("e1", "새해준비상점", 3)] } }),
      issues: [],
      state: EMPTY_BEAVER_STATE,
      now: NOW,
    });
    const r = d.rises.find((x) => x.unit.startsWith("dataIssues"))!;
    expect(r.href.split("?").length).toBe(2);
    expect(r.href).toContain("&fair=s-e1");
  });

  it("처음엔 쌓인 것을 다 늘어난 것으로 보고, 다음엔 늘어난 것만 고른다", () => {
    const first = diffAdminToday({
      items: items({ drafts: { state: "ok", count: 5, byFair: [fair("e1", "새해준비상점", 3), fair("e2", "서울디자인페스티벌", 2)] }, brandLinks: { state: "ok", count: 1 } }),
      issues: [],
      state: EMPTY_BEAVER_STATE,
      now: NOW,
    });
    expect(first.rises.map((r) => [r.unit, r.count, r.delta])).toEqual([
      ["brandLinks", 1, 1],
      ["drafts:e1", 3, 3],
      ["drafts:e2", 2, 2],
    ]);
    expect(first.rises[1].href).toBe("/admin/enrichment?fair=s-e1");

    const second = diffAdminToday({
      items: items({ drafts: { state: "ok", count: 6, byFair: [fair("e1", "새해준비상점", 5), fair("e2", "서울디자인페스티벌", 1)] }, brandLinks: { state: "ok", count: 1 } }),
      issues: [],
      state: first.next,
      now: NOW,
    });
    expect(second.rises.map((r) => [r.unit, r.count, r.delta])).toEqual([["drafts:e1", 5, 2]]);
    expect(second.next.counts).toMatchObject({ "drafts:e1": 5, "drafts:e2": 1, brandLinks: 1 });
  });

  it("못 읽은 칸은 0으로 보지 않고 지난 숫자를 지킨다", () => {
    const state = { ...EMPTY_BEAVER_STATE, counts: { "verify:e1": 4, contacts: 2 } };
    const d = diffAdminToday({ items: items({ verify: { state: "unavailable", reason: "읽지 못했어요" } }), issues: [], state, now: NOW });
    expect(d.rises).toEqual([]);
    expect(d.next.counts["verify:e1"]).toBe(4);
    // contacts는 읽었고 0이 됐다. 줄어든 것은 알리지 않고 0으로 적는다.
    expect(d.next.counts.contacts).toBe(0);
  });

  it("오류 칸 숫자는 빼고 오류 묶음으로 알린다. 아티클은 skip하면 뺀다", () => {
    const d = diffAdminToday({
      items: items({ errors: { state: "ok", count: 3 }, articles: { state: "ok", count: 2 } }),
      issues: [group("a", "2026-12-02T04:00:00Z")],
      state: EMPTY_BEAVER_STATE,
      now: NOW,
      skip: ["articles"],
    });
    expect(d.rises).toEqual([]);
    expect(d.issues).toHaveLength(1);
  });

  it("오류는 처음 본 묶음과 더 늦게 다시 난 묶음만", () => {
    const state = { ...EMPTY_BEAVER_STATE, issues: { a: "2026-12-02T04:00:00Z", b: "2026-12-02T03:00:00Z", gone: "2026-11-01T00:00:00Z" } };
    const d = diffAdminToday({
      items: items({}),
      issues: [group("a", "2026-12-02T04:00:00Z"), group("b", "2026-12-02T04:30:00Z", 4), group("c", "2026-12-02T04:40:00Z")],
      state,
      now: NOW,
    });
    expect(d.issues.map((i) => [i.message, i.again])).toEqual([
      ["오류 b", true],
      ["오류 c", false],
    ]);
    // 30일 창을 벗어난 묶음은 상태에서 빠진다.
    expect(Object.keys(d.next.issues)).toEqual(["a", "b", "c"]);
  });
});

describe("점검비버 문장", () => {
  it("첫 줄은 무엇이 몇 건, 항목 한 줄씩, 끝은 할 일 하나", () => {
    const text = formatBeaverReport(
      {
        rises: [{ unit: "drafts:e1", label: "초안 검수 대기", fairName: "새해준비상점", count: 5, delta: 2, href: "/admin/enrichment?fair=s-e1" }],
        issues: [{ component: "지도", path: "/exhibitions/a/map", message: "Cannot <read>", count: 3, again: true }],
      },
      "https://roam.ai.kr/",
    )!;
    expect(text.split("\n")).toEqual([
      "*어드민 할 일 1건 늘었어요, 새 오류 1건*",
      "- <https://roam.ai.kr/admin/enrichment?fair=s-e1|초안 검수 대기>, 새해준비상점: 5건(2건 늘어남)",
      "- 오류 [지도] /exhibitions/a/map: Cannot &lt;read&gt; (30일 3건, 다시 났어요)",
      "할 일: <https://roam.ai.kr/admin|어드민 홈>에서 늘어난 줄부터 처리해 주세요.",
    ]);
    expect(text).not.toMatch(/[·!]/);
  });

  it("오류만 있으면 오류 로그로 보내고, 아무것도 없으면 보내지 않는다", () => {
    const only = formatBeaverReport({ rises: [], issues: [{ component: "기타", message: "x", count: 1, again: false }] }, "https://roam.ai.kr")!;
    expect(only.split("\n")[0]).toBe("*어드민 새 오류 1건*");
    expect(only).toContain("경로 없음");
    expect(only.split("\n").at(-1)).toBe("할 일: <https://roam.ai.kr/admin/errors|오류 로그>에서 새 오류부터 봐 주세요.");
    expect(formatBeaverReport({ rises: [], issues: [] }, "https://roam.ai.kr")).toBeNull();
  });

  it("줄이 많으면 접는다", () => {
    const many = Array.from({ length: BEAVER_MAX_LINES + 3 }, (_, i) => ({ component: "기타", message: `m${i}`, count: 1, again: false }));
    const text = formatBeaverReport({ rises: [], issues: many }, "https://roam.ai.kr")!;
    expect(text).toContain("- 외 3건");
    expect(text.split("\n")).toHaveLength(1 + BEAVER_MAX_LINES + 1 + 1);
  });
});

describe("상태와 아티클", () => {
  it("모양이 다른 상태 파일은 빈 상태로 본다", () => {
    expect(parseBeaverState({ version: 2 })).toEqual(EMPTY_BEAVER_STATE);
    expect(parseBeaverState(null)).toEqual(EMPTY_BEAVER_STATE);
    expect(parseBeaverState({ version: 1, lastCheckedAt: NOW, counts: { a: 1 }, issues: {}, articleIds: ["x", 3] }).articleIds).toEqual(["x"]);
  });

  it("안 올린 초안이 있을 때만 보내고, 지금 draft인 id만 남긴다", () => {
    const state = { ...EMPTY_BEAVER_STATE, articleIds: ["a1", "a0"] };
    expect(articlesToSend(["a1"], state)).toEqual({ send: false, articleIds: ["a1"] });
    expect(articlesToSend(["a2", "a1"], state)).toEqual({ send: true, articleIds: ["a2", "a1"] });
    expect(articlesToSend([], state)).toEqual({ send: false, articleIds: [] });
  });
});
