import { describe, expect, it } from "vitest";
import {
  articlesItem,
  asideStallItem,
  cardNewsItem,
  closedText,
  contactsItem,
  countItem,
  countNote,
  dataIssuesItem,
  diskItem,
  errorsItem,
  mergeIssues,
  parseBeaverState,
  textHash,
  unapproved,
  ARTICLE_BUTTONS_MAX,
  EMPTY_BEAVER_STATE,
} from "./watch";
import type { PendingEpisode } from "./reads";

// 2026-12-22 14:02 KST
const NOW = Date.parse("2026-12-22T05:02:00Z");
const APP = "https://roam.ai.kr";
const H = 3_600_000;
const FAIRS = [{ id: "f1", slug: "hometabledeco-2026", name: "홈테이블데코페어 2026", startDate: "2026-12-18", endDate: "2026-12-21" }];

/** 사용자에게 닿는 글 공통 검사: 가운뎃점, "전시", 이모지 없음. */
function clean(s: string) {
  expect(s).not.toMatch(/·/);
  expect(s).not.toMatch(/전시/);
  expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
}

describe("상태 파일", () => {
  it("1차 전(version 1) 파일은 빈 상태로 읽는다", () => {
    expect(parseBeaverState({ version: 1, counts: {}, issues: {}, articleIds: [] })).toEqual(EMPTY_BEAVER_STATE);
    expect(parseBeaverState(null)).toEqual(EMPTY_BEAVER_STATE);
  });

  it("version 2는 그대로 읽는다", () => {
    const s = { ...EMPTY_BEAVER_STATE, items: { articles: { count: 2, hash: "x" } }, soon: ["a@b"], notes: 3 };
    expect(parseBeaverState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("빈 상태는 부를 때마다 새 객체라 한 회차가 고쳐도 다음 회차에 새지 않는다", () => {
    const a = parseBeaverState(null);
    a.items.articles = { count: 1, hash: "h" };
    expect(parseBeaverState(null).items).toEqual({});
  });

  it("본문 지문은 같은 글에 같고 다른 글에 다르다", () => {
    expect(textHash("a", [{ x: 1 }])).toBe(textHash("a", [{ x: 1 }]));
    expect(textHash("a")).not.toBe(textHash("b"));
  });
});

describe("숫자 이력 줄", () => {
  it("처음이거나 같으면 줄이 없다", () => {
    expect(countNote(NOW, undefined, 3)).toBeNull();
    expect(countNote(NOW, 3, 3)).toBeNull();
  });
  it("바뀌면 시각과 차이를 쓴다", () => {
    expect(countNote(NOW, 2, 3)).toBe("14:02 3건이 됐어요(+1)");
    expect(countNote(NOW, 3, 1)).toBe("14:02 1건이 됐어요(-2)");
  });
  it("해소 문구", () => {
    expect(closedText("브랜드 확인 대기", NOW)).toBe("브랜드 확인 대기: 해소됨(12월 22일 14:02)");
  });
});

describe("숫자 하나짜리 항목", () => {
  const base = { key: "brand-links" as const, label: "브랜드 확인 대기", href: "/admin/brands/links", appUrl: APP, nowMs: NOW };
  it("못 읽으면 건너뛴다(0으로 보지 않는다)", () => {
    expect(countItem({ ...base, count: null, prev: 4 }).state).toBe("skip");
  });
  it("0건이면 닫는다", () => {
    const p = countItem({ ...base, count: 0, prev: 2 });
    expect(p.state).toBe("closed");
    expect(p.text).toContain("해소됨");
  });
  it("있으면 숫자와 어드민 링크, 바뀌면 이력 줄", () => {
    const p = countItem({ ...base, count: 3, prev: 2 });
    expect(p.state).toBe("open");
    expect(p.text).toBe("*브랜드 확인 대기 3건*\n<https://roam.ai.kr/admin/brands/links|어드민에서 보기>");
    expect(p.note).toBe("14:02 3건이 됐어요(+1)");
    clean(p.text);
  });
});

describe("아티클 승인 대기", () => {
  const rows = [
    { id: "a1", title: "겨울 박람회 고르는 법", createdAt: new Date(NOW - 14 * H).toISOString() },
    { id: "a2", title: "두 번째 글", createdAt: new Date(NOW - 2 * H).toISOString() },
  ];
  it("아티클마다 [승인] [반려] 버튼을 단다. [확인했어요]는 없다", () => {
    const p = articlesItem({ drafts: { rows, total: 2 }, left: [], prev: undefined, appUrl: APP, nowMs: NOW });
    expect(p.state).toBe("open");
    expect(p.text.split("\n")[0]).toBe("*아티클 승인 대기 2건* 가장 오래된 것 14시간");
    const json = JSON.stringify(p.blocks);
    expect(json).toContain("article_approve");
    expect(json).not.toContain("slack_ack");
    expect(p.note).toBeNull();
    clean(p.text);
  });

  it("버튼은 상한까지만, 나머지는 외 N건", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, title: `글 ${i}`, createdAt: new Date(NOW - H).toISOString() }));
    const p = articlesItem({ drafts: { rows: many, total: 14 }, left: [], prev: 14, appUrl: APP, nowMs: NOW });
    const actions = (p.blocks as { type: string }[]).filter((b) => b.type === "actions");
    expect(actions).toHaveLength(ARTICLE_BUTTONS_MAX);
    expect(p.text).toContain("외 4건");
  });

  it("빠진 글은 결과와 [되돌리기]를 스레드에 남긴다", () => {
    const p = articlesItem({
      drafts: { rows: [rows[1]], total: 1 },
      left: [{ id: "a1", title: "겨울 박람회 고르는 법", status: "approved" }],
      prev: 2,
      appUrl: APP,
      nowMs: NOW,
    });
    expect(p.note).toBe("14:02 1건이 됐어요(-1). 빠진 글 1건");
    expect(p.extras).toHaveLength(1);
    expect(p.extras[0].text).toBe('"겨울 박람회 고르는 법" 승인됐어요');
    expect(JSON.stringify(p.extras[0].blocks)).toContain("article_undo");
  });

  it("0건이 되면 닫고, 마지막 결정의 [되돌리기]는 그대로 남긴다", () => {
    const p = articlesItem({ drafts: { rows: [], total: 0 }, left: [{ id: "a2", title: "두 번째 글", status: "rejected" }], prev: 1, appUrl: APP, nowMs: NOW });
    expect(p.state).toBe("closed");
    expect(p.extras[0].text).toContain("반려됐어요");
  });

  it("상태를 모르는 빠진 글(지워짐)은 스레드에 남기지 않는다", () => {
    const p = articlesItem({ drafts: { rows: [], total: 0 }, left: [{ id: "x", title: "x", status: null }], prev: 1, appUrl: APP, nowMs: NOW });
    expect(p.extras).toEqual([]);
  });
});

