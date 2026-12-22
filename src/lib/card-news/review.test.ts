import { describe, expect, it } from "vitest";
import { approveBlock, thumbPathOf, type CardNewsPreview } from "./approval";
import { brandChips, classifyGateProblem, episodeVerdict, needsReview, reviewOrder } from "./review";
import type { CardNewsEpisode, CardNewsEpisodeBrand } from "@/lib/types";

const brand = (participantId: string, name: string, confirm: CardNewsEpisodeBrand["confirm"] = "confirmed", slideNo: number | null = null): CardNewsEpisodeBrand => ({
  episodeId: "e1",
  participantId,
  name,
  slideNo,
  confirm,
  note: null,
  updatedAt: "2026-12-13T00:00:00Z",
});

const ep = (over: Partial<CardNewsEpisode> = {}): CardNewsEpisode => ({
  id: "e1",
  exhibitionId: "x",
  no: 1,
  title: "행사 소개",
  status: "scheduled",
  slideCount: 3,
  plannedAt: "2026-12-14T02:00:00Z",
  postedAt: null,
  permalink: null,
  mediaId: null,
  exportDir: null,
  note: null,
  brands: [brand("p1", "두와", "confirmed", 2), brand("p2", "소록", "confirmed", 3)],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...over,
});

const preview = (problems: string[] = [], brands = [{ participantId: "p1", name: "두와" }, { participantId: "p2", name: "소록" }]): CardNewsPreview => ({
  episodeId: "e1",
  slideUrls: ["a/01.jpg", "a/02.jpg", "a/03.jpg"],
  caption: "캡션",
  preparedBy: null,
  preparedAt: "2026-12-13T03:00:00Z",
  slideSha256: ["1", "2", "3"],
  source: "publish-preview",
  gateResult: { checkedAt: "2026-12-13T03:00:00Z", noBrands: false, brands, problems },
});

describe("썸네일 경로", () => {
  it("같은 폴더 thumb 아래, 예전 http 주소는 그대로", () => {
    expect(thumbPathOf("hometabledeco-2026-1/20261213T000000Z/01.jpg")).toBe("hometabledeco-2026-1/20261213T000000Z/thumb/01.jpg");
    expect(thumbPathOf("https://old/1.jpg")).toBe("https://old/1.jpg");
  });
});

describe("브랜드 칩", () => {
  it("허락 문 이유를 표기 이름으로 브랜드에 붙이고 종류를 가른다", () => {
    expect(classifyGateProblem("두와: 허락 범위가 비어 있어요. 무엇을 써도 되는지 연락 보드에 남겨 주세요")).toBe("empty-scope");
    expect(classifyGateProblem("두와: 허락 기록이 없어요. 허락을 받고 연락 보드에 남긴 뒤 게시해 주세요")).toBe("no-permission");
    expect(classifyGateProblem("두와: 연락하지 않기로 한 브랜드라 게시할 수 없어요")).toBe("blocked");
    const { chips, others } = brandChips(ep(), preview(["두와: 허락 범위가 비어 있어요. 무엇을 써도 되는지 연락 보드에 남겨 주세요"]).gateResult);
    expect(others).toEqual([]);
    expect(chips.map((c) => [c.name, c.gate, c.blocked])).toEqual([
      ["두와", "empty-scope", true],
      ["소록", "pass", false],
    ]);
    expect(chips[0].reason).toBe("허락 범위가 비어 있어요. 무엇을 써도 되는지 연락 보드에 남겨 주세요");
  });

  it("확답이 없으면 빨갛게, 이유는 확답 쪽을 먼저", () => {
    const { chips } = brandChips(ep({ brands: [brand("p1", "두와", "sent")] }), preview([], [{ participantId: "p1", name: "두와" }]).gateResult);
    expect(chips[0]).toMatchObject({ confirmed: false, confirmLabel: "답 기다림", blocked: true, reason: "확답이 없어요(답 기다림)" });
  });

  it("편에 있는데 허락 문 파일에 없는 브랜드, 허락 문에만 있는 브랜드도 보인다", () => {
    const { chips } = brandChips(ep(), preview([], [{ participantId: "p1", name: "두와" }, { participantId: "p9", name: "밖" }]).gateResult);
    expect(chips.map((c) => [c.name, c.gate, c.confirmLabel])).toEqual([
      ["두와", "pass", "확답"],
      ["소록", "not-in-gate", "확답"],
      ["밖", "pass", "편 목록에 없음"],
    ]);
    expect(chips[1].blocked).toBe(true);
  });

  it("미리보기가 없으면 허락 문 기록 없음(칩은 막지 않고 결론 줄이 막는다)", () => {
    const { chips } = brandChips(ep(), null);
    expect(chips.every((c) => c.gate === "no-record" && !c.blocked)).toBe(true);
  });
});

