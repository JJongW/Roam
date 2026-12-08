// 회차 원고 → 편 읽기(PRD 인터뷰 10, 17). 원고 폴더 모양은 Roam-design docs/content/engine/runs를 줄여 옮겼다.
import { describe, expect, it } from "vitest";
import type { CardNewsEpisode } from "@/lib/types";
import { cardNewsFileSchema, type CardNewsFile } from "./schema";
import { planCardNewsSync } from "./sync";
import {
  applyCreateOnlyBrands,
  dropPastProposals,
  episodeNoFromSlug,
  guardAgainstCurrent,
  mergeWithDataFile,
  parsePlanTable,
  planDate,
  readRunEpisodes,
  toCardNewsFile,
  uncommittedSources,
  type RunFiles,
} from "./runs";

function fs(tree: Record<string, string>): RunFiles {
  const dirs = [...new Set(Object.keys(tree).map((p) => p.split("/")[0]))];
  return {
    dirs,
    list: (dir) => Object.keys(tree).filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/")).map((p) => p.slice(dir.length + 1)),
    read: (p) => tree[p] ?? null,
  };
}

const NEW_PLAN = `# 문구전 시리즈 다시 짜기 (12-03 제안)

_작성: 2026-12-03, 조사 에이전트. 상태: 제안._

| # | 날짜(제안) | 무엇 | 장 수 | 쓸 사진 |
|---|---|---|---|---|
| 01 | 12-08(월) | **이번 문구전은 어떤 페어인가**: 266곳 | 8~10 | 허락 사진 |
| 02 | 12-10(수) 19:30 | **작가 모음 1, 겨울 그림**: 구산 | 7 | 받은 사진 |
| 06 | 12-20(일) 이후, 조건부 | 다녀온 기록 | 7 | 직접 |
`;
const OLD_PLAN = `# 옛 계획\n\n_작성: 2026-11-03_\n\n| # | 게시 | 편 |\n|---|---|---|\n| 01 | 11.20 | 처음 가는 분께 |\n`;

const brief = (o: Record<string, unknown>) => JSON.stringify({ approved: false, cards: { count: 7 }, ...o });

describe("편성표 읽기", () => {
  it("번호, 굵은 제목, 날짜(시각 없으면 12:00 자리), 장 수(범위는 비움), 조건부", () => {
    const rows = parsePlanTable(NEW_PLAN);
    expect(rows.map((r) => r.no)).toEqual([1, 2, 6]);
    expect(rows[0]).toMatchObject({ title: "이번 문구전은 어떤 페어인가", plannedAt: "2026-12-08T12:00:00+09:00", tentative: true, slideCount: null });
    expect(rows[1]).toMatchObject({ plannedAt: "2026-12-10T19:30:00+09:00", tentative: false, slideCount: 7 });
    expect(rows[2]).toMatchObject({ title: "다녀온 기록", conditional: true });
  });

  it("홈테이블데코 모양(게시 제안, 편 칸, 06 조건부)", () => {
    const md = `_2026-12-03 초안_\n\n| # | 게시 제안 | 편 | 읽는 사람 |\n|---|---|---|---|\n| 01 | 12.07(일) | 행사 소개 "무엇이 있나" | 누구 |\n| 06 조건부 | 12.18(금) | 주말 안내 | 누구 |\n`;
    const rows = parsePlanTable(md);
    expect(rows.map((r) => [r.no, r.title, r.plannedAt, r.conditional])).toEqual([
      [1, '행사 소개 "무엇이 있나"', "2026-12-07T12:00:00+09:00", false],
      [6, "주말 안내", "2026-12-18T12:00:00+09:00", true],
    ]);
  });

  it("연도: 쓴 날보다 반년 넘게 앞선 달은 다음 해", () => {
    expect(planDate("01.05(월)", "2026-12-03")?.plannedAt).toBe("2027-01-05T12:00:00+09:00");
    expect(planDate("날짜 없음", "2026-12-03")).toBeNull();
  });

  it("편 번호는 박람회 slug 바로 뒤 두 자리", () => {
    expect(episodeNoFromSlug("moongu-2026-winter", "moongu-2026-winter-05-this-weekend")).toBe(5);
    expect(episodeNoFromSlug("moongu-2026-winter", "moongu-2026-winter")).toBeNull();
    expect(episodeNoFromSlug("newyear-store-2026", "newyear-store-2026-01-six-shops")).toBe(1);
  });
});

