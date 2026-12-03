// 새해 준비상점 2026 어댑터. 이 박람회의 주최 측 분류(ny-* slug와 한글 이름)만 여기 둔다.
// 값은 2026-12-03 시범 때 narrow.ts에 있던 것을 그대로 옮겼다(동작 같음).
import type { FairAdapter } from "./types";

const STATIONERY = ["g:922", "g:2559", "g:16"];
const CALENDAR = ["g:927", "g:922"];
const MEDIA = ["g:783"];
const HOBBY_WELLNESS = ["g:5710", "g:990", "g:491"];
const LIFE_HEALTH = ["g:469", "g:696"];

export const NEWYEAR_STORE_2026: FairAdapter = {
  id: "newyear-store-2026",
  exhibitionIds: ["exh_newyear_store_2026"],
  slugs: ["newyear-store-2026"],
  categorySeeds: {
    "ny-stationery": STATIONERY,
    "새해 문구전": STATIONERY,
    "ny-calendar": CALENDAR,
    캘린더전: CALENDAR,
    "ny-book": MEDIA,
    "새해 도서전": MEDIA,
    "ny-hobby-wellness": HOBBY_WELLNESS,
    "취미/웰니스": HOBBY_WELLNESS,
    "ny-life-health": LIFE_HEALTH,
    "생활/건강": LIFE_HEALTH,
    "ny-language": MEDIA,
    "외국어/학습": MEDIA,
    "ny-finance": MEDIA,
    "재테크/금융": MEDIA,
    "ny-worry": MEDIA,
    "불안/걱정": MEDIA,
  },
  categoryNames: {
    "ny-stationery": "새해 문구전",
    "ny-calendar": "캘린더전",
    "ny-book": "새해 도서전",
    "ny-hobby-wellness": "취미/웰니스",
    "ny-life-health": "생활/건강",
    "ny-language": "외국어/학습",
    "ny-finance": "재테크/금융",
    "ny-worry": "불안/걱정",
  },
  // 취미/웰니스는 분류만으로는 취미와 창작만 붙이고, 운동과 피트니스(g:990), 건강 관리(g:491)는
  // 메뉴에만 남겨 소개 글에 운동이나 건강 얘기가 있을 때 모델이 고르게 한다
  // (12-03 시험: 팬 서비스 피켓, 불교 소품 번뇌상사에 운동, 건강 태그가 붙음. Ted "분류 더 쪼개자").
  fallbackSeeds: {
    "ny-hobby-wellness": ["g:5710"],
    "취미/웰니스": ["g:5710"],
  },
};
