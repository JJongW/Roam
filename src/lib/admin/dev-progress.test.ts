import { describe, expect, it } from "vitest";
import {
  buildItemRows,
  doneCumulative,
  interviewsOf,
  itemKey,
  lastDays,
  longOpen,
  mergesByDay,
  parsePlanItems,
  parsePrdLine,
  parsePrRefs,
  parseTedTodos,
  prdLineMatches,
  unlinkedMerged,
  workerLagOf,
  type GhPr,
} from "./dev-progress";
import { devWarningsOf, MIGRATION_PROBES } from "./dev-progress-load";
import { readBranchChecks, reasonOf, type GhClient } from "./dev-progress-github";

const PLAN = `# Plan

## 진행 단계
| a | b |
|---|---|

## PRD 항목별 진행 (2026-12-08부터)

설명 문단.

| PRD 근거 | 항목 | 상태 | PR | 남은 것 |
|---|---|---|---|---|
| 인터뷰 4, 8, 14 | 지표 AI 분석 문장(근거 숫자 필수) | 세부 정함, 개발 전 | | 화면은 "분석(준비 중)" |
| 인터뷰 9 | 앱 안 의견 보내기 셋(설정, 로미 시트, 회고 끝) | 머지 | #290, iOS #258(dev) | 다음 TestFlight |
| 12-08 Ted, 인터뷰 15 | 관리자 개발 진행 화면 B(PRD 항목 표) | 인터뷰 중 | | 토큰 권한 셋 더 켜기 |
| 인터뷰 12, #285 | 기획과 결정 위 "결정으로 넘어온 것" | 빈 칸만 있음 | #285 | 표 설계 필요 |
| 인터뷰 15 | 날짜별 지표는 선 그래프(지표, 인스타 성과, 개발 진행) | 세부 인터뷰 중 | | |

## 진행
| 날짜 | 무엇 |
`;

const pr = (o: Partial<GhPr> & Pick<GhPr, "number">): GhPr => ({
  repo: "roam",
  title: `PR ${o.number}`,
  url: `https://github.com/JJongW/Roam/pull/${o.number}`,
  state: "merged",
  createdAt: "2026-12-01T00:00:00Z",
  mergedAt: "2026-12-07T03:00:00Z",
  body: "",
  ...o,
});

describe("Plan 표 읽기", () => {
  it("PRD 항목별 진행 표만 읽고 근거, PR 칸을 나눈다", () => {
    const items = parsePlanItems(PLAN)!;
    expect(items.map((i) => i.label)).toHaveLength(5);
    expect(items[0].interviews).toEqual([4, 8, 14]);
    expect(items[1].planPrs).toEqual([
      { repo: "roam", number: 290 },
      { repo: "ios", number: 258 },
    ]);
    expect(items[2].interviews).toEqual([15]);
    expect(items[3].interviews).toEqual([12]);
    expect(items[0].key).toBe(itemKey("지표 AI 분석 문장(근거 숫자 필수)"));
  });

  it("표가 없으면 null(빈 목록과 구분)", () => {
    expect(parsePlanItems("# 없음\n\n| a |\n|---|")).toBeNull();
  });

  it("열쇠는 띄어쓰기와 대소문자에 흔들리지 않는다", () => {
    expect(itemKey("화면 B")).toBe(itemKey("화면b"));
  });

  it("인터뷰 번호와 PR 번호", () => {
    expect(interviewsOf("인터뷰 9, 13")).toEqual([9, 13]);
    expect(parsePrRefs("Roam-design #47, design #48")).toEqual([
      { repo: "design", number: 47 },
      { repo: "design", number: 48 },
    ]);
  });
});