describe("카드뉴스 게시 승인 대기", () => {
  const ep = (over: Partial<PendingEpisode>): PendingEpisode => ({ id: "e7", exhibitionId: "f1", no: 7, title: "7편", plannedAt: new Date(NOW + 20 * H).toISOString(), status: "scheduled", ...over });

  it("승인한 시각이 지금 올릴 시각과 같은 편은 뺀다(시각이 바뀌면 다시 승인)", () => {
    const e = ep({});
    expect(unapproved([e], [{ episodeId: "e7", plannedAt: e.plannedAt }])).toEqual([]);
    expect(unapproved([e], [{ episodeId: "e7", plannedAt: new Date(NOW).toISOString() }])).toHaveLength(1);
  });

  it("새 콘텐츠라 승인 버튼 없이 미리보기 링크만", () => {
    const r = cardNewsItem({ episodes: [ep({})], fairs: FAIRS, prev: undefined, soon: [], late: [], appUrl: APP, nowMs: NOW });
    expect(r.plan.state).toBe("open");
    expect(r.plan.blocks).toBeUndefined();
    expect(r.plan.text).toContain("1. 홈테이블데코페어 7편, 게시 12월 23일 10:02");
    expect(r.plan.text).toContain("<https://roam.ai.kr/admin/content|미리보기>");
    expect(r.plan.extras).toEqual([]);
    clean(r.plan.text);
  });

  it("게시 6시간 전까지 승인이 없으면 담당을 부르며 한 번 다시 알린다", () => {
    const e = ep({ plannedAt: new Date(NOW + 5 * H).toISOString() });
    const r = cardNewsItem({ episodes: [e], fairs: FAIRS, prev: 1, soon: [], late: [], appUrl: APP, nowMs: NOW });
    expect(r.plan.extras).toHaveLength(1);
    expect(r.plan.extras[0].mention).toBe("beaver.publish-soon");
    expect(r.plan.extras[0].text).toContain("게시 6시간 전인데 아직 승인 전이에요");
    // 다음 회차에는 같은 편을 다시 부르지 않는다.
    const again = cardNewsItem({ episodes: [e], fairs: FAIRS, prev: 1, soon: r.soon, late: r.late, appUrl: APP, nowMs: NOW + 600_000 });
    expect(again.plan.extras).toEqual([]);
  });

  it("게시 시각이 지나면 한 번 더 부른다", () => {
    const e = ep({ plannedAt: new Date(NOW - H).toISOString() });
    const r = cardNewsItem({ episodes: [e], fairs: FAIRS, prev: 1, soon: [`e7@${e.plannedAt}`], late: [], appUrl: APP, nowMs: NOW });
    expect(r.plan.extras[0].text).toContain("게시 시각(12월 22일 13:02)이 지났는데");
    expect(r.plan.text).toContain("게시 시각 지남");
    expect(r.late).toEqual([`e7@${e.plannedAt}`]);
  });

  it("시각이 지난 지 48시간 넘은 편은 목록에서 뺀다", () => {
    const e = ep({ plannedAt: new Date(NOW - 49 * H).toISOString() });
    const r = cardNewsItem({ episodes: [e], fairs: FAIRS, prev: 1, soon: [], late: [], appUrl: APP, nowMs: NOW });
    expect(r.plan.state).toBe("closed");
  });

  it("못 읽으면 건너뛰고 기억은 그대로", () => {
    const r = cardNewsItem({ episodes: null, fairs: FAIRS, prev: 2, soon: ["x"], late: [], appUrl: APP, nowMs: NOW });
    expect(r.plan.state).toBe("skip");
    expect(r.soon).toEqual(["x"]);
  });
});

