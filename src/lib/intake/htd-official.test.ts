import { describe, expect, it } from "vitest";
import {
  buildHtdBrandsFile,
  carryHtdPreviousNames,
  htdPavilionKeyTail,
  pickHtdPavilionLine,
  normalizeHtdInstagram,
  pickHtdCategory,
  pickHtdInstagram,
  pickHtdParticipationType,
  pickHtdWebsite,
  type HtdAlgoliaExhibitor,
} from "@/lib/intake/htd-official";

const row = (o: Partial<HtdAlgoliaExhibitor> = {}): HtdAlgoliaExhibitor => ({
  id: "exh-b4b0da48-f8fc-4dba-be99-f08ec11b1d80",
  organisationGuid: "org-2fc09cf9-83ef-4c41-9df3-27ed89f3518f",
  exhibitorName: "진주실크",
  companyName: "(주)실키안",
  ...o,
});

describe("normalizeHtdInstagram", () => {
  it("디렉터리의 흐트러진 모양에서 계정만 읽는다", () => {
    expect(normalizeHtdInstagram("https://www.https://www.instagram.com/hueum_official/")).toBe("https://www.instagram.com/hueum_official/");
    expect(normalizeHtdInstagram("https://www.instagram.com/l.gallery0153/ *405")).toBe("https://www.instagram.com/l.gallery0153/");
    expect(normalizeHtdInstagram("https://www.instargram.com/eladining")).toBe("https://www.instagram.com/eladining/");
    expect(normalizeHtdInstagram("https://www.instagram.com/gugu__2021?obrf=x")).toBe("https://www.instagram.com/gugu__2021/");
  });
  it("계정이 없으면 null", () => {
    expect(normalizeHtdInstagram("https://www.instagram.com")).toBeNull();
    expect(normalizeHtdInstagram("https://www.instagram.com/p/abc")).toBeNull();
    expect(normalizeHtdInstagram(null)).toBeNull();
  });
});

describe("pickHtdWebsite, pickHtdInstagram", () => {
  it("웹사이트 칸에 붙어 온 인스타는 웹사이트로 쓰지 않고 인스타로 쓴다", () => {
    const r = row({ website: "https://xhslink.com/m/4tk https://www.instagram.com/gugu__2021" });
    expect(pickHtdWebsite(r.website)).toBe("https://xhslink.com/m/4tk");
    expect(pickHtdInstagram(r)).toBe("https://www.instagram.com/gugu__2021/");
    expect(pickHtdWebsite("https://www.instagram.com/990craft/")).toBeNull();
  });
  it("소셜 칸의 INSTAGRAM이 먼저다", () => {
    const r = row({ website: "https://www.instagram.com/other/" });
    expect(pickHtdInstagram(r, { socialMedia: [{ name: "INSTAGRAM", url: "https://www.instagram.com/mine" }] })).toBe(
      "https://www.instagram.com/mine/",
    );
  });
  it("스킴 없는 주소와 꼬리 공백을 다듬는다", () => {
    expect(pickHtdWebsite("chedo.co.kr/\t")).toBe("https://chedo.co.kr/");
  });
});

describe("분류", () => {
  const r = row({
    exhibitorFilters: {
      카테고리: {
        lvl0: ["924544:1: HOMEDECO & LIFESTYLE", "882536:1: TOTAL LIVING & INTERIOR"],
        lvl1: ["924550:7: HOMEDECO & LIFESTYLE > 개인(디자이너/작가)"],
      },
    },
  });
  it("첫째 단의 첫 값을 분류로, 개인 작가 표시는 참가 구분으로", () => {
    expect(pickHtdCategory(r)).toBe("HOMEDECO & LIFESTYLE");
    expect(pickHtdParticipationType(r)).toBe("개인(디자이너/작가)");
    expect(pickHtdParticipationType(row())).toBeUndefined();
  });
});