describe("PR 첫 줄 잇기", () => {
  // Roam-design Plan "PRD 항목별 진행"의 지금 항목 글(12-08 저녁)
  const PLAN_NOW = parsePlanItems(`## PRD 항목별 진행
| PRD 근거 | 항목 | 상태 | PR | 남은 것 |
|---|---|---|---|---|
| 인터뷰 4, 8, 14 | 지표 AI 분석 문장(근거 숫자 필수, 숫자에 없는 말 막기, 행사 끝난 뒤 한 번, 표본 적으면 판단 보류) | 개발 중 | | |
| 인터뷰 8, 14 | 나빠짐 기준(지도 열기 실패 5%, 하트 비율 직전 행사 대비 30% 낮음, 이벤트 2시간 끊김) → 홈 경고 줄, 지표부엉이 슬랙 바로 | 개발 중 | | |
| 인터뷰 10 | 회차 기록에 윤문, 문구 검사, 브랜드 검토, 드라이런, 허락 문 결과 남기기 | 개발 중 | | |
| 인터뷰 10 | 게시 승인 때 카드 장과 캡션 전문 보기 | 머지 | #289 | |
| 인터뷰 13 | 역할 표로 실제 화면 막기 | 개발 중 | | |
| 인터뷰 13 | 승인 필수(REQUIRE_APPROVAL), 티켓과 굿즈 상품, Aside 계정 나누기 | Ted 미정 | | |
| 12-08 Ted, 인터뷰 15 | 관리자 개발 진행 화면 B(PRD 항목 표) | 개발 중 | | |
| 인터뷰 15 | 날짜별 지표는 선 그래프(지표, 인스타 성과, 개발 진행) | 개발 중 | | |
`)!;
  const linked = (firstLine: string) => PLAN_NOW.filter((i) => prdLineMatches(parsePrdLine(firstLine)!, i)).map((i) => i.label.slice(0, 8));

  it("\"/\"로 나눈 조각마다 인터뷰 하나와 항목", () => {
    expect(parsePrdLine("PRD: 인터뷰 10 회차 기록에 검사 결과 남기기 / 인터뷰 15 인스타 선 그래프\n본문")).toEqual([
      { interview: 10, parts: ["회차 기록에 검사 결과 남기기"] },
      { interview: 15, parts: ["인스타 선 그래프"] },
    ]);
    expect(parsePrdLine("## 만든 것\nPRD: 인터뷰 15 x")).toBeNull();
    expect(parsePrdLine(null)).toBeNull();
  });

  it("#293: 회차 기록과 선 그래프", () => {
    expect(linked("PRD: 인터뷰 10 회차 기록에 검사 결과 남기기 / 인터뷰 15 인스타 선 그래프")).toEqual(["회차 기록에 윤", "날짜별 지표는 "]);
  });

  it("#294: 역할 표로 화면 막기", () => {
    expect(linked("PRD: 인터뷰 13 역할 표로 실제 화면 막기")).toEqual(["역할 표로 실제"]);
  });

  it("#296: 분석 문장과 선 그래프. \"나빠짐 알림\"은 항목 글에 맞는 낱말이 하나뿐이라 잇지 않는다", () => {
    expect(linked("PRD: 인터뷰 14 지표 분석 문장, 나빠짐 알림 / 인터뷰 15 지표 선 그래프")).toEqual(["지표 AI 분석", "날짜별 지표는 "]);
  });

  it("이 PR(#295) 첫 줄", () => {
    expect(linked("PRD: 인터뷰 15 개발 진행 화면 B, 개발 그래프")).toEqual(["관리자 개발 진", "날짜별 지표는 "]);
  });

  it("낱말 하나(\"화면\")나 다른 인터뷰 번호로는 잇지 않는다", () => {
    expect(linked("PRD: 인터뷰 13 화면")).toEqual([]);
    expect(linked("PRD: 인터뷰 9 역할 표로 실제 화면 막기")).toEqual([]);
  });
});

describe("Ted 할 일", () => {
  it("Ted가 할 일 칸의 줄만, 체크한 줄은 뺀다", () => {
    const body = "PRD: x\n## 만든 것\n- a\n## Ted가 할 일\n- 0093 적용\n- [x] 끝난 것\n1. 토큰 권한 켜기\n## 끝\n- b";
    expect(parseTedTodos(body)).toEqual(["0093 적용", "토큰 권한 켜기"]);
    expect(parseTedTodos("## 만든 것\n- a")).toEqual([]);
  });
});

