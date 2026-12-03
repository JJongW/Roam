// 박람회 어댑터 모양. 박람회 하나에만 맞는 규칙(주최 측 분류 → A축 씨앗, 분류 이름)은 여기 모양으로 어댑터 파일에만 둔다.
// 핵심(narrow, run, prompt, validate)은 박람회 id, slug, 분류 이름을 모른다. 박람회를 넘는 취향 언어가 한 박람회에 휘지 않게 하려는 것이다.
// 설계: docs/decisions/2026-12-03_태그-학습-고리.md

export interface FairAdapter {
  /** 어댑터 이름(드라이런 기록과 평가 결과에 남는다). 빈 어댑터는 "none". */
  id: string;
  /** 이 어댑터를 쓰는 박람회 id(운영 DB exhibition.id). */
  exhibitionIds: string[];
  /** 이 어댑터를 쓰는 박람회 slug(브랜드 파일 data/brands/<slug>.json). */
  slugs: string[];
  /**
   * 주최 측 분류 → A축 씨앗(Google 분류 id). 키는 부스 분류 slug(booth.tags)와 브랜드 파일의 한글 분류 이름 둘 다 받는다.
   * 메뉴에 씨앗에서 두 단 아래까지 넣는다. 씨앗이 없는 분류는 낱말 맞추기만으로 메뉴를 만든다.
   */
  categorySeeds: Record<string, string[]>;
  /** 부스 분류 slug → 주최 측이 붙인 분류 이름(근거로 보여 줄 말). 한글 키는 그 자체가 이름이다. */
  categoryNames: Record<string, string>;
  /**
   * 모델이 "무엇" 태그를 못 찾았을 때 분류만 보고 붙이는 씨앗. 없으면 categorySeeds를 그대로 쓴다.
   * 메뉴 씨앗보다 좁게 둘 수 있다.
   */
  fallbackSeeds: Record<string, string[]>;
}

/** 모르는 박람회: 분류 씨앗 없이 낱말 맞추기와 B축 기본만으로 메뉴를 만든다. */
export const EMPTY_ADAPTER: FairAdapter = Object.freeze({
  id: "none",
  exhibitionIds: [],
  slugs: [],
  categorySeeds: {},
  categoryNames: {},
  fallbackSeeds: {},
}) as FairAdapter;
