// 박람회 어댑터 고르기. 박람회 id나 slug로 찾고, 모르면 빈 어댑터(분류 씨앗 없음)를 준다.
// 새 박람회에 분류 씨앗이 필요하면 이 폴더에 파일 하나를 더하고 ADAPTERS에 넣는다. 핵심 코드는 고치지 않는다.
import { NEWYEAR_STORE_2026 } from "./newyear-store-2026";
import { EMPTY_ADAPTER, type FairAdapter } from "./types";

export { EMPTY_ADAPTER, type FairAdapter } from "./types";
export { NEWYEAR_STORE_2026 } from "./newyear-store-2026";

export const ADAPTERS: readonly FairAdapter[] = [NEWYEAR_STORE_2026];

/** 박람회 id나 slug가 맞는 어댑터. 둘 다 주면 어느 하나만 맞아도 된다. 없으면 EMPTY_ADAPTER. */
export function adapterFor(fair: { exhibitionId?: string | null; slug?: string | null }): FairAdapter {
  const id = fair.exhibitionId?.trim();
  const slug = fair.slug?.trim();
  return ADAPTERS.find((a) => (id && a.exhibitionIds.includes(id)) || (slug && a.slugs.includes(slug))) ?? EMPTY_ADAPTER;
}
