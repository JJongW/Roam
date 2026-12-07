import { describe, expect, it } from "vitest";
import { buildFairCards } from "./fair-schedule";
import { buildFairDataRow, buildFairDataRows, d7Pending, keepEnded, type FairDataInput } from "./fair-data";

const TODAY = "2026-12-07";
const fair = (o: Partial<FairDataInput>): FairDataInput => ({
  id: "f1",
  slug: "hometabledeco-2026",
  name: "홈테이블데코페어",
  startDate: "2026-12-17",
  endDate: "2026-12-21",
  venue: "코엑스",
  floorplan: false,
  booths: 0,
  board: 335,
  brandFile: 337,
  tagsLeft: 12,
  drafts: 3,
  verify: 1,
  intake: { files: ["행사 행", "브랜드"], pending: [] },
  ...o,
});

describe("행사 데이터 준비표", () => {
  it("D-7 판정은 홈 행사 카드의 D-7 단계와 같은 상태를 쓴다", () => {
    const f = fair({});
    const row = buildFairDataRow(f, TODAY);
    const home = buildFairCards(
      [{ ...f, id: f.id!, contact: null, cardNews: null, service: { floorplan: f.floorplan, booths: f.booths, brands: f.board }, mapOpen: null }],
      TODAY,
    )[0].stages.find((s) => s.key === "service")!;
    expect(home.state).toBe("planned");
    expect(row.verdict).toMatchObject({ label: "배치도 대기", tone: "warn", due: "2026-12-10", sub: "12-10 마감" });
    // D-7이 지나면 홈은 늦음, 준비표는 빨강.
    expect(buildFairDataRow(f, "2026-12-12").verdict).toMatchObject({ tone: "bad", sub: "12-10 마감, 2일 지남" });
    // 다 되면 준비됨.
    expect(buildFairDataRow(fair({ floorplan: true, booths: 300 }), TODAY).verdict).toMatchObject({ label: "준비됨", tone: "ok" });
  });

  it("공식 배치도가 나왔는데 Roam에 없으면 D-7 전이라도 주황, 칸은 공식 날짜", () => {
    const row = buildFairDataRow(fair({ id: null, slug: "k-handmade-2026", name: "K-핸드메이드페어", board: null, brandFile: null }), TODAY);
    expect(row.verdict).toMatchObject({ label: "배치도 나옴, 안 넣음", tone: "warn" });
    expect(row.floorplan).toMatchObject({ value: "공식 11-11", sub: "Roam엔 없음", tone: "warn" });
    expect(row.booths.value).toBe("행사 등록 전");
    expect(row.tags.value).toBe("행사 등록 전");
  });

  it("운영 행(exh_k_handmade_2026)이 있어도 공식 배치도가 FLOORPLANS에 없으면 배치도 나옴, 안 넣음. D-7이 지나면 빨강", () => {
    const kh = fair({ id: "exh_k_handmade_2026", slug: "k-handmade-2026", name: "K-핸드메이드페어", booths: 0, board: 0, brandFile: null });
    expect(buildFairDataRow(kh, TODAY).verdict).toMatchObject({ label: "배치도 나옴, 안 넣음", tone: "warn", due: "2026-12-10" });
    expect(buildFairDataRow(kh, TODAY).floorplan).toMatchObject({ value: "공식 11-11", tone: "warn", href: "/admin/exhibitions" });
    expect(buildFairDataRow(kh, "2026-12-11").verdict).toMatchObject({ label: "배치도 나옴, 안 넣음", tone: "bad", sub: "12-10 마감, 1일 지남" });
    // FLOORPLANS에 넣으면 목록에 있어도 있음으로 본다.
    expect(buildFairDataRow({ ...kh, floorplan: true }, TODAY).floorplan.value).toBe("있음");
  });

  it("미룬 배치도는 미룸(회색)", () => {
    const row = buildFairDataRow(fair({ slug: "seoul-illustration-fair-v22", startDate: "2026-12-24", endDate: "2026-12-27" }), TODAY);
    expect(row.verdict).toMatchObject({ label: "미룸", tone: "off" });
    expect(row.floorplan.value).toBe("안 나옴");
  });

  it("브랜드는 보드와 파일을 나란히, 차이를 적는다. 못 읽은 칸은 0이 아니라 기록 없음", () => {
    const row = buildFairDataRow(fair({ tagsLeft: null, drafts: null }), TODAY);
    expect(row.brands).toMatchObject({ value: "335 / 337", sub: "보드와 파일 2곳 차이", tone: "warn", href: "/admin/brands/links" });
    expect(row.tags.value).toBe("기록 없음");
    expect(row.review.value).toBe("기록 없음");
    expect(buildFairDataRow(fair({ brandFile: null }), TODAY).brands).toMatchObject({ value: "보드 335", sub: "파일 기록 없음" });
    expect(buildFairDataRow(fair({}), TODAY).review).toMatchObject({ value: "4", sub: "초안 3, 대조 1", href: "/admin/enrichment" });
  });

  it("인입: 대기, 반영, 파일 없음, 못 읽음", () => {
    expect(buildFairDataRow(fair({ intake: { files: ["부스"], pending: ["부스"] } }), TODAY).intake).toMatchObject({ value: "대기 1", sub: "부스", tone: "warn" });
    expect(buildFairDataRow(fair({}), TODAY).intake).toMatchObject({ value: "반영", tone: "ok" });
    expect(buildFairDataRow(fair({ intake: { files: [], pending: [] } }), TODAY).intake.value).toBe("파일 없음");
    expect(buildFairDataRow(fair({ intake: null }), TODAY).intake.value).toBe("기록 없음");
  });

  it("끝난 행사는 흐리게 아래로, 최근 끝난 것 먼저. 30일 넘게 지난 행사는 뺀다", () => {
    const rows = buildFairDataRows(
      [
        fair({ id: "old", slug: "a", name: "새해 준비상점", startDate: "2026-12-04", endDate: "2026-12-06", floorplan: true, booths: 261 }),
        fair({ id: "older", slug: "b", name: "서울디자인페스티벌", startDate: "2026-11-26", endDate: "2026-11-29" }),
        fair({ id: "late", slug: "c", name: "문구전", startDate: "2026-12-19", endDate: "2026-12-20" }),
        fair({}),
      ],
      TODAY,
    );
    expect(rows.map((r) => [r.slug, r.ended])).toEqual([
      ["hometabledeco-2026", false],
      ["c", false],
      ["a", true],
      ["b", true],
    ]);
    expect(rows[2].verdict).toMatchObject({ label: "준비됨", sub: "끝난 뒤" });
    expect(rows[2].meta).toContain("끝남");
    expect(keepEnded("2026-11-07", TODAY)).toBe(true);
    expect(keepEnded("2026-11-06", TODAY)).toBe(false);
  });

  it("머리: D-7이 7일 안이거나 지났는데 준비 안 된 행사만", () => {
    const rows = buildFairDataRows(
      [fair({}), fair({ id: "c", slug: "c", name: "문구전", startDate: "2026-12-19", endDate: "2026-12-20" }), fair({ id: "far", slug: "far", name: "먼 행사", startDate: "2027-01-30", endDate: "2027-01-31" }), fair({ id: "ok", slug: "ok", floorplan: true, booths: 10 })],
      TODAY,
    );
    expect(d7Pending(rows, TODAY)).toEqual([
      { name: "홈테이블데코페어", due: "2026-12-10" },
      { name: "문구전", due: "2026-12-12" },
    ]);
  });
});
