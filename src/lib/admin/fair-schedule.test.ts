import { describe, it, expect } from "vitest";
import { buildFairCards, buildWarnings, weekDeadlines, type FairScheduleInput } from "./fair-schedule";

const TODAY = "2026-12-07";

function fair(over: Partial<FairScheduleInput> = {}): FairScheduleInput {
  return {
    id: "f1",
    slug: "hometabledeco-2026",
    name: "홈테이블데코페어",
    startDate: "2026-12-17",
    endDate: "2026-12-20",
    venue: "코엑스",
    contact: { sent: 0, total: 10 },
    cardNews: { episodes: 2, posted: 0 },
    service: { floorplan: true, booths: 100, brands: 90 },
    mapOpen: null,
    ...over,
  };
}

const stage = (f: FairScheduleInput, key: string, today = TODAY) =>
  buildFairCards([f], today)[0].stages.find((s) => s.key === key)!;

describe("행사 준비 일정 판정(D-21, D-14, D-7, 개막, 끝난 뒤)", () => {
  it("단계 다섯을 위에서 아래 순서로 둔다", () => {
    expect(buildFairCards([fair()], TODAY)[0].stages.map((s) => s.label)).toEqual([
      "D-21 연락",
      "D-14 카드뉴스",
      "D-7 배치도와 서비스",
      "개막",
      "끝난 뒤",
    ]);
  });

  it("D-day와 개막 전, 기간 중을 붙인다", () => {
    expect(buildFairCards([fair()], TODAY)[0]).toMatchObject({ dday: "D-10", phase: "before" });
    expect(buildFairCards([fair({ startDate: TODAY })], TODAY)[0]).toMatchObject({ dday: "D-day", phase: "during" });
    expect(buildFairCards([fair({ startDate: "2026-12-05" })], TODAY)[0]).toMatchObject({ dday: "3일째", phase: "during" });
  });

  it("끝난 행사는 빼고 개막일 순으로 놓는다", () => {
    const cards = buildFairCards(
      [
        fair({ id: "b", name: "나", startDate: "2026-12-24", endDate: "2026-12-27" }),
        fair({ id: "a", name: "가", startDate: "2026-12-17" }),
        fair({ id: "old", startDate: "2026-11-26", endDate: "2026-11-30" }),
      ],
      TODAY,
    );
    expect(cards.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("연락: 한 곳이라도 보냈으면 진행 중과 보드 숫자, 0곳이고 D-21이 지났으면 늦음", () => {
    expect(stage(fair({ contact: { sent: 158, total: 335, answered: 50, granted: 45 } }), "contact")).toMatchObject({
      state: "progress",
      status: "진행 중",
      detail: "보냄 158/335, 답 50곳, 허락 45곳",
    });
    // 12-17 개막 → D-21 = 11-26, 오늘 12-07이면 11일 늦음
    expect(stage(fair(), "contact")).toMatchObject({ state: "late", status: "11일 늦음", lateDays: 11 });
    expect(stage(fair({ startDate: "2027-01-21", endDate: "2027-01-24" }), "contact")).toMatchObject({ state: "planned", status: "예정" });
  });

  it("연락: DM 안 하기로 한 행사는 늦음으로 보지 않는다", () => {
    expect(stage(fair({ slug: "k-handmade-2026" }), "contact")).toMatchObject({ state: "skipped", status: "연락 안 함" });
  });

  it("연락: 보드를 못 읽었거나 보드에 브랜드가 없으면 기록 없음", () => {
    expect(stage(fair({ contact: null }), "contact").state).toBe("unknown");
    expect(stage(fair({ contact: { sent: 0, total: 0 } }), "contact").state).toBe("unknown");
  });

  it("카드뉴스: 편 기록이 없으면 늦음이 아니라 기록 없음, 다 올리면 완료", () => {
    expect(stage(fair({ cardNews: null }), "cardNews")).toMatchObject({ state: "unknown", status: "기록 없음" });
    expect(stage(fair({ cardNews: { episodes: 0, posted: 0 } }), "cardNews").state).toBe("unknown");
    expect(stage(fair({ cardNews: { episodes: 3, posted: 1 } }), "cardNews")).toMatchObject({ state: "progress", detail: "3편 중 1편 올림" });
    expect(stage(fair({ cardNews: { episodes: 3, posted: 3 } }), "cardNews").state).toBe("done");
    // D-14 = 12-03, 4일 늦음
    expect(stage(fair(), "cardNews")).toMatchObject({ state: "late", lateDays: 4 });
  });

  it("서비스: 배치도, 부스, 브랜드가 다 있으면 완료, D-7 전이면 예정과 남은 일", () => {
    expect(stage(fair(), "service")).toMatchObject({ state: "done", status: "완료" });
    expect(stage(fair({ service: { floorplan: false, booths: 0, brands: 0 } }), "service")).toMatchObject({
      state: "planned",
      detail: "12-10까지, 배치도 대기",
    });
    expect(stage(fair({ startDate: "2026-12-12", service: { floorplan: true, booths: 0, brands: 5 } }), "service")).toMatchObject({
      state: "late",
      lateDays: 2,
    });
    expect(stage(fair({ service: { floorplan: true, booths: null, brands: 5 } }), "service").state).toBe("unknown");
    expect(stage(fair({ service: { floorplan: true, booths: 5, brands: null } }), "service").state).toBe("unknown");
  });

  it("개막은 기간 중이면 진행 중, 끝난 뒤는 끝난 다음 날부터 예정", () => {
    expect(stage(fair(), "open")).toMatchObject({ state: "planned", detail: "12-17 ~ 12-20" });
    expect(stage(fair(), "open", "2026-12-18").state).toBe("progress");
    expect(stage(fair(), "after")).toMatchObject({ state: "planned", due: "2026-12-21" });
  });

  it("경고 줄은 늦은 준비 단계만, 많이 늦은 것부터. 기록 없음과 연락 안 함은 경고하지 않는다", () => {
    const cards = buildFairCards(
      [
        fair(),
        fair({ id: "f2", slug: "moongu-2026-winter", name: "문구전", startDate: "2026-12-19", endDate: "2026-12-20", cardNews: null }),
      ],
      TODAY,
    );
    const w = buildWarnings(cards, TODAY);
    expect(w.map((x) => [x.fairId, x.stage, x.lateDays])).toEqual([
      ["f1", "contact", 11],
      ["f1", "cardNews", 4],
    ]);
    expect(w[0].text).toBe("홈테이블데코페어 브랜드 연락이 11일 늦었어요. D-21 날짜(11-26)가 지났는데 보드에 보냄이 0곳이에요");
    for (const x of w) expect(x.text).not.toMatch(/·|전시/);
  });

  it("이번 주 마감: 7일 안에 드는 D-21, D-14, D-7과 끝난 수, 다음 마감", () => {
    const cards = buildFairCards(
      [
        fair({ id: "a", service: { floorplan: false, booths: 0, brands: 0 } }), // D-7 12-10 미완
        fair({ id: "b", slug: "moongu-2026-winter", name: "문구전", startDate: "2026-12-19", endDate: "2026-12-20" }), // D-7 12-12 완료, 연락 안 함은 뺌
        fair({ id: "c", name: "서울일러스트", startDate: "2026-12-24", endDate: "2026-12-27" }), // D-14 12-10 미완
      ],
      TODAY,
    );
    const w = weekDeadlines(cards, TODAY);
    expect(w).toMatchObject({ from: "2026-12-07", to: "2026-12-13", met: 1, next: { due: "2026-12-10", daysLeft: 3 } });
    expect(w.items.map((i) => [i.key, i.due])).toEqual([
      ["service", "2026-12-10"],
      ["cardNews", "2026-12-10"],
      ["service", "2026-12-12"],
    ]);
  });

  it("연락을 늦게 시작했으면 시작한 날과 늦은 날수를 남기고 상태는 진행 중", () => {
    const c = stage(fair({ contact: { sent: 162, total: 235, firstSentOn: "2026-12-04" } }), "contact");
    expect(c).toMatchObject({ state: "progress", detail: "보냄 162/235, 12-04 시작(8일 늦게)" });
    expect(stage(fair({ contact: { sent: 3, total: 10, firstSentOn: "2026-11-20" } }), "contact").detail).toBe("보냄 3/10");
  });

  const SIF = { id: "sif", slug: "seoul-illustration-fair-v22", name: "서울일러스트레이션페어", startDate: "2026-12-24", endDate: "2026-12-27" };

  it("미룸: 서울일러스트 연락은 보냄이 0곳이어도 늦음이 아니라 미룸, 보내기 시작하면 진행 중", () => {
    const s = stage(fair({ ...SIF, contact: { sent: 0, total: 101 } }), "contact");
    expect(s).toMatchObject({ state: "deferred", status: "미룸" });
    expect(s.detail).toBe("Ted 결정 12-06. 다시 시작: 홈테이블데코 첫 DM을 다 보낸 다음 날");
    expect(stage(fair({ ...SIF, contact: { sent: 5, total: 101 } }), "contact").state).toBe("progress");
  });

  it("미룸: 공식 배치도가 안 나온 행사의 D-7은 미룸, 나온 행사(K-핸드메이드)는 등록 안 됐으면 늦음", () => {
    expect(stage(fair({ ...SIF, service: { floorplan: false, booths: 0, brands: 101 } }), "service").state).toBe("deferred");
    expect(stage(fair({ ...SIF, service: { floorplan: true, booths: 100, brands: 101 } }), "service").state).toBe("done");
    const kh = fair({ slug: "k-handmade-2026", startDate: "2026-12-12", endDate: "2026-12-15", service: { floorplan: false, booths: 0, brands: 0 } });
    expect(stage(kh, "service").state).toBe("late");
  });

  it("미룸은 경고 줄에서 늦음 뒤에 회색으로, 늦음 셈과 이번 주 마감에서는 빠진다", () => {
    const cards = buildFairCards(
      [fair(), fair({ ...SIF, contact: { sent: 0, total: 101 }, cardNews: null, service: { floorplan: false, booths: 0, brands: 101 } })],
      "2026-12-12",
    );
    const w = buildWarnings(cards, "2026-12-12");
    expect(w.filter((x) => x.level === "late").every((x) => x.fairId === "f1")).toBe(true);
    expect(w.filter((x) => x.level === "deferred").map((x) => x.stage)).toEqual(["contact", "service"]);
    expect(w.findIndex((x) => x.level === "deferred")).toBeGreaterThan(w.findLastIndex((x) => x.level === "late"));
    for (const x of w) expect(x.text).not.toMatch(/·|전시/);
    // 이유와 다시 시작할 때를 겹쳐 말하지 않는다.
    expect(w.find((x) => x.stage === "contact" && x.level === "deferred")!.text).toBe(
      "서울일러스트레이션페어 브랜드 연락은 미뤘어요(Ted 결정 12-06). 다시 시작: 홈테이블데코 첫 DM을 다 보낸 다음 날, D-21 연락 날짜는 12-03",
    );
    // 서울일러스트 D-7(12-17)은 미룸이라 12-12 기준 이번 주 마감에 없다.
    expect(weekDeadlines(cards, "2026-12-12").items.some((i) => i.fairName === SIF.name)).toBe(false);
  });

  it("미룸 경고는 그 단계 날짜 7일 전부터만: 서울일러스트 D-7(12-17)은 12-10부터", () => {
    const sif = fair({ ...SIF, contact: { sent: 0, total: 101 }, cardNews: null, service: { floorplan: false, booths: 0, brands: 101 } });
    const at = (today: string) =>
      buildWarnings(buildFairCards([sif], today), today)
        .filter((x) => x.level === "deferred")
        .map((x) => x.stage);
    expect(at("2026-12-09")).toEqual(["contact"]);
    expect(at("2026-12-10")).toEqual(["contact", "service"]);
  });
});