describe("오류 로그", () => {
  const at = (h: number) => new Date(NOW - h * H).toISOString();
  it("새 묶음과 다시 난 묶음을 가른다", () => {
    const first = mergeIssues({}, [{ path: "/a", message: "m", createdAt: at(5) }], NOW);
    expect(first.fresh).toEqual([{ path: "/a", message: "m", count: 1, last: at(5), again: false }]);
    const second = mergeIssues(first.groups, [{ path: "/a", message: "m", createdAt: at(1) }, { path: "/b", message: "n", createdAt: at(1) }], NOW);
    expect(second.fresh.map((f) => [f.path, f.again])).toEqual([
      ["/a", true],
      ["/b", false],
    ]);
    expect(second.groups["/a::m"].count).toBe(2);
  });

  it("30일 지난 묶음은 버린다", () => {
    const old = mergeIssues({ "/a::m": { path: "/a", message: "m", count: 3, last: at(31 * 24) } }, [], NOW);
    expect(old.groups).toEqual({});
  });

  it("처음 도는 날은 30일 치를 이력 줄로 쏟지 않는다", () => {
    const m = mergeIssues({}, [{ path: "/exhibitions/x/map", message: "boom", createdAt: at(2) }], NOW);
    const p = errorsItem({ groups: m.groups, fresh: m.fresh, prev: undefined, appUrl: APP, nowMs: NOW });
    expect(p.note).toBeNull();
    expect(p.text).toContain("*오류 로그 1묶음* 최근 30일");
    expect(p.text).toContain("[지도] /exhibitions/x/map: boom (1건)");
  });

  it("그 뒤로는 새로 난 묶음을 스레드에", () => {
    const m = mergeIssues({}, [{ path: "/a", message: "m", createdAt: at(1) }], NOW);
    const p = errorsItem({ groups: m.groups, fresh: m.fresh, prev: 0, appUrl: APP, nowMs: NOW });
    expect(p.note).toBe("14:02 새로 난 오류 1묶음\n[기타] /a: m");
  });
});

