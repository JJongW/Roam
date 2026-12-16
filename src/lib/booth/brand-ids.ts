// 부스 API 응답에 대표 브랜드 id와 이름을 붙인다(2026-11-17, iOS 재구축 토대).
//
// 왜 저장소가 아니라 여기서: listBooths 등 부스 읽기는 피드, 인입, 관리자 화면이 같이
// 쓴다. 그 모두에 조인을 얹지 않고, 앱이 받는 두 응답(목록, 상세)에서만 한 번 더 읽는다.
// 키를 더하기만 하므로 현장 iOS의 기존 디코딩은 그대로다.
//
// 브랜드 이름(exhibitorName)은 상세에만 붙이다가 2026-12-13부터 목록에도 붙인다 — iOS가 받아 둔 목록으로
// 로그인 전 하트 브랜드 이름을 보여 준다(Roam-ios #323). 이름은 연결 조회의 조인으로 같이 읽어 조회가 늘지 않는다.
//
// 실패해도 부스 화면은 떠야 한다 — 조회가 실패하면 id 없이 그대로 돌려준다(brandIntro와 같은 원칙).
import type { Repository } from "@/lib/repositories/types";

export type BoothBrandIds = {
  exhibitorId?: string;
  participantId?: string;
  /** 브랜드(exhibitor) 이름. 배정은 있는데 이름을 못 읽으면 null — 앱은 부스 이름으로 물러선다
   *  (2026-11-19 상세 UI 19-A1, 2026-12-13 목록). */
  exhibitorName?: string | null;
  /** 같은 브랜드의 다른 이름. `{ brandNames: true }`로 부를 때만 붙는다 — 부스 API 응답에는 싣지 않는다. */
  brandNames?: string[];
};

export async function withBrandIds<T extends { id: string }>(
  repo: Repository,
  booths: T[],
  opts?: { brandNames?: boolean },
): Promise<(T & BoothBrandIds)[]> {
  if (booths.length === 0) return booths;
  let links: Awaited<ReturnType<Repository["listPrimaryBrandLinks"]>>;
  try {
    links = await repo.listPrimaryBrandLinks(booths.map((b) => b.id));
  } catch {
    return booths;
  }
  return booths.map((b) => {
    const l = links[b.id];
    if (!l) return b;
    return {
      ...b,
      exhibitorId: l.exhibitorId,
      participantId: l.participantId,
      exhibitorName: l.exhibitorName?.trim() || null,
      ...(opts?.brandNames && l.brandNames?.length ? { brandNames: l.brandNames } : {}),
    };
  });
}

/**
 * 박람회 화면(지도, 부스 목록)에 넘기는 부스 → 대표 브랜드 { e: 브랜드 id, n: 이름 }(2026-12-16).
 * 화면이 지난 박람회에서 하트 남긴 브랜드의 부스를 같은 하트로 칠하는 데 쓴다(lib/brands/shown-hearts.ts).
 * 모양은 이 브라우저 캐시(lib/brands/guest-hearts.ts BoothBrandLink)와 같다. 대표 브랜드가 없는 부스는 빠진다.
 * 조회가 실패하면 빈 값이다. 하트 칠만 부스 하트로 물러서고 화면은 뜬다.
 */
export async function boothBrandLinks(
  repo: Repository,
  boothIds: string[],
): Promise<Record<string, { e: string; n: string | null }>> {
  if (boothIds.length === 0) return {};
  try {
    const links = await repo.listPrimaryBrandLinks(boothIds);
    const out: Record<string, { e: string; n: string | null }> = {};
    for (const [id, l] of Object.entries(links)) out[id] = { e: l.exhibitorId, n: l.exhibitorName?.trim() || null };
    return out;
  } catch {
    return {};
  }
}
