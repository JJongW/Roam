import { describe, expect, it } from "vitest";
import {
  SHORT_SUMMARY_MAX_CHARS,
  boothTagLine,
  generatedSummaryIssues,
  pickShortSummaryMaterial,
  planShortSummaryAction,
  resolveShortLine,
  shortSummaryIssues,
} from "./short-summary";

const row = (over: Partial<{ text: string; hidden: boolean; issues: string[]; tagLine: string | null }> = {}) => ({
  text: "손으로 빚은 도자기 그릇과 컵을 만들어요.",
  hidden: false,
  issues: [],
  tagLine: "도자기, 테이블웨어",
  ...over,
});

describe("shortSummaryIssues — 브랜드 규칙과 길이", () => {
  it("해요체 한 문장은 통과", () => {
    expect(shortSummaryIssues("손으로 빚은 도자기 그릇과 컵을 만들어요.")).toEqual([]);
    expect(shortSummaryIssues("제주 귤로 잼을 만드는 브랜드예요. 시식도 할 수 있어요")).toEqual([]);
  });

  it("빈 글", () => {
    expect(shortSummaryIssues("  ")).toEqual(["요약이 비어 있어요"]);
  });

  it('"전시"는 걸리고 장소 고유명사와 낱말 속 "전시"는 통과', () => {
    expect(shortSummaryIssues("작품을 전시하는 공방이에요.").join()).toContain("전시");
    expect(shortSummaryIssues("디자인 에이전시가 만든 문구예요.")).toEqual([]);
    expect(shortSummaryIssues("킨텍스 제2전시장에서 만나는 그릇 브랜드예요.")).toEqual([]);
  });

  it("가운뎃점", () => {
    expect(shortSummaryIssues("그릇·컵을 만들어요.").join()).toContain("가운뎃점");
  });

  it("합니다체와 반말과 명사형 끝", () => {
    expect(shortSummaryIssues("도자기 그릇을 만듭니다.").join()).toContain("해요체");
    expect(shortSummaryIssues("도자기 그릇을 만든다.").join()).toContain("해요체");
    expect(shortSummaryIssues("도자기 그릇 공방").join()).toContain("해요체");
  });

  it("권유, 전하는 말, 단정, 느낌표", () => {
    expect(shortSummaryIssues("그릇을 꼭 구경해 보세요.").join()).toContain("권하는");
    expect(shortSummaryIssues("그릇이 인기래요. 잘 팔렸대요.").join()).toContain("전하는");
    expect(shortSummaryIssues("무조건 가 볼 만한 곳이에요.").join()).toContain("무조건");
    expect(shortSummaryIssues("그릇을 만들어요!").join()).toContain("느낌표");
    expect(shortSummaryIssues("기다림을 기대요.")).toEqual([]);
  });

  it("길이와 문장 수", () => {
    const long = `${"가".repeat(SHORT_SUMMARY_MAX_CHARS)}요.`;
    expect(shortSummaryIssues(long).join()).toContain("너무 길어요");
    expect(shortSummaryIssues("그릇이에요. 컵이에요. 접시예요.").join()).toContain("문장이 3개");
  });

  it("호칭, 1인칭, 연락처, 회차", () => {
    expect(shortSummaryIssues("여러분을 위한 그릇이에요.").join()).toContain("방문객");
    expect(shortSummaryIssues("저희가 만든 그릇이에요.").join()).toContain("자기를");
    expect(shortSummaryIssues("@roam 계정의 그릇이에요.").join()).toContain("인스타");
    expect(shortSummaryIssues("이번 페어에 처음 나온 그릇이에요.").join()).toContain("회차");
  });
});

describe("generatedSummaryIssues — 모델이 쓴 글은 원문에 없는 말도 본다", () => {
  it("원문에 없는 숫자와 영문", () => {
    const issues = generatedSummaryIssues({
      text: "Since 2010 도자기를 빚는 공방이에요.",
      original: "손으로 도자기를 빚는 공방입니다.",
    });
    expect(issues.join()).toContain("원문에 없는 숫자");
    expect(issues.join()).toContain("원문에 없는 영문");
  });

  it("짧게 줄인 것은 걸지 않는다(소개 게이트의 길이 비율을 뺀다)", () => {
    const original = "손으로 빚은 도자기 그릇과 컵을 만드는 공방입니다. ".repeat(10);
    expect(generatedSummaryIssues({ text: "손으로 빚은 도자기 그릇과 컵을 만들어요.", original })).toEqual([]);
  });

  it("브랜드 이름(지킬 말)의 영문은 원문에 없어도 된다", () => {
    expect(
      generatedSummaryIssues({ text: "Studio Siso가 빚은 그릇이에요.", original: "그릇을 빚습니다.", protectedTerms: ["Studio Siso"] }),
    ).toEqual([]);
  });
});

