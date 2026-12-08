import { describe, expect, it } from "vitest";
import { groupByTopic, maskAuthor, maskPersonal, vocTags } from "./view";
import type { VocFeedback } from "@/lib/types";

describe("개인 정보 가리기(목록)", () => {
  it("보낸 분은 앞 두 글자만", () => {
    expect(maskAuthor("@visitor_kim")).toBe("@vi***");
    expect(maskAuthor("hello@brand.kr")).toBe("he***@brand.kr");
    expect(maskAuthor("김로미")).toBe("김로***");
    expect(maskAuthor(null)).toBeNull();
    expect(maskAuthor("  ")).toBeNull();
  });

  it("미리보기 글의 메일, 전화번호, @계정을 가린다", () => {
    expect(maskPersonal("연락은 a.b@gmail.com이나 010-1234-5678로, @visitor_kim 님")).toBe("연락은 (메일 주소)이나 (전화번호)로, @vi*** 님");
    expect(maskPersonal("01012345678")).toBe("(전화번호)");
    expect(maskPersonal("부스 A-12는 몇 시에 여나요?")).toBe("부스 A-12는 몇 시에 여나요?");
  });
});

describe("꼬리표", () => {
  const base: VocFeedback = {
    id: "1",
    createdAt: "2026-12-08T05:20:00Z",
    source: "instagram",
    entry: null,
    platform: null,
    appVersion: null,
    exhibitionSlug: null,
    screen: null,
    userId: null,
    deviceId: null,
    text: "몇 시까지 하나요?",
    status: "new",
    tags: [],
    sourceRef: "c1",
    addedBy: "ai",
    author: "@visitor_kim",
    removedAt: null,
    removedBy: null,
    topicCheckedAt: null,
  };
  it("앱 밖 출처는 보낸 분을 가려서, 옮긴 쪽을 보인다", () => {
    expect(vocTags(base, () => undefined)).toEqual([
      { name: "행사와 화면", value: "행사 없음" },
      { name: "보낸 분", value: "@vi***" },
      { name: "옮긴 쪽", value: "AI가 골라 옮김" },
    ]);
    expect(vocTags({ ...base, addedBy: "ted@roam.kr", author: null }, () => undefined).slice(1).map((t) => t.value)).toEqual(["모름", "사람이 골라 옮김"]);
  });
  it("브랜드 답장은 브랜드 이름을 그대로, 보낸 주소가 들어오면 가린다", () => {
    const b = { ...base, source: "brand_reply" as const };
    expect(vocTags({ ...b, author: "일미터" }, () => undefined)).toContainEqual({ name: "브랜드", value: "일미터" });
    const masked = vocTags({ ...b, author: "hello@brand.kr" }, () => undefined).find((t) => t.name === "브랜드");
    expect(masked?.value).not.toContain("hello@brand.kr");
  });
});

describe("주제 묶음(시안 B)", () => {
  const mk = (id: string, tag: string | null, source: VocFeedback["source"], slug: string | null): VocFeedback => ({
    id, createdAt: "2026-12-08T00:00:00Z", source, entry: null, platform: null, appVersion: null, exhibitionSlug: slug, screen: null,
    userId: null, deviceId: null, text: id, status: "new", tags: tag ? [tag] : [], sourceRef: null, addedBy: null, author: null,
    removedAt: null, removedBy: null, topicCheckedAt: null,
  });
  it("건수 많은 주제부터, 한 건짜리는 기타, 주제 없음은 맨 뒤. 출처와 행사별로 센다", () => {
    const g = groupByTopic(
      [mk("1", "지도 로딩", "app", "a"), mk("2", "지도 로딩", "instagram", "a"), mk("3", "지도 로딩", "app", null), mk("4", "가격", "survey", null), mk("5", null, "app", null), mk("6", "로그인", "app", null), mk("7", "로그인", "app", null)],
      (s) => (s === "a" ? "새해 준비상점" : undefined),
    );
    expect(g.map((x) => [x.topic, x.ids.length])).toEqual([["지도 로딩", 3], ["로그인", 2], ["기타", 1], ["주제 아직 없음", 1]]);
    expect(g[0].sources).toEqual([{ name: "앱 안 의견", count: 2 }, { name: "인스타 댓글", count: 1 }]);
    expect(g[0].fairs).toEqual([{ name: "새해 준비상점", count: 2 }, { name: "행사 없음", count: 1 }]);
  });
});