describe("원고 폴더 → 편", () => {
  const tree = {
    "moongu-2026-winter/plan.md": OLD_PLAN,
    "moongu-2026-winter/plan-1203.md": NEW_PLAN,
    "moongu-2026-winter-01-first-timer/brief.json": brief({ slug: "moongu-2026-winter-01-first-timer", series: "runs/moongu-2026-winter/plan.md", workingTitle: "옛 1편" }),
    "moongu-2026-winter-02-new/brief.json": brief({
      slug: "moongu-2026-winter-02-new",
      series: "runs/moongu-2026-winter/plan-1203.md",
      workingTitle: "작가 모음 1 원고",
      publishAt: "2026-12-10T19:00:00+09:00",
    }),
    "moongu-2026-winter-02-new/copy.json": JSON.stringify({ cards: [1, 2, 3, 4, 5, 6] }),
    "moongu-2026-winter-02-new/caption.txt": "캡션",
    "moongu-2026-winter-02-new/review.json": JSON.stringify({ verdict: "pass" }),
    "other-fair-01-x/brief.json": brief({ slug: "other-fair-01-x" }),
  };

  it("지금 편성표만 쓰고, 옛 편성표를 따르는 원고는 알리고 뺀다. 같은 번호는 원고가 이긴다", () => {
    const r = readRunEpisodes(fs(tree), "moongu-2026-winter");
    expect(r.plan).toBe("runs/moongu-2026-winter/plan-1203.md");
    expect(r.episodes.map((e) => [e.episode.no, e.origin])).toEqual([
      [1, "plan"],
      [2, "brief"],
      [6, "plan"],
    ]);
    expect(r.notes.some((n) => n.includes("01-first-timer") && n.includes("옛 편성표"))).toBe(true);
    const ep2 = r.episodes[1].episode;
    expect(ep2).toMatchObject({ title: "작가 모음 1 원고", status: "making", slideCount: 6, plannedAt: "2026-12-10T19:00:00+09:00" });
    expect(ep2.note).toContain("검토 pass");
  });

  it("박람회 폴더의 brief(새해 준비상점 모양)도 편 하나", () => {
    const r = readRunEpisodes(
      fs({ "newyear-store-2026/brief.json": brief({ slug: "newyear-store-2026-01-six-shops", series: "runs/newyear-store-2026 (seriesPlan)", workingTitle: "상점 여섯 곳" }) }),
      "newyear-store-2026",
    );
    expect(r.plan).toBeNull();
    expect(r.episodes.map((e) => [e.episode.no, e.episode.status, e.episode.slideCount])).toEqual([[1, "planning", 7]]);
  });

  it("읽은 편은 card-news.v1 검사를 지난다", () => {
    const r = readRunEpisodes(fs(tree), "moongu-2026-winter");
    expect(cardNewsFileSchema.safeParse(toCardNewsFile("moongu-2026-winter", "exh_m", r.episodes)).success).toBe(true);
  });
});