describe("결론 한 줄", () => {
  const verdict = (e: CardNewsEpisode, p: CardNewsPreview | null, extra: { approved?: { approvedBy: string; approvedAt: string }; signError?: string } = {}) => {
    const { chips, others } = brandChips(e, p?.gateResult);
    return episodeVerdict({ ep: e, preview: p, chips, others, approved: extra.approved ?? null, signError: extra.signError ?? null });
  };

  it("다 통과하면 올려도 돼요", () => {
    expect(verdict(ep(), preview())).toEqual({ state: "ok", line: "올려도 돼요. 장과 캡션을 보고 승인해 주세요" });
  });

  it("허락 범위가 빈 곳과 확답 없는 곳을 이름과 함께 한 줄에", () => {
    const e = ep({ status: "brand_review", plannedAt: null, brands: [brand("p1", "두와", "sent"), brand("p2", "소록")] });
    const v = verdict(e, preview(["소록: 허락 범위가 비어 있어요. 무엇을 써도 되는지 연락 보드에 남겨 주세요"]));
    expect(v.state).toBe("blocked");
    expect(v.line).toBe("막혔어요. 확답 없음 1곳(두와), 허락 범위 빔 1곳(소록), 아직 제안 단계라 승인할 게 없어요");
  });

  it("장을 못 불러오면 막고, 승인했으면 승인했어요", () => {
    expect(verdict(ep(), preview(), { signError: "카드 장을 불러오지 못했어요" }).state).toBe("blocked");
    expect(verdict(ep(), preview(), { approved: { approvedBy: "ted", approvedAt: "2026-12-13T05:00:00Z" } }).state).toBe("approved");
    expect(verdict(ep(), null).line).toContain("카드 장 미리보기와 캡션 기록이 없어요");
  });

  it("관리자에서 확답으로 바꾼 값을 읽으면 바로 풀린다(파일 반영 없이)", () => {
    const waiting = ep({ brands: [brand("p1", "두와", "sent", 2), brand("p2", "소록", "waiting_photo", 3)] });
    expect(verdict(waiting, preview()).line).toBe("막혔어요. 확답 없음 2곳(두와, 소록)");
    const one = ep({ brands: [brand("p1", "두와", "confirmed", 2), brand("p2", "소록", "waiting_photo", 3)] });
    expect(verdict(one, preview()).line).toBe("막혔어요. 확답 없음 1곳(소록)");
    expect(brandChips(one, preview().gateResult).chips.map((c) => [c.name, c.confirmLabel, c.blocked])).toEqual([
      ["두와", "확답", false],
      ["소록", "사진 기다림", true],
    ]);
    const all = ep({ brands: [brand("p1", "두와", "confirmed", 2), brand("p2", "소록", "confirmed", 3)] });
    expect(verdict(all, preview()).state).toBe("ok");
  });

  it("Ted 확인 필요는 따로 세어 막고, 근거와 상관없이 확답이면 통과한다(2026-12-22)", () => {
    const e = ep({ brands: [{ ...brand("p1", "두와", "needs_ted", 2) }, { ...brand("p2", "소록", "confirmed", 3), confirmBasis: "read_no_reply" }] });
    expect(verdict(e, preview()).line).toBe("막혔어요. Ted 확인 필요 1곳(두와)");
    expect(brandChips(e, preview().gateResult).chips[0]).toMatchObject({ confirmLabel: "Ted 확인 필요", blocked: true, reason: "처음 보는 답이라 Ted 확인이 필요해요" });
    const ok = ep({ brands: [{ ...brand("p1", "두와", "confirmed", 2), confirmBasis: "ted_decision" }, { ...brand("p2", "소록", "confirmed", 3), confirmBasis: null }] });
    expect(verdict(ok, preview()).state).toBe("ok");
  });

  it("승인 API도 확답 없는 편을 막는다", () => {
    expect(approveBlock(ep({ brands: [brand("p1", "두와", "revision")] }), preview())).toBe("확답이 없는 브랜드가 있어요(두와)");
  });
});

describe("판단할 편 순서", () => {
  it("올렸거나 보류한 편은 빼고, 올릴 시각 순, 시각 없는 편은 뒤", () => {
    const list = [
      ep({ id: "c", no: 3, plannedAt: null }),
      ep({ id: "b", no: 2, plannedAt: "2026-12-15T02:00:00Z" }),
      ep({ id: "a", no: 1, plannedAt: "2026-12-14T02:00:00Z" }),
      ep({ id: "d", no: 4, status: "posted", postedAt: "2026-12-10T00:00:00Z" }),
      ep({ id: "h", no: 5, status: "held" }),
    ];
    expect(list.filter(needsReview).sort(reviewOrder).map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});