describe("데이터 이슈와 연락 대기", () => {
  it("행사별 줄과 합", () => {
    const p = dataIssuesItem({ byFair: [{ fair: FAIRS[0], count: 4 }, { fair: { ...FAIRS[0], id: "f2", name: "빈 행사" }, count: 0 }], prev: 3, appUrl: APP, nowMs: NOW });
    expect(p.text).toContain("*데이터 이슈 4건*");
    expect(p.text).not.toContain("빈 행사");
    expect(p.note).toBe("14:02 4건이 됐어요(+1)");
    clean(p.text);
  });

  it("연락 대기는 숫자만 고치고 이력 줄도 부르기도 없다(알림은 우편펭귄)", () => {
    const p = contactsItem({ count: 5, prev: 3, appUrl: APP, nowMs: NOW });
    expect(p.note).toBeNull();
    expect(p.daily).toBeUndefined();
    expect(p.extras).toEqual([]);
    expect(p.text).toContain("브랜드 연락 대기 5건");
  });
});

describe("Aside 감시", () => {
  const GB = 1024 ** 3;
  it("남은 공간이 기준보다 적으면 열고 하루 한 번 Ted를 부른다", () => {
    const p = diskItem({ freeBytes: 9.84 * GB, minGb: 15, prev: undefined, nowMs: NOW });
    expect(p.state).toBe("open");
    expect(p.text).toBe("*맥 저장 공간 부족* 남은 공간 9.8GB(기준 15GB)");
    expect(p.daily?.event).toBe("beaver.aside-watch");
    clean(p.daily!.line);
  });
  it("넉넉하면 닫는다", () => {
    expect(diskItem({ freeBytes: 40 * GB, minGb: 15, prev: 1, nowMs: NOW }).state).toBe("closed");
  });

  const dayStartMs = Date.parse("2026-12-22T08:00:00+09:00");
  const base = { fileLabel: "aside-today.md", staleMin: 180, prev: undefined, nowMs: NOW, kstHour: 14, dayStartMs };
  it("08시 전은 판단하지 않는다", () => {
    expect(asideStallItem({ ...base, mtimeMs: NOW - 10 * H, kstHour: 7 }).state).toBe("skip");
  });
  it("기준 안이면 닫힌 상태", () => {
    expect(asideStallItem({ ...base, mtimeMs: NOW - 30 * 60_000 }).state).toBe("closed");
  });
  it("아침에는 08시부터 센다(밤새 쉰 시간은 멈춤이 아니다)", () => {
    // 어제 23시 마지막 기록, 지금 10시 → 08시부터 2시간
    const p = asideStallItem({ ...base, mtimeMs: Date.parse("2026-12-21T23:00:00+09:00"), nowMs: Date.parse("2026-12-22T10:00:00+09:00"), kstHour: 10 });
    expect(p.state).toBe("closed");
  });
  it("기준을 넘으면 열고 부른다. 본문에는 지난 분을 넣지 않는다", () => {
    const p = asideStallItem({ ...base, mtimeMs: NOW - 4 * H });
    expect(p.state).toBe("open");
    expect(p.text).toBe("*Aside 멈춤 의심* 마지막 기록 10:02(기준 180분)");
    expect(p.daily?.line).toContain("240분째 그대로예요");
  });
  it("파일이 하나도 없으면 확인 불가로 연다", () => {
    const p = asideStallItem({ ...base, mtimeMs: null });
    expect(p.state).toBe("open");
    expect(p.text).toContain("확인 불가");
  });
});
