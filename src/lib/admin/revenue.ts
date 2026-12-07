// 관리자 > 수익과 B2B(2026-12-07 PRD 인터뷰 12, 시안 A). 순수 상수.
//
// 출처: Roam-design docs/content/marketing/ROAM_B2B_MONETIZATION_LEGAL_MANUAL.md(master f67f96c).
// 서버는 Roam-design 레포를 읽지 못해(비공개, 배포 번들 밖) 필요한 표만 여기로 옮겼다. 매뉴얼이 바뀌면 같이 고친다.
// 매뉴얼 머리말대로 단가와 사업 판단은 "제안"(Ted 결정 전), 세무와 법률은 "가설"(자문 전)이다. 화면도 그렇게 적는다.
// 매출, 계약, 영수증 기록은 아직 없다. 숫자를 지어내지 않는다.

export const MANUAL_SOURCE = {
  repo: "Roam-design",
  path: "docs/content/marketing/ROAM_B2B_MONETIZATION_LEGAL_MANUAL.md",
  commit: "f67f96c",
} as const;

/** §4-3 표준 진행 절차 7단계. 기한은 매뉴얼의 기한 칸 그대로. */
export const SALES_STAGES = [
  { no: 1, key: "contact", label: "컨택", output: "DM이나 메일 1통", due: null },
  { no: 2, key: "first-talk", label: "첫 대화", output: "상대의 목적 파악", due: "3일 안에 답이 없으면 한 번만 다시" },
  { no: 3, key: "one-pager", label: "원페이저", output: "A4 1장: 무엇을, 언제, 얼마, 우리 규칙 4줄", due: "회신 뒤 2일" },
  { no: 4, key: "terms", label: "조건 합의", output: "게재 위치, 기간, 수정 횟수, 성과 리포트, 표시 문구", due: "통화 1회와 메일 확정" },
  { no: 5, key: "quote", label: "견적", output: "견적서와 상대의 진행 회신", due: "합의 뒤 1일" },
  { no: 6, key: "production", label: "제작 게재", output: "원고 확인 메일, 게재 링크", due: "선금 뒤, 계약 뒤 7~10일" },
  { no: 7, key: "report", label: "결과 리포트", output: "도달, 클릭, 저장, 문의 수와 다음 제안", due: "게재 7일 뒤" },
] as const;
export type SalesStageKey = (typeof SALES_STAGES)[number]["key"];

/**
 * §3-3 단가표(2026-11 기준, 부가세 별도, 제안). 시안 A처럼 브랜드 카드(명단, 검색 노출)와 데이터 리포트는 뺐다.
 * 브랜드 카드는 §0-1에서 "지금은 팔지 않는 쪽을 제안"이라 Ted가 정하기 전이고, 데이터 리포트는 "아직 팔면 안 된다"(§2-5).
 */
export const PRICE_ROWS: { product: string; pilot: string | null; early: string | null; growth: string | null }[] = [
  { product: "브랜드 소개 1편(아티클)", pilot: "0원과 사진, 제품", early: "20만~30만 원", growth: "30만~50만 원" },
  { product: "같은 편의 SNS 확장", pilot: "포함", early: "+5만~10만 원", growth: "+10만~20만 원" },
  { product: "행사 단위 패키지(브랜드 3~5곳)", pilot: null, early: null, growth: "50만~150만 원" },
  { product: "주최사 공식 가이드", pilot: null, early: null, growth: "100만~500만 원 이상" },
];
export const PRICE_NOTE = "브랜드 카드(명단, 검색 노출)와 스폰서드 부스는 팔지 Ted가 정하기 전이라 뺐어요. 20만 원 아래 유료는 받지 않자는 하한도 제안이에요(§3-3).";

/** §5-9 세무 달력과 §5-3의 등록 판단 시점. 모두 가설(자문 전). */
export const TAX_CALENDAR: { when: string; what: string; who: string }[] = [
  { when: "매월 10일", what: "상대가 우리 대금의 원천징수분을 납부", who: "상대(지급자)" },
  { when: "지급 다음 달 말일", what: "간이지급명세서 제출", who: "상대(지급자)" },
  { when: "1월 25일", what: "부가세 확정신고(간이과세자)", who: "우리(등록 뒤)" },
  { when: "1월", what: "통신판매업 등록면허세(신고한 경우)", who: "우리" },
  { when: "2027-01-29", what: "캠프 끝. 이 뒤에 사업자등록을 판단하자는 제안(§5-3)", who: "Ted" },
  { when: "5월", what: "종합소득세 신고(3.3% 받은 소득 포함). 놓치면 무신고 가산세 20%", who: "우리" },
  { when: "7월 25일", what: "부가세(일반과세자 1기)", who: "우리(해당 시)" },
  { when: "수시", what: "원천징수영수증 수집, 계약 메일 보관", who: "우리" },
];
export const TAX_NOTE = "법률과 세무 내용은 자문 전 가설이에요(매뉴얼 머리말). 운영기관이나 세무사가 확인하면 고쳐요.";
