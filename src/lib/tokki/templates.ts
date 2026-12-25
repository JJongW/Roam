// 할 일 틀(0081). 박람회마다 깔리는 할 일 묶음. 순수.
//
// 틀은 DB(ops_template)에 두고 어드민 /admin/tasks/templates에서 고친다(2026-12-02 Ted
// "템플릿을 캘린더랑 일정이 다 있고, 이거를 조정하거나 선택할 수 있게").
// 여기 상수는 처음 셋의 원본이다 — 마이그레이션 0081 seed와 같은 값이고, mock 저장소가 이것으로 시작한다.
// 이미 운영 DB에 들어간 뒤에는 이 상수를 고쳐도 DB가 바뀌지 않는다. 고치기는 어드민에서 한다.
// 설계: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
import { addDays } from "./dates";
import { TOKKI_RECIPE } from "./recipe";
import type { Exhibition, OpsTemplate, OpsTemplateStep } from "@/lib/types";

/** 처음 셋의 id. 마이그레이션 seed와 같다. */
export const TPL_BIG = "tpl-big";
export const TPL_SMALL = "tpl-small";
export const TPL_MAP = "tpl-map";

const step = (key: string): OpsTemplateStep => {
  const s = TOKKI_RECIPE.find((r) => r.key === key);
  if (!s) throw new Error(`추천 틀에 없는 열쇠: ${key}`);
  return { key: s.key, title: s.title, from: s.from, offset: s.offset };
};

/**
 * 처음 셋(2026-12-02 Ted가 이름과 들어갈 일을 정했고, 단계와 D-n은 지금 추천 틀에서 가져왔다).
 * - 큰 박람회: 지금 추천 틀 그대로(Ted "지금 recipe가 여기에 해당"). 카드뉴스는 기획(D-10)과 게시(D-3) 두 단계다.
 * - 작은 박람회: 인입, 소개 1편, 배치도, 회고. 연락과 현장 점검은 뺐다(Ted가 적은 넷만).
 *   소개 1편은 기획과 게시를 한 줄로 합쳐 게시일(D-3)을 마감으로 뒀다. 8시 알림이 마감 사흘 전부터 싣는다.
 * - 지도만: 인입, 배치도.
 * 같은 일은 큰 박람회와 같은 열쇠와 D-n을 쓴다(인입 D-30, 배치도 D-7, 회고 끝난 날+2). 인입 시점은 박람회 크기가 아니라
 * 참가 명단이 나오는 때에 달려 있어서 줄이지 않았다.
 */
export const TOKKI_SEED_TEMPLATES: readonly Pick<OpsTemplate, "id" | "name" | "steps" | "isDefault" | "position">[] = [
  {
    id: TPL_BIG,
    name: "큰 박람회",
    isDefault: true,
    position: 0,
    steps: TOKKI_RECIPE.map((r) => step(r.key)),
  },
  {
    id: TPL_SMALL,
    name: "작은 박람회",
    isDefault: false,
    position: 1,
    steps: [step("D-30"), step("D-7"), { key: "D-3", title: "소개 카드뉴스 1편 게시", from: "start", offset: -3 }, step("D+2")],
  },
  {
    id: TPL_MAP,
    name: "지도만",
    isDefault: false,
    position: 2,
    steps: [step("D-30"), step("D-7")],
  },
];

/**
 * 12-22 틀 실값 초안(마이그레이션 0113과 같은 값, 테스트가 둘이 같은지 본다). 근거는 docs/decisions/2026-12-22_달력토끼-1차.md "틀 실값".
 * - 풀 참여(기획서 01 §5.2 모듈 ①~⑤), 커버만(①+⑤). 새 박람회의 기본 틀은 풀 참여.
 * - 날짜는 2026-12-05 Ted 결정(D-21 연락 시작, D-14 행사 카드뉴스, D-7 배치도 카드와 서비스 준비 완료)이 먼저고,
 *   그 결정에 없는 단계(인입, 기획, 브랜드 모음 마감, 현장, 회고)는 기획서 표를 그 일정 앞뒤로 맞췄다.
 * - 담당은 기획서 표의 자리 표시(게시와 현장은 Ted, 나머지 문무)를 따랐고, 행사 올리기는 Ted만 하는 일이라 Ted(0101).
 * 운영 DB에 들어간 뒤에는 어드민 틀 화면에서 고친다. 이 상수를 고쳐도 DB는 바뀌지 않는다.
 */
