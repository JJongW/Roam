import { describe, expect, it } from "vitest";
import { parseRoadmap, splitRow, staleStatusHint, statusCounts } from "./roadmap";
import { roadmapViewOf } from "./dev-progress-load";
import { githubClient } from "./dev-progress-github";
import type { GhPr } from "./dev-progress";

const MD = `# Roam 개발 로드맵

_갱신: 2026-12-09_ 헤더가 고쳐요.

## 개발 흐름

| 순서 | 단계 | 누가 | 하는 일 | 끝 기준 | 사람 문 |
|---|---|---|---|---|---|
| 1 | 인터뷰 | 헤더 | PRD를 정해요 | 항목이 Plan에 있음 | Ted 결정 |
| 2 | 개발 | 개발 에이전트 | PR을 열어요 | PR 열림 | 없음 |

## 로드맵

| 시기 | 영역 | 항목 | 상태 | PR | 근거 |
|---|---|---|---|---|---|
| 지금 | admin | 개발 진행 로드맵 | 개발 중 | #311 | 인터뷰 18 |
| 다음 | iOS | 알림함 | 결정 대기 | iOS #258, design #12 | 인터뷰 9 |
| 끝남 | 서버 | 브랜드 알림 | 끝남 | #200 | |
| 지금 | 운영 | 0093 적용 | Ted 적용 대기 | | 마이그레이션 |
`;

describe("로드맵 파일 읽기", () => {
  it("개발 흐름과 로드맵 표를 읽어요", () => {
    const r = parseRoadmap(MD);
    expect(r.updated).toBe("2026-12-09");
    expect(r.warnings).toEqual([]);
    expect(r.flow).toHaveLength(2);
    expect(r.flow![0]).toMatchObject({ order: "1", step: "인터뷰", who: "헤더", humanGate: "Ted 결정" });
    expect(r.flow![1].humanGate).toBeNull();
    expect(r.rows).toHaveLength(4);
    expect(r.rows![0]).toMatchObject({ periodKnown: "지금", areaKnown: "admin", statusKnown: "개발 중", prs: [{ repo: "roam", number: 311 }] });
    expect(r.rows![1].prs).toEqual([
      { repo: "ios", number: 258 },
      { repo: "design", number: 12 },
    ]);
    const c = statusCounts(r.rows!);
    expect(c["Ted 적용 대기"]).toBe(1);
    expect(c["결정 대기"]).toBe(1);
  });

  it("표가 없으면 null과 경고", () => {
    const r = parseRoadmap("# Roam 개발 로드맵\n\n## 개발 흐름\n\n글만 있어요.\n\n## 다른 것\n| a |\n|---|\n");
    expect(r.flow).toBeNull();
    expect(r.rows).toBeNull();
    expect(r.warnings).toHaveLength(2);
    expect(r.updated).toBeNull();
  });

  it("모르는 값은 줄을 두고 경고해요", () => {
    const r = parseRoadmap(`## 로드맵\n\n| 시기 | 영역 | 항목 | 상태 | PR | 근거 |\n|---|---|---|---|---|---|\n| 곧 | 앱 | 무엇 | 하는 중 | 어딘가 | |\n`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows![0]).toMatchObject({ period: "곧", periodKnown: null, area: "앱", areaKnown: null, status: "하는 중", statusKnown: null });
    expect(r.warnings.filter((w) => w.includes('"무엇"'))).toHaveLength(4);
    expect(statusCounts(r.rows!)["개발 중"]).toBe(0);
  });

  it("칸이 더 있거나 순서가 바뀌어도 이름으로 읽어요", () => {
    const r = parseRoadmap(`## 로드맵\n| 항목 | 메모 | 상태 | 시기 | 영역 | PR | 근거 |\n|---|---|---|---|---|---|---|\n| 가 | 덧붙임 | 검증 중 | 다음 | 웹 | #5 | 근거 |\n`);
    expect(r.rows![0]).toMatchObject({ item: "가", statusKnown: "검증 중", periodKnown: "다음", areaKnown: "웹", basis: "근거" });
    expect(r.warnings.filter((w) => w.includes("로드맵"))).toEqual([]);
  });

  it("\\|는 칸 나눔이 아니에요", () => {
    expect(splitRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
    expect(splitRow("| a | |")).toEqual(["a", ""]);
    const r = parseRoadmap(`## 로드맵\n| 시기 | 영역 | 항목 | 상태 | PR | 근거 |\n|---|---|---|---|---|---|\n| 지금 | 웹 | A \\| B 비교 | 개발 중 | #1 | x |\n`);
    expect(r.rows![0].item).toBe("A | B 비교");
    expect(r.rows![0].basis).toBe("x");
  });
});

describe("표 갱신 힌트", () => {
  it("개발 중인데 PR이 다 머지됐을 때만", () => {
    expect(staleStatusHint("개발 중", [{ state: "merged" }, { state: "merged" }])).toContain("표 갱신");
    expect(staleStatusHint("개발 중", [{ state: "merged" }, { state: "open" }])).toBeNull();
    expect(staleStatusHint("개발 중", [])).toBeNull();
    expect(staleStatusHint("끝남", [{ state: "merged" }])).toBeNull();
  });
});

describe("로드맵 화면 값", () => {
  const pr = (number: number, state: GhPr["state"]): GhPr => ({
    repo: "roam", number, title: `t${number}`, url: `u${number}`, state, createdAt: "2026-12-01T00:00:00Z", mergedAt: state === "merged" ? "2026-12-02T00:00:00Z" : null, body: "",
  });
  it("파일이 없으면 missing, 다른 실패는 이유", () => {
    expect(roadmapViewOf({ ok: false, reason: "x", notFound: true }, [])).toEqual({ state: "missing" });
    expect(roadmapViewOf({ ok: false, reason: "토큰에 권한이 없어요: Contents" }, [])).toEqual({ state: "error", reason: "토큰에 권한이 없어요: Contents" });
  });
  it("PR 상태를 이미 읽은 목록에 맞추고 없는 것은 못 읽음", () => {
    const v = roadmapViewOf({ ok: true, data: MD }, [pr(311, "merged")]);
    if (v.state !== "ok") throw new Error("ok여야 해요");
    expect(v.rows![0].links[0].state).toBe("merged");
    expect(v.rows![0].hint).toBe("PR은 머지됨, 표 갱신 필요");
    expect(v.rows![1].links.map((l) => l.state)).toEqual(["unread", "unread"]);
    expect(v.rows![1].links[0].url).toBe("https://github.com/JJongW/Roam-ios/pull/258");
  });
  it("GitHub 404에서 레포가 읽히면 notFound", async () => {
    const fetchImpl = (async (url: string) =>
      new Response(url.endsWith("Roam-design") ? "{}" : "nf", { status: url.endsWith("Roam-design") ? 200 : 404 })) as unknown as typeof fetch;
    const r = await githubClient({ GITHUB_READ_TOKEN: "t" }, fetchImpl).get<string>("design", "/contents/docs/product/roadmap.md?ref=master", "Contents", { raw: true });
    expect(r).toMatchObject({ ok: false, notFound: true });
    const denied = (async () => new Response("nf", { status: 404 })) as unknown as typeof fetch;
    const r2 = await githubClient({ GITHUB_READ_TOKEN: "t" }, denied).get<string>("design", "/contents/x.md", "Contents");
    expect(r2).toEqual({ ok: false, reason: "토큰에 권한이 없어요: Contents" });
  });
});