describe("data 파일과 DB에 맞추기", () => {
  const file: CardNewsFile = {
    version: "card-news.v1",
    exhibitionId: "exh_n",
    slug: "newyear-store-2026",
    episodes: [{ no: 1, title: "행사 소개", status: "posted", slideCount: 8 }],
  };

  it("data 파일에 있는 편은 파일이 이기고, 파일이 비운 칸만 원고로 채운다", () => {
    const run = [
      { episode: { no: 1, title: "원고 제목", status: "making" as const, slideCount: 9, plannedAt: "2026-11-08T20:00:00+09:00" }, origin: "brief" as const, source: "runs/x" },
      { episode: { no: 2, title: "새 편", status: "planning" as const }, origin: "plan" as const, source: "runs/y" },
    ];
    const merged = mergeWithDataFile(run, file);
    expect(merged[0]).toMatchObject({ origin: "file", episode: { title: "행사 소개", status: "posted", slideCount: 8 } });
    expect(merged[0].episode.plannedAt).toBeUndefined(); // 올린 편엔 올릴 시각을 채우지 않는다
    expect(merged[1].origin).toBe("plan");
  });

  const cur = (o: Partial<CardNewsEpisode>): CardNewsEpisode => ({
    id: `ep${o.no}`,
    exhibitionId: "exh_m",
    no: 1,
    title: "DB 제목",
    status: "planning",
    slideCount: null,
    plannedAt: null,
    postedAt: null,
    permalink: null,
    mediaId: null,
    exportDir: null,
    note: null,
    brands: [],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...o,
  });

  it("원고 편은 DB에 있는 칸을 덮거나 지우지 않고 빈 칸만 채운다(사람이 정한 시각, 장 수, 상태 그대로)", () => {
    const run = [1, 2, 3, 4].map((no) => ({
      episode: {
        no,
        title: "원고",
        status: "making" as const,
        slideCount: no === 4 ? null : 7,
        plannedAt: no === 4 ? null : "2026-12-10T12:00:00+09:00",
        plannedTentative: true,
        note: "원고 메모",
      },
      origin: "plan" as const,
      source: "runs/p",
    }));
    const current = [
      cur({ no: 1, status: "posted", slideCount: 8, note: "Ted 메모" }),
      cur({ no: 2, status: "held" }),
      cur({ no: 3, status: "planning" }),
      // Ted가 콘텐츠 보드에서 19:00으로 정하고 장 수도 적은 편. 원고에 값이 없어도(null) 지우지 않는다.
      cur({ no: 4, status: "scheduled", plannedAt: "2026-12-14T10:00:00Z", slideCount: 9 }),
    ];
    const g = guardAgainstCurrent(run, current);
    expect(g[0].episode).toEqual({ no: 1, title: "DB 제목", status: "posted", plannedAt: "2026-12-10T12:00:00+09:00", plannedTentative: true });
    expect(g[1].episode).toMatchObject({ no: 2, status: "held", slideCount: 7 });
    expect(g[2].episode).toMatchObject({ no: 3, title: "DB 제목", status: "planning", plannedAt: "2026-12-10T12:00:00+09:00", slideCount: 7, note: "원고 메모" });
    expect(g[3].episode).toEqual({ no: 4, title: "DB 제목", status: "scheduled", note: "원고 메모" });

    const plan = planCardNewsSync(toCardNewsFile("m", "exh_m", g), current, []);
    expect(plan.episodes[3].diffs.map((d) => d.field)).toEqual(["note"]);
    for (const e of plan.episodes) for (const d of e.diffs) expect(d.to, `${e.no} ${d.field}`).not.toBeNull();

    // 한 번 맞춘 뒤 다시 돌리면 바뀔 것이 없다(편 번호로 맞춘다).
    const applied: CardNewsEpisode[] = current.map((c, i) => {
      const { brands: _b, ...e } = g[i].episode;
      void _b;
      return { ...c, ...e };
    });
    const again = planCardNewsSync(toCardNewsFile("m", "exh_m", guardAgainstCurrent(run, applied)), applied, []);
    expect(again.episodes.every((e) => e.kind === "same")).toBe(true);
  });

  it("DB에 시각이 있으면 원고 시각이 달라도 그대로 둔다", () => {
    const run = [{ episode: { no: 1, title: "원고", status: "planning" as const, plannedAt: "2026-12-10T12:00:00+09:00", plannedTentative: true }, origin: "brief" as const, source: "runs/b" }];
    const g = guardAgainstCurrent(run, [cur({ no: 1, plannedAt: "2026-12-11T10:00:00Z" })]);
    expect("plannedAt" in g[0].episode || "plannedTentative" in g[0].episode).toBe(false);
  });

  it("data 파일 편엔 원고의 null을 채우지 않는다", () => {
    const run = [{ episode: { no: 1, title: "원고", status: "planning" as const, slideCount: null, plannedAt: null }, origin: "brief" as const, source: "runs/b" }];
    const merged = mergeWithDataFile(run, { ...file, episodes: [{ no: 1, title: "행사 소개", status: "making" }] });
    expect(merged[0].episode).toEqual({ no: 1, title: "행사 소개", status: "making" });
  });
});

