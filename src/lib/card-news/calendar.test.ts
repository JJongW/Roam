import { describe, expect, it } from "vitest";
import type { CardNewsEpisode } from "@/lib/types";
import {
  approvalIsCurrent,
  approveBlock,
  approvedForPublish,
  approvedLine,
  approveHint,
  compareWithApproved,
  gateSummary,
  isPostedEpisode,
  previewOutdated,
  publishRoute,
  publishViaBlock,
  staleReason,
  type CardNewsPreview,
} from "./approval";
import {
  buildCalendar,
  cardNewsWarnings,
  episodeState,
  episodeSteps,
  fairPhaseLabel,
  fairsWithoutEpisodes,
  monthWeeks,
  perfRows,
  shiftMonth,
  shortFairName,
  weekPosts,
  type CalendarItem,
} from "./calendar";

const ep = (o: Partial<CardNewsEpisode>): CardNewsEpisode => ({
  id: "e1",
  exhibitionId: "f1",
  no: 1,
  title: "행사 소개",
  status: "planning",
  slideCount: 9,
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
const FAIR = { id: "f1", slug: "moongu-2026-winter", name: "2026 문구전", startDate: "2026-12-19", endDate: "2026-12-20" };
const TODAY = "2026-12-07";
const GATE_OK = { checkedAt: "2026-12-07T01:00:00Z", noBrands: true, brands: [], problems: [] };
const preview: CardNewsPreview = {
  episodeId: "e1",
  slideUrls: ["a", "b", "c"],
  caption: "캡션",
  preparedBy: null,
  preparedAt: "2026-12-07T01:00:00Z",
  slideSha256: ["1".repeat(64), "2".repeat(64), "3".repeat(64)],
  source: "publish-preview",
  gateResult: GATE_OK,
};

describe("편 상태", () => {
  it("올린 시각이 있으면 편 상태가 앞 단계여도 올림", () => {
    expect(isPostedEpisode(ep({ status: "brand_review", postedAt: "2026-12-04T09:00:00Z" }))).toBe(true);
    expect(episodeState(ep({ status: "brand_review", postedAt: "2026-12-04T09:00:00Z" }), false)).toBe("posted");
  });
  it("준비 끝과 올릴 시각 정함은 승인 대기, 그 앞은 제안, 보류는 달력에서 뺀다", () => {
    expect(episodeState(ep({ status: "scheduled" }), false)).toBe("waiting");
    expect(episodeState(ep({ status: "ready" }), true)).toBe("approved");
    expect(episodeState(ep({ status: "making" }), false)).toBe("proposed");
    expect(episodeState(ep({ status: "held" }), false)).toBeNull();
  });
});

describe("게시 달력", () => {
  it("월요일부터 그 달을 다 덮는다", () => {
    const w = monthWeeks("2026-12");
    expect(w[0][0]).toBe("2026-11-30");
    expect(w.at(-1)![6] >= "2026-12-31").toBe(true);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("행사 일정, 같은 날 두 편(시각 순), 아티클을 한 칸에 놓고, 지난 제안은 날짜 지남", () => {
    const days = buildCalendar({
      month: "2026-12",
      today: TODAY,
      show: "all",
      fairs: [FAIR, { ...FAIR, id: "f2", name: "홈테이블데코페어", startDate: "2026-12-19" }],
      episodes: [
        ep({ id: "a", no: 2, status: "scheduled", plannedAt: "2026-12-10T10:00:00Z" }), // KST 19:00
        ep({ id: "b", no: 3, status: "planning", plannedAt: "2026-12-10T02:00:00Z" }), // KST 11:00
        ep({ id: "c", no: 1, status: "planning", plannedAt: "2026-12-05T02:00:00Z" }),
        ep({ id: "h", no: 9, status: "held", plannedAt: "2026-12-10T03:00:00Z" }),
      ],
      articles: [{ id: "ar1", title: "이번 주", status: "draft", generatedFor: "2026-12-07", decidedAt: null }],
      approvedIds: new Set(),
    });
    const day = (d: string) => days.flat().find((x) => x.date === d)!;
    expect(day("2026-12-05").items.find((i) => i.kind === "milestone")).toMatchObject({ type: "d14", names: ["문구전", "홈테이블데코페어"] });
    const eps = day("2026-12-10").items.filter((i): i is Extract<CalendarItem, { kind: "episode" }> => i.kind === "episode");
    expect(eps.map((e) => [e.id, e.time, e.state])).toEqual([
      ["b", "11:00", "proposed"],
      ["a", "19:00", "waiting"],
    ]);
    expect(day("2026-12-05").items.find((i) => i.kind === "episode")).toMatchObject({ id: "c", late: true });
    expect(day("2026-12-07")).toMatchObject({ today: true, items: [{ kind: "article", note: "초안" }] });
    expect(day("2026-12-12").items[0]).toMatchObject({ kind: "milestone", type: "d7" });
    expect(day("2026-12-19").items[0]).toMatchObject({ kind: "milestone", type: "open" });
  });

  it("달력 자리용 임시 시각(0100)은 칩에 시각 대신 시각 미정", () => {
    const days = buildCalendar({
      month: "2026-12",
      today: TODAY,
      show: "card",
      fairs: [FAIR],
      episodes: [ep({ id: "t", no: 2, status: "planning", plannedAt: "2026-12-10T03:00:00Z", plannedTentative: true, note: "사람 메모" })],
      articles: [],
      approvedIds: new Set(),
    });
    const it = days.flat().find((x) => x.date === "2026-12-10")!.items[0];
    expect(it).toMatchObject({ kind: "episode", time: "시각 미정" });
  });

  it("행사 일정만 보기는 편과 아티클을 뺀다", () => {
    const days = buildCalendar({
      month: "2026-12",
      today: TODAY,
      show: "schedule",
      fairs: [FAIR],
      episodes: [ep({ status: "scheduled", plannedAt: "2026-12-10T10:00:00Z" })],
      articles: [{ id: "ar1", title: "t", status: "draft", generatedFor: "2026-12-07", decidedAt: null }],
      approvedIds: new Set(),
    });
    expect(days.flat().flatMap((d) => d.items).every((i) => i.kind === "milestone")).toBe(true);
  });

  it("이번 주 게시는 오늘부터 7일 안의 편 날짜 기준", () => {
    expect(
      weekPosts(
        [
          ep({ id: "1", status: "scheduled", plannedAt: "2026-12-08T10:00:00Z" }),
          ep({ id: "2", status: "posted", postedAt: "2026-12-07T09:00:00Z" }),
          ep({ id: "3", status: "planning", plannedAt: "2026-12-20T10:00:00Z" }),
          ep({ id: "4", status: "planning" }),
        ],
        TODAY,
      ),
    ).toEqual({ from: TODAY, to: "2026-12-13", total: 2, posted: 1 });
  });

  it("경고는 홈과 같은 D-14 판정(편 기록이 없으면 경고하지 않음)", () => {
    const fair = { ...FAIR, startDate: "2026-12-17", endDate: "2026-12-21" }; // D-14 = 12-03
    expect(cardNewsWarnings([fair], [], TODAY)).toEqual([]);
    const w = cardNewsWarnings([fair], [ep({ status: "planning" })], TODAY);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ stage: "cardNews", level: "late", lateDays: 4 });
    // 올린 시각이 있으면 올림으로 세어 늦음이 아니다.
    expect(cardNewsWarnings([fair], [ep({ status: "brand_review", postedAt: "2026-12-06T09:00:00Z" })], TODAY)).toEqual([]);
  });

  it("이 달 일정이 걸린 행사 가운데 편 기록이 없는 행사", () => {
    expect(fairsWithoutEpisodes([FAIR], [], "2026-12", TODAY)).toEqual(["2026 문구전"]);
    expect(fairsWithoutEpisodes([FAIR], [ep({})], "2026-12", TODAY)).toEqual([]);
  });

  it("짧은 이름은 연도만 뺀다", () => {
    expect(shortFairName("2026 새해준비상점")).toBe("새해준비상점");
    expect(shortFairName("2026")).toBe("2026");
  });
});

describe("성과 줄", () => {
  it("올린 편만, 최근 것 먼저. 행사 연결은 media id가 있을 때만", () => {
    const rows = perfRows(
      [
        ep({ id: "x", no: 2, status: "posted", postedAt: "2026-12-18T11:00:00Z", mediaId: "123", permalink: "https://www.instagram.com/p/x/" }),
        ep({ id: "y", no: 9, status: "brand_review", postedAt: "2026-12-19T09:00:00Z" }),
        ep({ id: "z", no: 1, status: "posted" }),
        ep({ id: "w", no: 4, status: "ready" }),
      ],
      [FAIR],
    );
    expect(rows.map((r) => r.id)).toEqual(["y", "x", "z"]);
    expect(rows[0]).toMatchObject({ fairLink: null, note: expect.stringContaining('편 상태는 아직 "브랜드 확인 대기"') });
    expect(rows[1]).toMatchObject({ label: "문구전 2편", fairLink: "2026 문구전, D-1", note: null });
    expect(rows[2].note).toContain("올린 시각 기록 없음");
  });
  it("행사 일정 위치", () => {
    expect(fairPhaseLabel("2026-12-19", FAIR)).toBe("개막 첫날");
    expect(fairPhaseLabel("2026-12-20", FAIR)).toBe("2일째");
    expect(fairPhaseLabel("2026-12-22", FAIR)).toBe("끝난 뒤");
  });
});

describe("게시 승인", () => {
  // 장 수 기록은 미리보기(3장)와 같게 둔다. 다르면 미리보기가 옛 판이다(아래 A4 시험).
  const ready = ep({ status: "scheduled", plannedAt: "2026-12-08T10:00:00Z", slideCount: 3 });
  it("미리보기와 캡션을 다 봐야 막힘이 풀린다", () => {
    expect(approveBlock(ready, null)).toContain("미리보기와 캡션 기록이 없어요");
    expect(approveBlock(ready, preview)).toBeNull();
    expect(approveBlock(ready, preview, { slides: 2, caption: true })).toContain("2/3장");
    expect(approveBlock(ready, preview, { slides: 3, caption: false })).toContain("캡션을 끝까지");
    expect(approveBlock(ready, preview, { slides: 3, caption: true })).toBeNull();
  });
  it("시각 미정(0100) 편은 미리보기가 있어도 승인하지 않는다", () => {
    expect(approveBlock({ ...ready, plannedTentative: true }, preview, { slides: 3, caption: true })).toBe("올릴 시각을 먼저 정해 주세요");
  });
  it("제안, 올린 편, 시각 없는 편은 승인하지 않는다", () => {
    expect(approveBlock(ep({ status: "making", plannedAt: "2026-12-08T10:00:00Z" }), preview)).toContain("제안 단계");
    expect(approveBlock(ep({ status: "ready", postedAt: "2026-12-08T10:00:00Z" }), preview)).toContain("이미 올린");
    expect(approveBlock(ep({ status: "ready" }), preview)).toContain("올릴 시각");
  });
  it("11장부터는 Aside가 웹에서", () => {
    expect(publishRoute(10)).toBe("auto");
    expect(publishRoute(11)).toBe("aside");
    expect(publishRoute(null)).toBeNull();
  });
  it("승인 뒤 미리보기나 시각이 바뀌면 지난 승인은 지금 것이 아니다", () => {
    const a = { id: "1", episodeId: "e1", approvedBy: "ted", approvedAt: "x", plannedAt: "2026-12-08T19:00:00+09:00", slideCount: 3, captionSha256: "0", previewPreparedAt: preview.preparedAt };
    expect(approvalIsCurrent(a, ready, preview)).toBe(true);
    expect(approvalIsCurrent(a, { plannedAt: "2026-12-08T11:00:00Z" }, preview)).toBe(false);
    expect(approvalIsCurrent(a, ready, { ...preview, preparedAt: "2026-12-07T02:00:00Z" })).toBe(false);
  });
  const approval = { id: "1", episodeId: "e1", approvedBy: "ted", approvedAt: "x", plannedAt: "2026-12-08T19:00:00+09:00", slideCount: 3, captionSha256: "c".repeat(64), previewPreparedAt: preview.preparedAt };
  it("미리보기를 다시 만들면 지난 승인은 풀리고 '장이 바뀌어 다시 봐야 해요'의 이유가 된다", () => {
    const reprepared = { ...preview, preparedAt: "2026-12-08T03:00:00Z" };
    expect(staleReason(approval, ready, preview)).toBeNull();
    expect(staleReason(approval, ready, reprepared)).toBe("preview");
    expect(staleReason(approval, { plannedAt: "2026-12-09T10:00:00Z" }, preview)).toBe("planned");
    expect(staleReason(null, ready, preview)).toBeNull();
    expect(approvedForPublish(ready, reprepared, approval)).toEqual({ ok: false, reason: "승인한 뒤 바뀐 게 있어요. 장이 바뀌어 다시 봐야 해요" });
  });
  it("허락 문에 걸린 미리보기는 다 봐도 승인하지 않는다", () => {
    const blocked = { ...preview, gateResult: { ...preview.gateResult!, problems: ["달빛: 허락 기록이 없어요", "해랑: 연락하지 않기로 한 브랜드라 게시할 수 없어요"] } };
    expect(approveBlock(ready, blocked, { slides: 3, caption: true })).toBe("허락 문에 걸린 브랜드가 있어요(2건)");
    expect(gateSummary(blocked.gateResult)).toBe("걸림 2건");
    expect(gateSummary(preview.gateResult)).toBe("브랜드 없음");
    expect(gateSummary({ ...preview.gateResult!, noBrands: false, brands: [{ participantId: "p1" }] })).toBe("통과, 브랜드 1곳");
    expect(gateSummary(null)).toBe("기록 없음");
  });
  it("장 지문이나 허락 문 기록이 없으면(0090 적용 전, 예전 줄) 승인하지 않는다", () => {
    expect(approveBlock(ready, { ...preview, slideSha256: null }, { slides: 3, caption: true })).toContain("장 지문 기록이 없어요");
    expect(approveBlock(ready, { ...preview, slideSha256: ["1".repeat(64)] })).toContain("장 지문 기록이 없어요");
    expect(approveBlock(ready, { ...preview, gateResult: null })).toContain("허락 문 기록이 없어요");
  });
  it("게시 전 승인 확인: 승인이 있어야 지문을 주고, 디스크와 다르면 이유를 준다", () => {
    expect(approvedForPublish(ready, preview, approval)).toEqual({ ok: true, slideSha256: preview.slideSha256, captionSha256: "c".repeat(64) });
    expect(approvedForPublish(ready, preview, null)).toMatchObject({ ok: false, reason: expect.stringContaining("승인 기록이 없어요") });
    // 미리보기가 없는 편은 none(게시 CLI가 REQUIRE_APPROVAL로 판단)
    expect(approvedForPublish(ready, null, approval)).toEqual({ ok: "none" });
    expect(approvedForPublish(ready, null, null)).toEqual({ ok: "none" });
    expect(approvedForPublish(ready, { ...preview, slideSha256: null }, approval)).toMatchObject({ ok: false, reason: expect.stringContaining("지문") });
    const ok = { slideSha256: ["a", "b"], captionSha256: "x" };
    expect(compareWithApproved(ok, ok)).toEqual([]);
    expect(compareWithApproved({ ...ok, slideSha256: ["a", "z"] }, ok)).toEqual(["승인한 장과 다른 장이 있어요(2장)"]);
    expect(compareWithApproved({ slideSha256: ["a"], captionSha256: "y" }, ok)).toEqual(["장 수가 달라요(승인 2장, 지금 폴더 1장)", "캡션이 승인한 캡션과 달라요"]);
  });
  it("장 수 기록이 미리보기와 다르면 미리보기가 옛 판이라 승인을 막고 지난 승인도 풀린다(2026-12-22 A4)", () => {
    const nine = { ...ready, slideCount: 9 };
    expect(previewOutdated(nine, preview)).toBe("count");
    expect(approveBlock(nine, preview, { slides: 3, caption: true })).toBe(
      "미리보기가 옛 판이에요. 장 수 기록은 9장인데 미리보기는 3장이에요. ig:publish --preview로 다시 만들어 주세요",
    );
    expect(staleReason(approval, nine, preview)).toBe("count");
    expect(approvalIsCurrent(approval, nine, preview)).toBe(false);
    expect(approvedForPublish(nine, preview, approval)).toMatchObject({ ok: false, reason: expect.stringContaining("장 수가 바뀌어") });
    // 장 수 기록이 없으면 따지지 않는다
    expect(previewOutdated({ ...ready, slideCount: null }, preview)).toBeNull();
  });
  it("미리보기 뒤에 ig:publish가 읽은 폴더 장이 미리보기와 다르면 옛 판이다. 미리보기보다 먼저 읽은 기록은 보지 않는다", () => {
    const withBundle = { ...preview, bundleSha256: "b".repeat(64) };
    const after = { sha256: "d".repeat(64), count: 4, at: "2026-12-08T05:00:00Z" };
    expect(previewOutdated({ ...ready, slidesSeen: after }, withBundle)).toBe("slides");
    expect(previewOutdated({ ...ready, slidesSeen: { ...after, at: "2026-12-07T00:00:00Z" } }, withBundle)).toBeNull();
    expect(previewOutdated({ ...ready, slidesSeen: { ...after, sha256: "b".repeat(64) } }, withBundle)).toBeNull();
    expect(approveBlock({ ...ready, slidesSeen: after }, withBundle)).toContain("폴더는 4장인데 미리보기는 3장이에요");
  });
  it("승인은 장 묶음 지문에 묶인다. 승인한 묶음과 미리보기 묶음이 다르면 풀린다(예전 승인 줄은 따지지 않는다)", () => {
    const withBundle = { ...preview, bundleSha256: "b".repeat(64) };
    expect(staleReason({ ...approval, slidesBundleSha256: "b".repeat(64) }, ready, withBundle)).toBeNull();
    expect(staleReason({ ...approval, slidesBundleSha256: "e".repeat(64) }, ready, withBundle)).toBe("preview");
    expect(staleReason({ ...approval, slidesBundleSha256: null }, ready, withBundle)).toBeNull();
  });
  it("게시 방법: 웹 예약과 앱에서 직접은 ig:publish가 받지 않고, 승인 문구는 게시 허락으로 말한다", () => {
    expect(publishViaBlock("web_schedule")).toContain("인스타 웹 예약");
    expect(publishViaBlock("app_manual")).toContain("인스타 앱에서 직접");
    expect(publishViaBlock("ig_publish")).toBeNull();
    expect(publishViaBlock(null)).toBeNull();
    for (const v of ["web_schedule", "ig_publish", "app_manual", null] as const) {
      expect(approveHint(v)).toContain("올려도 된다는 허락");
      expect(approveHint(v)).not.toContain("기록만");
      expect(approvedLine(v)).toMatch(/^승인했어요/);
    }
    expect(approveHint("ig_publish")).toContain("저절로 올라가지는 않아요");
  });
  it("단계: 기록이 없는 칸은 기록 없음, 승인 전이면 여기서 기록", () => {
    const steps = episodeSteps(ready, false, null);
    expect(steps.find((s) => s.label.startsWith("윤문"))).toMatchObject({ state: "gap", status: "기록 없음" });
    expect(steps.find((s) => s.label === "게시 승인")).toMatchObject({ state: "now", status: "여기서 기록" });
    expect(episodeSteps(ep({ status: "posted", postedAt: "2026-12-04T09:00:00Z" }), false, null).at(-1)).toMatchObject({ state: "done", status: "올림 12-04 18:00" });
  });
});
