// UI 29 평가 경험(2026-12-13 Ted 결정): E5 당일 "하나만 꼽기" + E3 나중 "넘기며 고르기".
// 새 저장 칸은 없다. E5 꼽기는 그 부스 verdict=good, E3는 verdict 그대로. 위로 넘김, "기억이 안 나요",
// 꼽지 않음은 아무것도 저장하지 않는다(무반응은 싫어요가 아니다, 브랜드 규칙 §4).
// 이 브라우저에만 두는 것은 "이미 넘긴 곳"(다시 묻지 않으려고)과 "이번 박람회에 꼽았는지"뿐이다. 둘 다 평가가 아니다.
// 결정 근거: Roam-design docs/decisions/2026-12-13_UI29-평가-경험-경우의-수.md
import { isVisited, type BoothRecord, type VerdictValue } from "@/lib/stores/visit";

type BoothLike = { id: string; kind?: string | null };

/** 이 박람회에서 다녀온 곳(먼저 다녀온 순). E5 목록이 쓴다. */
export function visitedHere<T extends BoothLike>(
  booths: T[],
  records: Record<string, BoothRecord>,
): T[] {
  return booths
    .filter((b) => b.kind !== "facility" && isVisited(records[b.id]))
    .sort((a, b) => (records[a.id]?.visitedAt ?? "").localeCompare(records[b.id]?.visitedAt ?? ""));
}

/**
 * E3 넘길 카드: 다녀왔고 평가가 없고, 전에 위로 넘기거나 "기억이 안 나요"로 지나간 적 없는 곳.
 * 앞에서 답한 곳은 다시 묻지 않는다(결정 문서 9절).
 */
export function swipeDeck<T extends BoothLike>(
  booths: T[],
  records: Record<string, BoothRecord>,
  passed: ReadonlySet<string>,
): T[] {
  return visitedHere(booths, records).filter((b) => !records[b.id]?.verdict && !passed.has(b.id));
}

/** 같은 값을 다시 넣으면 풀리는 setVerdict(토글)를 피해, 평가를 그 값으로 둔 새 기록. */
export function withVerdict(r: BoothRecord | undefined, v: VerdictValue): BoothRecord {
  return { ...r, visited: true, verdict: v };
}

/** E5 한 줄 메모. 이미 메모가 있으면 지우지 않고 아래 줄에 붙인다. */
export function withPickMemo(r: BoothRecord | undefined, memo: string): BoothRecord {
  const add = memo.trim();
  if (!add) return { ...r };
  const old = r?.memo?.trim();
  return { ...r, memo: old ? `${old}\n${add}` : add };
}

/** E5 한 줄 메모 길이(Figma 29-05 E5-2 "0 / 30"). */
export const PICK_MEMO_MAX = 30;

export interface RateState {
  /** E3에서 위로 넘기거나 "기억이 안 나요"를 누른 곳. 평가가 아니다. */
  passed: string[];
  /** E5에서 꼽은 곳. 꼽았으면 이번 박람회에서 다시 묻지 않는다. */
  pickedId: string | null;
  /** E6 하트 묻기를 이 박람회에서 이미 했는지(다 했어요, 나중에 할게요). 박람회마다 한 번. */
  heartAsked: boolean;
}

const EMPTY: RateState = { passed: [], pickedId: null, heartAsked: false };
const key = (slug: string) => `roam.rate.${slug}`;

export function readRateState(slug: string): RateState {
  try {
    const raw = window.localStorage.getItem(key(slug));
    if (!raw) return { ...EMPTY };
    const v = JSON.parse(raw) as Partial<RateState>;
    return {
      passed: Array.isArray(v.passed) ? v.passed.filter((x): x is string => typeof x === "string") : [],
      pickedId: typeof v.pickedId === "string" ? v.pickedId : null,
      heartAsked: v.heartAsked === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function updateRateState(slug: string, f: (s: RateState) => RateState): RateState {
  const next = f(readRateState(slug));
  try {
    window.localStorage.setItem(key(slug), JSON.stringify(next));
  } catch {
    /* 저장이 막혀도 화면은 이어 간다(다음에 한 번 더 물을 뿐) */
  }
  return next;
}

/** 박람회 끝난 날부터 지난 날 수(W-25). 시간대를 타지 않게 날짜 문자열로만 센다. */
export function daysAfterEnd(endDate: string, today: string): number {
  const d = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  return Math.round((d(today) - d(endDate)) / 86_400_000);
}