describe("pickShortSummaryMaterial — 부스 화면 소개 순서와 같다", () => {
  it("브랜드가 보낸 소개 > Roam 소개 > 저작 요약 > 원문", () => {
    expect(pickShortSummaryMaterial({ brandIntro: { text: "보낸 글", source: "brand_sent" }, enrichmentSummary: "요약", blurb: "원문", blurbIsReal: true }))
      .toEqual({ text: "보낸 글", source: "brand_sent" });
    expect(pickShortSummaryMaterial({ brandIntro: { text: "Roam 글", source: "roam" }, blurbIsReal: false })).toEqual({ text: "Roam 글", source: "brand" });
    expect(pickShortSummaryMaterial({ enrichmentSummary: "요약", blurb: "원문", blurbIsReal: true })).toEqual({ text: "요약", source: "summary" });
    expect(pickShortSummaryMaterial({ blurb: "원문", blurbIsReal: true })).toEqual({ text: "원문", source: "original" });
  });

  it("시드 합성 소개뿐이면 재료 없음", () => {
    expect(pickShortSummaryMaterial({ blurb: "A01 부스입니다.", blurbIsReal: false })).toBeNull();
    expect(pickShortSummaryMaterial({ blurbIsReal: false })).toBeNull();
  });
});

describe("boothTagLine", () => {
  it("쉼표로 잇고, 같은 이름은 한 번, 가운뎃점은 쉼표로, 세 개까지", () => {
    expect(boothTagLine(["도자기", "도자기", "일상·감성", null, "", "컵", "접시"])).toBe("도자기, 일상, 감성, 컵");
    expect(boothTagLine([null, " "])).toBeNull();
  });
});

describe("resolveShortLine — API가 내보낼 한 줄", () => {
  it("통과한 요약", () => {
    expect(resolveShortLine(row(), { categoryName: "리빙" })).toEqual({ text: "손으로 빚은 도자기 그릇과 컵을 만들어요.", kind: "summary" });
  });

  it("숨긴 요약은 태그 한 줄", () => {
    expect(resolveShortLine(row({ hidden: true }), { categoryName: "리빙" })).toEqual({ text: "도자기, 테이블웨어", kind: "tags" });
  });

  it("만들 때 검사에 걸린 요약은 태그 한 줄", () => {
    expect(resolveShortLine(row({ issues: ["원문에 없는 숫자가 생겼어요: 2010"] }), {})?.kind).toBe("tags");
  });

  it("지금 규칙에 걸리는 요약(규칙이 엄해진 뒤)도 태그 한 줄", () => {
    expect(resolveShortLine(row({ text: "그릇을 만듭니다." }), {})?.kind).toBe("tags");
  });

  it("줄이 없으면(0104 전, 스크립트 전) 분류 이름", () => {
    expect(resolveShortLine(null, { categoryName: "리빙" })).toEqual({ text: "리빙", kind: "tags" });
    expect(resolveShortLine(row({ text: "", tagLine: null }), { categoryName: "리빙" })).toEqual({ text: "리빙", kind: "tags" });
  });

  it("보일 것이 없으면 undefined", () => {
    expect(resolveShortLine(null, {})).toBeUndefined();
  });
});

describe("planShortSummaryAction — 스크립트가 부스 하나에 할 일", () => {
  const base = { text: "그릇을 만들어요.", origin: "auto" as const, hidden: false, tagLine: null, inputHash: "h1" };
  it("줄이 없고 재료가 있으면 write", () => {
    expect(planShortSummaryAction({ row: null, materialHash: "h1", tagLine: null })).toBe("write");
  });
  it("소개가 바뀌면 write, 같으면 same, --force면 write", () => {
    expect(planShortSummaryAction({ row: base, materialHash: "h2", tagLine: null })).toBe("write");
    expect(planShortSummaryAction({ row: base, materialHash: "h1", tagLine: null })).toBe("same");
    expect(planShortSummaryAction({ row: base, materialHash: "h1", tagLine: null, force: true })).toBe("write");
  });
  it("사람이 고치거나 숨긴 줄은 소개가 바뀌어도, --force여도 글을 건드리지 않는다", () => {
    expect(planShortSummaryAction({ row: { ...base, origin: "edited" }, materialHash: "h2", tagLine: null, force: true })).toBe("keep");
    expect(planShortSummaryAction({ row: { ...base, hidden: true }, materialHash: "h2", tagLine: "도자기" })).toBe("tagline");
  });
  it("재료가 없어지면 자동 요약을 비운다, 원래 없었으면 태그 한 줄만", () => {
    expect(planShortSummaryAction({ row: base, materialHash: null, tagLine: null })).toBe("clear");
    expect(planShortSummaryAction({ row: null, materialHash: null, tagLine: null })).toBe("same");
    expect(planShortSummaryAction({ row: null, materialHash: null, tagLine: "도자기" })).toBe("tagline");
  });
});