export const TPL_FULL = "tpl-full";
export const TPL_COVER = "tpl-cover";

const s1222 = (key: string, title: string, from: "start" | "end", offset: number, assignee: string): OpsTemplateStep => ({ key, title, from, offset, assignee });

const STEPS_1222 = {
  intake: s1222("intake", "참가 브랜드 인입", "start", -24, "문무"),
  contact: s1222("contact", "브랜드 연락 시작", "start", -21, "문무"),
  cardPlan: s1222("card-plan", "카드뉴스 기획", "start", -17, "문무"),
  cardFair: s1222("card-fair", "행사 소개 카드뉴스 게시", "start", -14, "Ted"),
  cardBrands: s1222("card-brands", "브랜드 모음 카드뉴스 게시", "start", -8, "Ted"),
  booths: s1222("booths", "배치도 확인과 부스 올리기", "start", -7, "문무"),
  cardMap: s1222("card-map", "배치도 소개 카드뉴스 게시", "start", -7, "Ted"),
  open: s1222("open", "행사 올리기와 서비스 확인", "start", -7, "Ted"),
  onsite: s1222("onsite", "현장 점검", "start", 0, "Ted"),
  recap: s1222("recap", "회고와 지표", "end", 2, "문무"),
} as const;

export const TOKKI_TEMPLATES_1222: readonly (Pick<OpsTemplate, "id" | "name" | "steps" | "position"> & { makeDefault: boolean })[] = [
  {
    id: TPL_FULL,
    name: "풀 참여",
    position: -2,
    makeDefault: true,
    steps: [
      STEPS_1222.intake,
      STEPS_1222.contact,
      STEPS_1222.cardPlan,
      STEPS_1222.cardFair,
      STEPS_1222.cardBrands,
      STEPS_1222.booths,
      STEPS_1222.cardMap,
      STEPS_1222.open,
      STEPS_1222.onsite,
      STEPS_1222.recap,
    ],
  },
  {
    id: TPL_COVER,
    name: "커버만",
    position: -1,
    makeDefault: false,
    steps: [STEPS_1222.intake, STEPS_1222.booths, STEPS_1222.open, STEPS_1222.recap],
  },
];

/** "D-30", "D-day", "D+2"(시작일 기준), "끝난 날+2", "끝난 날"(마지막 날 기준). 화면과 슬랙 설명에 쓴다. */
export function stepLabel(s: Pick<OpsTemplateStep, "from" | "offset">): string {
  if (s.from === "start") return s.offset === 0 ? "D-day" : s.offset < 0 ? `D${s.offset}` : `D+${s.offset}`;
  if (s.offset === 0) return "끝난 날";
  return s.offset < 0 ? `끝난 날${s.offset}` : `끝난 날+${s.offset}`;
}

/** 단계 하나의 마감일. */
export function stepDue(s: Pick<OpsTemplateStep, "from" | "offset">, fair: Pick<Exhibition, "startDate" | "endDate">): string {
  const start = fair.startDate.slice(0, 10);
  const end = (fair.endDate || fair.startDate).slice(0, 10);
  return addDays(s.from === "start" ? start : end, s.offset);
}

/** 기본 틀. 표시가 없으면 순서상 첫 틀. 틀이 하나도 없으면 null. */
export function defaultTemplate<T extends Pick<OpsTemplate, "isDefault" | "position">>(templates: T[]): T | null {
  return templates.find((t) => t.isDefault) ?? [...templates].sort((a, b) => a.position - b.position)[0] ?? null;
}

/**
 * 새로 더한 단계에 열쇠를 붙인다. 이미 열쇠가 있으면 그대로 둔다(이름이나 D-n을 바꿔도 같은 단계다).
 * 새 열쇠는 "s1", "s2"…로 틀 안에서 겹치지 않게.
 */
export function assignStepKeys(steps: (Omit<OpsTemplateStep, "key"> & { key?: string | null })[]): OpsTemplateStep[] {
  const used = new Set(steps.map((s) => s.key).filter((k): k is string => !!k));
  let n = 1;
  const owner = (s: { assignee?: string | null }) => (s.assignee?.trim() ? { assignee: s.assignee.trim() } : {});
  return steps.map((s) => {
    if (s.key) return { key: s.key, title: s.title, from: s.from, offset: s.offset, ...owner(s) };
    while (used.has(`s${n}`)) n += 1;
    const key = `s${n}`;
    used.add(key);
    return { key, title: s.title, from: s.from, offset: s.offset, ...owner(s) };
  });
}