describe("data 파일 편도 DB를 덮지 않는다(card-news:runs 경로만)", () => {
  const brand = (participantId: string, confirm: "confirmed" | "revision" | "sent") => ({ episodeId: "e", participantId, name: participantId, slideNo: null, confirm, note: null, updatedAt: "" });
  const dbEp = (o: Partial<CardNewsEpisode>): CardNewsEpisode => ({
    id: `e${o.no}`,
    exhibitionId: "exh_n",
    no: 1,
    title: "DB 제목",
    status: "posted",
    slideCount: 8,
    plannedAt: null,
    postedAt: "2026-11-30T11:03:00Z",
    permalink: null,
    mediaId: null,
    exportDir: null,
    note: "Ted 메모",
    brands: [],
    createdAt: "",
    updatedAt: "",
    ...o,
  });
  const fileEp = (o: Partial<CardNewsFile["episodes"][number]>) => ({ episode: { no: 1, title: "파일 제목", status: "brand_review" as const, ...o }, origin: "file" as const, source: "data/card-news/x.json" });

  it("상태는 앞으로만, 칸은 빈 칸만, 있는 브랜드 줄은 그대로 두고 없는 출전만 새로", () => {
    const current = [
      dbEp({ no: 1, brands: [brand("p1", "revision")] }),
      dbEp({ no: 2, status: "planning", postedAt: null, slideCount: null, note: null }),
      dbEp({ no: 3, status: "held", postedAt: null }),
    ];
    const eps = [
      fileEp({
        no: 1,
        status: "brand_review",
        slideCount: 10,
        permalink: "https://www.instagram.com/p/X/",
        note: null,
        brands: [
          { participantId: "p1", name: "p1", confirm: "confirmed" },
          { participantId: "p2", name: "p2", confirm: "confirmed" },
        ],
      }),
      fileEp({ no: 2, status: "scheduled", slideCount: 16, plannedAt: "2026-12-04T10:00:00+09:00", note: "파일 메모" }),
      fileEp({ no: 3, status: "ready" }),
    ];
    const g = guardAgainstCurrent(eps, current);
    expect(g[0].episode).toEqual({
      no: 1,
      title: "DB 제목",
      status: "posted",
      permalink: "https://www.instagram.com/p/X/",
      brands: [{ participantId: "p2", name: "p2", confirm: "confirmed" }],
    });
    expect(g[1].episode).toEqual({ no: 2, title: "DB 제목", status: "scheduled", slideCount: 16, plannedAt: "2026-12-04T10:00:00+09:00", note: "파일 메모" });
    expect(g[2].episode.status).toBe("held");

    const participants = [
      { id: "p1", displayName: "p1" },
      { id: "p2", displayName: "p2" },
    ];
    const plan = applyCreateOnlyBrands(planCardNewsSync(toCardNewsFile("x", "exh_n", g), current, participants));
    const ep1 = plan.episodes[0];
    expect(ep1.diffs.map((d) => d.field)).toEqual(["permalink"]);
    expect(ep1.brands.filter((b) => b.kind !== "same").map((b) => [b.participantId, b.kind])).toEqual([["p2", "create"]]);
  });

  it("이름으로 찾은 출전이 이미 있는 줄이어도 확인 값을 고치지 않는다", () => {
    const current = [dbEp({ no: 1, brands: [brand("p1", "revision")] })];
    const g = guardAgainstCurrent([fileEp({ no: 1, brands: [{ participantId: null, name: "가게", confirm: "confirmed" }] })], current);
    const plan = applyCreateOnlyBrands(planCardNewsSync(toCardNewsFile("x", "exh_n", g), current, [{ id: "p1", displayName: "가게" }]));
    expect(plan.episodes[0].brands.every((b) => b.kind === "same" && Object.keys(b.patch).length === 0)).toBe(true);
  });

  it("DB 시각이 시각 미정이면 정한 시각으로 채우고, 정한 시각은 덮지 않는다", () => {
    const tentative = [dbEp({ no: 1, status: "planning", postedAt: null, plannedAt: "2026-12-10T03:00:00Z", plannedTentative: true })];
    const g = guardAgainstCurrent([fileEp({ no: 1, status: "scheduled", plannedAt: "2026-12-10T19:00:00+09:00" })], tentative);
    expect(g[0].episode.plannedAt).toBe("2026-12-10T19:00:00+09:00");
    expect(planCardNewsSync(toCardNewsFile("x", "exh_n", g), tentative, []).episodes[0].patch).toMatchObject({ plannedTentative: false });
    const fixed = [dbEp({ no: 1, status: "scheduled", postedAt: null, plannedAt: "2026-12-10T10:00:00Z" })];
    expect(guardAgainstCurrent([fileEp({ no: 1, status: "scheduled", plannedAt: "2026-12-11T19:00:00+09:00" })], fixed)[0].episode).not.toHaveProperty("plannedAt");
  });
});