describe("buildHtdBrandsFile", () => {
  const base = {
    exhibitionSlug: "hometabledeco-2026",
    sourceUrl: "https://www.hometabledeco.com/ko-kr/program/exhibitor_directory.html",
    detailUrlFormat: "https://www.hometabledeco.com/x/directory_detail.{0}.html",
    collectedAt: "2026-12-02",
  };
  it("소개는 원문 그대로, 출처는 상세 주소, 회사명이 다르면 company", () => {
    const { file } = buildHtdBrandsFile({
      ...base,
      rows: [row({ exhibitorDescription: "실크로 만듭니다. ", website: "https://jinjusilk.co.kr/" })],
      details: new Map([["exh-b4b0da48-f8fc-4dba-be99-f08ec11b1d80", { multilingual: [{ locale: "en-us", displayName: "JINJU SILK" }] }]]),
    });
    expect(file.brands[0]).toEqual({
      key: "htd-b4b0da48",
      name: "진주실크",
      company: "(주)실키안",
      aliases: ["JINJU SILK"],
      websiteUrl: "https://jinjusilk.co.kr/",
      intro: {
        text: "실크로 만듭니다.",
        status: "collected",
        source: "https://www.hometabledeco.com/x/directory_detail.org-2fc09cf9-83ef-4c41-9df3-27ed89f3518f.html",
      },
    });
  });
  it("주최 시험 계정과 기획 공간은 빼고, 대표 브랜드가 많은 줄은 다른 이름을 넣지 않는다. 홍콩관만 브랜드로 푼다", () => {
    const { file, excluded } = buildHtdBrandsFile({
      ...base,
      details: new Map(),
      rows: [
        row({ id: "exh-1", exhibitorName: "홈테이블데코페어", companyName: "RX KOREA 테스트 계정" }),
        row({ id: "exh-2", exhibitorName: "홈·테이블데코페어 x 더 메종", companyName: "홈·테이블데코페어 x 더 메종" }),
        row({ id: "exh-3", exhibitorName: "홍콩무역발전국: A, B", companyName: "HKTDC", representedBrands: ["A", "B", "C", "D"] }),
        row({ id: "exh-4", exhibitorName: "하이브코리아", companyName: "하이브코리아", representedBrands: ["브루클린"] }),
        row({ id: "exh-5", exhibitorName: "위켄즈", companyName: "위켄즈", representedBrands: ["Bitossi", "Kaan", "Nendo", "Vesta"] }),
      ],
    });
    expect(excluded.map((e) => e.why)).toEqual(["주최 측 시험 계정", "주최 측 기획 공간"]);
    expect(file.brands.map((b) => [b.key, b.name, b.aliases])).toEqual([
      ["htd-3", "홍콩무역발전국: A, B", undefined],
      ["htd-3-a", "A", undefined],
      ["htd-3-b", "B", undefined],
      ["htd-3-c", "C", undefined],
      ["htd-3-d", "D", undefined],
      ["htd-4", "하이브코리아", ["브루클린"]],
      ["htd-5", "위켄즈", undefined],
    ]);
  });
  it("홍콩관 브랜드는 공동관 소개의 그 브랜드 줄만 소개로, 분류는 공동관 것", () => {
    const { file } = buildHtdBrandsFile({
      ...base,
      details: new Map(),
      rows: [
        row({
          id: "exh-8e0dbbed-x",
          organisationGuid: "org-hk",
          exhibitorName: "홍콩무역발전국: Zentury, T STAMP, Bombol",
          companyName: "HKTDC 홍콩무역발전국",
          representedBrands: ["Zentury", "T STAMP", "Bombol"],
          exhibitorDescription: "11개 브랜드\n• T Stamp: 셀프인킹 스탬프\n• Zentury Group: 본차이나 테이블웨어 세트\n상담을 지원합니다.",
          exhibitorFilters: { 카테고리: { lvl0: ["1:1: HOMEDECO & LIFESTYLE"] } },
        }),
      ],
    });
    const [, zentury, tstamp, bombol] = file.brands;
    expect(zentury).toEqual({
      key: "htd-8e0dbbed-zentury",
      name: "Zentury",
      aliases: ["Zentury Group"],
      intro: { text: "Zentury Group: 본차이나 테이블웨어 세트", status: "collected", source: "https://www.hometabledeco.com/x/directory_detail.org-hk.html" },
      category: "HOMEDECO & LIFESTYLE",
    });
    expect(tstamp.aliases).toEqual(["T Stamp"]);
    expect(tstamp.intro?.text).toBe("T Stamp: 셀프인킹 스탬프");
    expect(bombol).toEqual({ key: "htd-8e0dbbed-bombol", name: "Bombol", category: "HOMEDECO & LIFESTYLE" });
  });
});

describe("홍콩관 도우미", () => {
  it("key 꼬리는 영문 소문자와 숫자", () => {
    expect(htdPavilionKeyTail("Römer & Bechtel")).toBe("romer-bechtel");
    expect(htdPavilionKeyTail("ditto ditto")).toBe("ditto-ditto");
  });
  it("소개 줄은 이름이 같거나 그 이름으로 시작할 때만", () => {
    expect(pickHtdPavilionLine("• CAMEL: 보온병", "CAMEL")).toEqual({ label: "CAMEL", text: "보온병" });
    expect(pickHtdPavilionLine("• CAMELIA: 꽃", "CAMEL")).toBeNull();
    expect(pickHtdPavilionLine(null, "CAMEL")).toBeNull();
  });
});

describe("carryHtdPreviousNames", () => {
  const file = (brands: { key: string; name: string; aliases?: string[] }[]) => ({
    version: "brands.v1" as const,
    exhibitionSlug: "hometabledeco-2026",
    source: { url: "https://www.hometabledeco.com/", collectedAt: "2026-12-14" },
    brands,
  });
  it("같은 key가 이름을 바꾸면 지난 이름을 aliases에 남기고, 명단에서 빠진 줄은 지우지 않는다", () => {
    const { file: next, renamed, kept } = carryHtdPreviousNames(
      file([{ key: "htd-3d47e6c4", name: "디에스피 이노베이션", aliases: ["VERNOX"] }, { key: "htd-new", name: "새 브랜드" }]),
      file([{ key: "htd-3d47e6c4", name: "베르녹스" }, { key: "htd-gone", name: "빠진 곳" }]),
    );
    expect(renamed).toEqual([{ key: "htd-3d47e6c4", from: "베르녹스", to: "디에스피 이노베이션" }]);
    expect(kept.map((b) => b.key)).toEqual(["htd-gone"]);
    expect(next.brands.map((b) => [b.key, b.aliases])).toEqual([
      ["htd-3d47e6c4", ["VERNOX", "베르녹스"]],
      ["htd-new", undefined],
      ["htd-gone", undefined],
    ]);
  });
});
