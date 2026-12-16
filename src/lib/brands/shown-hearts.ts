// 화면에 칠하는 하트 = 부스 하트 또는 그 부스를 낸 브랜드의 하트(2026-12-16 Ted 결정).
//
// 11-24 결정(부스 하트가 곧 브랜드 하트)의 화면 쪽이다. 지난 박람회에서 하트를 남긴 브랜드가 새 박람회에 나오면
// 그 부스도 같은 칠한 하트로 보인다. 따로 표시는 없다.
//
// 이 파일은 순수 계산만 한다. 저장은 하지 않는다 — 브랜드 하트 때문에 칠해진 부스에 부스 하트 줄(노트)을 새로 쓰지 않는다.
// 브랜드 하트가 빠지면 칠도 같이 빠져야 해서, 보여 줄 때마다 계산한다.
import { isHearted, type BoothRecord } from "@/lib/stores/visit";

/**
 * 하트로 칠할 브랜드 id.
 * - 브랜드 하트(로그인하면 계정 brand_heart, 아니면 이 브라우저에 직접 남긴 브랜드 하트)
 * - 하트 남긴 부스의 대표 브랜드(부스 → 브랜드를 아는 것만). 로그인 전에는 서버가 브랜드 하트를 만들지 않으므로 여기서 잇는다.
 */
export function brandIdsForDisplay(input: {
  brandHeartIds: Iterable<string>;
  records: Record<string, BoothRecord>;
  boothBrand: Record<string, string | null | undefined>;
}): Set<string> {
  const out = new Set(input.brandHeartIds);
  for (const [boothId, r] of Object.entries(input.records)) {
    if (!isHearted(r)) continue;
    const e = input.boothBrand[boothId];
    if (e) out.add(e);
  }
  return out;
}

/** 이 부스를 하트로 칠하는지. 부스 하트가 있거나 대표 브랜드가 하트 브랜드면 칠한다. */
export function isShownHearted(
  record: BoothRecord | undefined,
  exhibitorId: string | null | undefined,
  brandIds: ReadonlySet<string>,
): boolean {
  return isHearted(record) || (!!exhibitorId && brandIds.has(exhibitorId));
}

/**
 * 기록 지도에 브랜드 하트 칠을 얹는다. 브랜드 하트 때문에 칠하는 부스는 `heart: true`로 보이고 나머지 칸(메모, 다녀왔어요,
 * 평가)은 그대로다. 바뀐 게 없으면 같은 객체를 돌려준다(React 다시 그리기를 줄이려고).
 * 돌려준 값은 화면용이다. 저장소에 다시 쓰지 않는다.
 */
export function withBrandHearts(
  records: Record<string, BoothRecord>,
  boothBrand: Record<string, string | null | undefined>,
  brandIds: ReadonlySet<string>,
): Record<string, BoothRecord> {
  if (brandIds.size === 0) return records;
  let out: Record<string, BoothRecord> | null = null;
  for (const [boothId, e] of Object.entries(boothBrand)) {
    if (!e || !brandIds.has(e) || isHearted(records[boothId])) continue;
    out ??= { ...records };
    out[boothId] = { ...records[boothId], heart: true };
  }
  return out ?? records;
}

/** 이 브랜드의 하트 남긴 부스(이 브라우저가 부스 → 브랜드를 아는 것만). 브랜드 하트를 뺄 때 같이 끈다. */
export function heartedBoothsOfBrand(
  records: Record<string, BoothRecord>,
  boothBrand: Record<string, string | null | undefined>,
  exhibitorId: string,
): string[] {
  return Object.keys(records).filter((id) => boothBrand[id] === exhibitorId && isHearted(records[id]));
}

/**
 * 하트를 뺄 때 브랜드 하트까지 빼야 하는지. 이 부스 하트만 빼도 칠이 사라지면 부스 하트만 빼는 원래 길로 간다.
 * 브랜드 하트가 따로 있거나(직접 남김, 계정 목록) 같은 브랜드의 다른 부스에 하트가 있으면 브랜드 하트를 뺀다.
 */
export function needsBrandRemoval(input: {
  boothId: string;
  exhibitorId: string | null | undefined;
  brandHeartIds: ReadonlySet<string>;
  records: Record<string, BoothRecord>;
  boothBrand: Record<string, string | null | undefined>;
}): boolean {
  const e = input.exhibitorId;
  if (!e) return false;
  if (input.brandHeartIds.has(e)) return true;
  return heartedBoothsOfBrand(input.records, input.boothBrand, e).some((id) => id !== input.boothId);
}