describe("항목 표", () => {
  const items = parsePlanItems(PLAN)!;
  const prs = [
    pr({ number: 290 }),
    pr({ repo: "ios", number: 258, mergedAt: "2026-12-08T01:00:00Z" }),
    pr({ number: 285, mergedAt: "2026-12-06T00:00:00Z" }),
    pr({ number: 293, state: "open", mergedAt: null, body: "PRD: 인터뷰 15 개발 진행 화면 B, 개발 그래프\n## Ted가 할 일\n- 0093 적용" }),
    pr({ number: 292, mergedAt: "2026-12-08T05:00:00Z" }),
  ];

  it("PR 없는 항목이 맨 위, 미룸은 그다음 회색, 열림, 머지 순", () => {
    const rows = buildItemRows({ items, prs, deferrals: new Map(), reviews: new Map() });
    expect(rows.map((r) => r.state)).toEqual(["none", "open", "open", "merged", "merged"]);
    expect(rows[0].item.label).toContain("AI 분석");
    expect(rows[1].tedTodos).toEqual(["0093 적용"]);
    const deferred = buildItemRows({
      items,
      prs: prs.filter((p) => p.number !== 293),
      deferrals: new Map([[items[0].key, { by: "ted@x", at: "2026-12-08T00:00:00Z" }]]),
      reviews: new Map(),
    });
    expect(deferred.map((r) => r.state)).toEqual(["none", "none", "deferred", "merged", "merged"]);
  });

  it("머지 시각은 이어진 PR 가운데 마지막, 열린 PR이 있으면 끝나지 않음", () => {
    const rows = buildItemRows({ items, prs, deferrals: new Map(), reviews: new Map() });
    const voc = rows.find((r) => r.item.label.startsWith("앱 안"))!;
    expect(voc.doneAt).toBe("2026-12-08T01:00:00Z");
    expect(rows.find((r) => r.item.label.startsWith("관리자 개발"))!.doneAt).toBeNull();
  });

  it("Plan 표 PR을 못 읽으면 PR 없음이 아니라 못 읽음", () => {
    const rows = buildItemRows({ items, prs: [], deferrals: new Map(), reviews: new Map() });
    expect(rows.find((r) => r.item.label.startsWith("앱 안"))!.state).toBe("unread");
  });

  it("리뷰 수를 붙인다", () => {
    const rows = buildItemRows({ items, prs, deferrals: new Map(), reviews: new Map([["roam#285", { count: 2, lastReason: "고칠 것 1" }]]) });
    expect(rows.find((r) => r.item.label.startsWith("기획과"))!.reviews).toEqual([{ pr: { repo: "roam", number: 285 }, info: { count: 2, lastReason: "고칠 것 1" } }]);
  });

  it("안 이어진 최근 머지와 오래 열린 PR", () => {
    const rows = buildItemRows({ items, prs, deferrals: new Map(), reviews: new Map() });
    expect(unlinkedMerged(prs, rows, "2026-12-01T00:00:00Z").map((p) => p.number)).toEqual([292]);
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(longOpen(prs, now).map((p) => [p.number, p.days])).toEqual([[293, 7]]);
    expect(longOpen(prs, Date.parse("2026-12-07T12:00:00Z"))).toEqual([]);
  });

  it("그래프: 날짜별 머지(KST)와 끝남 누적", () => {
    const dates = lastDays(Date.parse("2026-12-08T12:00:00Z"), 3);
    expect(dates).toEqual(["2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(mergesByDay(prs, dates).map((p) => p.value)).toEqual([1, 1, 2]);
    const rows = buildItemRows({ items, prs, deferrals: new Map(), reviews: new Map() });
    expect(doneCumulative(rows, dates).map((p) => p.value)).toEqual([1, 1, 2]);
  });
});

describe("실행본 뒤처짐", () => {
  const cmp = (files: string[], aheadBy = 3) => ({ status: "ahead", aheadBy, commits: [], files: files.map((filename) => ({ filename })) });
  it("worker/가 바뀐 머지가 있을 때만 노란 줄", () => {
    expect(workerLagOf("abc", cmp(["docs/a.md"]), []).state).toBe("behind-docs");
    expect(workerLagOf("abc", cmp(["worker/sweep.ts"]), [291])).toEqual({ state: "behind-worker", commit: "abc", aheadBy: 3, prs: [291] });
    expect(workerLagOf("abc", cmp([], 0), []).state).toBe("current");
    expect(workerLagOf("abc", cmp(Array.from({ length: 300 }, (_, i) => `src/${i}.ts`)), []).state).toBe("unknown");
  });

  it("홈 경고 줄: 배포 실패, 실행본, 마이그레이션", () => {
    const w = devWarningsOf({
      deploy: { ok: true, data: { sha: "7c9be8f9aaaa", createdAt: "", state: "failure", url: null } },
      worker: { state: "behind-worker", commit: "abc", aheadBy: 24, prs: [291] },
      missing: [MIGRATION_PROBES.find((m) => m.no === "0093")!],
    });
    expect(w.map((x) => x.key)).toEqual(["deploy", "worker", "migration:0093"]);
    expect(w[1].text).toContain("#291");
    expect(w[2].text).toBe("마이그레이션 0093 적용 전이라 개발 진행의 미룸, 실행본 커밋, TestFlight 기록이 비어요");
    expect(devWarningsOf({ deploy: { ok: false, reason: "x" }, worker: { state: "behind-docs", commit: "a", aheadBy: 2 }, missing: [] })).toEqual([]);
  });
});

describe("GitHub 읽기 이유", () => {
  it("모자란 권한 이름을 적는다", () => {
    expect(reasonOf(403, "roam", "Deployments", true, "4999")).toBe("토큰에 권한이 없어요: Deployments");
    expect(reasonOf(404, "ios", "Pull requests", true, null)).toBe("토큰에 권한이 없어요: Pull requests");
    expect(reasonOf(404, "ios", "Pull requests", false, null)).toContain("GITHUB_READ_TOKEN");
    expect(reasonOf(403, "roam", "Contents", true, "0")).toContain("한도");
    // 레포는 읽히는데 404면 파일이 없는 것
    expect(
      reasonOf(404, "design", "Contents", true, null, { path: "/contents/docs/product/a%20b.md?ref=master", repoReadable: true }),
    ).toBe("파일이 master에 없어요: docs/product/a b.md");
    expect(reasonOf(404, "design", "Contents", true, null, { path: "/contents/x.md", repoReadable: false })).toBe("토큰에 권한이 없어요: Contents");
  });

  it("검사: 실패만 모으고 못 읽은 쪽은 이유로", async () => {
    const gh: GhClient = {
      async get<T>(_repo: string, path: string) {
        if (path.includes("/status")) return { ok: true, data: { statuses: [{ state: "failure", context: "Vercel", target_url: "u" }, { state: "success", context: "x", target_url: null }] } as T };
        return { ok: false, reason: "토큰에 권한이 없어요: Checks" };
      },
    } as GhClient;
    const r = await readBranchChecks(gh, "ios");
    expect(r.failures).toEqual([{ repo: "ios", name: "Vercel", url: "u" }]);
    expect(r.reasons).toEqual(["검사(check run): 토큰에 권한이 없어요: Checks"]);
  });
});

describe("홈 경고 줄의 개발 항목", () => {
  it("승인자가 아니면 비운다", async () => {
    const { loadHomeDevWarnings } = await import("./dev-progress-load");
    // 승인자가 아니면 저장소도 GitHub도 부르지 않는다(빈 저장소로 충분).
    const repo = {} as import("@/lib/repositories/types").Repository;
    const fetchImpl = (async () => {
      throw new Error("불리면 안 돼요");
    }) as unknown as typeof fetch;
    expect(await loadHomeDevWarnings(repo, false, { env: { NODE_ENV: "production" }, fetchImpl })).toEqual([]);
  });
});