describe("시각 미정, 지난 제안, 커밋 안 된 원고", () => {
  it("편성표 날짜에 시각이 없으면 plannedTentative, 시각이 있으면 없음", () => {
    const r = readRunEpisodes(fs({ "f/plan.md": NEW_PLAN }), "f");
    expect(r.episodes.find((e) => e.episode.no === 1)?.episode.plannedTentative).toBe(true);
    expect(r.episodes.find((e) => e.episode.no === 2)?.episode).not.toHaveProperty("plannedTentative");
  });

  it("지난 날짜의 편성표 제안은 기본으로 빼고, 포함 옵션이면 남긴다. DB에 있는 편과 원고 brief는 빼지 않는다", () => {
    const mk = (no: number, origin: "plan" | "brief", plannedAt: string) => ({ episode: { no, title: "t", status: "planning" as const, plannedAt }, origin, source: "runs/x" });
    const eps = [mk(1, "plan", "2026-12-07T12:00:00+09:00"), mk(2, "plan", "2026-12-09T23:30:00+09:00"), mk(3, "brief", "2026-12-01T12:00:00+09:00"), mk(4, "plan", "2026-12-01T12:00:00+09:00")];
    const r = dropPastProposals(eps, [{ no: 4 }], "2026-12-09");
    expect(r.past.map((e) => e.episode.no)).toEqual([1]);
    expect(r.kept.map((e) => e.episode.no)).toEqual([2, 3, 4]);
    expect(dropPastProposals(eps, [{ no: 4 }], "2026-12-09", true).kept).toHaveLength(4);
  });

  it("data 파일이 시각을 정하면 DB의 시각 미정을 푼다", () => {
    const current: CardNewsEpisode[] = [
      { id: "e1", exhibitionId: "exh_m", no: 1, title: "t", status: "planning", slideCount: null, plannedAt: "2026-12-10T03:00:00Z", plannedTentative: true, postedAt: null, permalink: null, mediaId: null, exportDir: null, note: null, brands: [], createdAt: "", updatedAt: "" },
    ];
    const f: CardNewsFile = { version: "card-news.v1", exhibitionId: "exh_m", slug: "m", episodes: [{ no: 1, title: "t", status: "scheduled", plannedAt: "2026-12-10T19:00:00+09:00" }] };
    const plan = planCardNewsSync(f, current, []);
    expect(plan.episodes[0].patch).toMatchObject({ plannedAt: "2026-12-10T19:00:00+09:00", plannedTentative: false });
  });

  it("커밋 안 된 원고: 읽은 폴더 안 파일과 읽은 편성표만", () => {
    const porcelain = [
      " M docs/content/engine/runs/hometabledeco-2026/episode-plan-draft.md",
      "?? docs/content/engine/runs/moongu-2026-winter/plan-1203.md",
      " M docs/content/engine/runs/newyear-store-2026/copy.json",
      "?? docs/content/engine/runs/other/brief.json",
    ];
    const used = ["docs/content/engine/runs/hometabledeco-2026/episode-plan-draft.md", "docs/content/engine/runs/newyear-store-2026/"];
    expect(uncommittedSources(porcelain, used)).toEqual([
      "docs/content/engine/runs/hometabledeco-2026/episode-plan-draft.md",
      "docs/content/engine/runs/newyear-store-2026/copy.json",
    ]);
  });
});
