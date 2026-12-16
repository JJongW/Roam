"use client";

// 로그인 안 한 분의 브랜드 하트(2026-12-13 Ted "로그인 안 한 것도 마찬가지, 캐시는 남아 있을 거잖아. 너무 무겁지 않게.").
//
// 홈 2-05 "하트 남긴 브랜드가 나오는 박람회"와 마이 14-10 "하트 남긴 브랜드"가 로그인 전에도 이 브라우저의 하트로 채운다.
// 로그인한 분은 그대로 계정 목록(GET /api/me/brand-hearts)을 쓴다.
//
// 이 브라우저의 브랜드 하트는 두 군데서 나온다.
// - 부스 하트(stores/visit.ts): UI 23(11-24)부터 부스 하트가 그 부스를 낸 브랜드 하트다. 서버는 노트 PUT에서
//   맞추지만(lib/brands/follow.ts) 로그인 전에는 서버를 안 거치므로, 부스의 대표 브랜드를 여기서 읽는다.
// - 브랜드 하트(stores/brand-hearts.ts): UI 19 A(11-19~11-24)에 브랜드에 직접 남긴 것.
//
// 새 서버 API 없이 있는 공개 API 둘만 쓴다.
// - 부스 → 대표 브랜드: GET /api/booths/[id](exhibitorId, exhibitorName). 부스의 대표 브랜드는 잘 바뀌지 않아
//   한 번 알아 둔 것은 이 브라우저(`roam-booth-brand`)에 두고 다시 묻지 않는다. 그래서 두 번째부터는 0번이다.
// - 브랜드 → 다음 참가: GET /api/brands/next-fairs(#301, 30개씩, CDN 1분). 브랜드마다 가장 먼저 열리는 참가 하나,
//   지도가 열린 박람회만 준다. 로그인 목록(다가오는 참가 전부)보다 좁다.
import { api, ApiClientError } from "@/lib/api/client";
import type { NextFairBrand, NextFairView } from "@/lib/brands/next-fair";
import type { BoothBrandIds } from "@/lib/booth/brand-ids";
import type { Booth } from "@/lib/types";

export const BOOTH_BRAND_CACHE_KEY = "roam-booth-brand";
/** next-fairs 한 번에 받는 브랜드 수(NEXT_FAIR_MAX_IDS와 같다. 그 파일은 서버 저장소를 불러 여기선 숫자만 둔다). */
const IDS_PER_CALL = 30;
/** 한 화면에서 다음 참가를 묻는 브랜드 수 상한(2번 부름). 넘는 브랜드는 다음 참가 없이 이름만 남는다. */
const MAX_BRANDS = IDS_PER_CALL * 2;
/** 부스 상세를 한 번에 몇 개씩 묻는지(use-booth-meta.ts와 같다). */
const BOOTH_BATCH = 6;

/** 부스 하나의 대표 브랜드. 대표 브랜드가 없거나 부스가 없어졌으면 e가 null. */
export interface BoothBrandLink {
  e: string | null;
  n: string | null;
}

export interface GuestBrandHeart {
  exhibitorId: string;
  name: string;
  /** 이 브랜드로 하트 남긴 부스(빼기와 되돌리기가 쓴다). 직접 남긴 브랜드 하트만 있으면 빈 배열. */
  boothIds: string[];
  /** 이 브라우저 브랜드 하트(UI 19 A)에도 있는지 */
  direct: boolean;
  /** 다음 참가. 없거나 아직 지도가 안 열렸으면 null. */
  next: NextFairBrand | null;
}

/** 이 브라우저가 알아 둔 부스 → 대표 브랜드(stores/booth-brands.ts도 같이 읽고 쓴다). */
export function readBoothBrandCache(): Record<string, BoothBrandLink> {
  try {
    const raw = window.localStorage.getItem(BOOTH_BRAND_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, BoothBrandLink>) : {};
  } catch {
    return {};
  }
}

export function writeBoothBrandCache(cache: Record<string, BoothBrandLink>) {
  try {
    window.localStorage.setItem(BOOTH_BRAND_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* 못 적으면 다음에 다시 묻는다 */
  }
}

/** 하트 부스의 대표 브랜드. 이 브라우저에 알아 둔 것은 묻지 않고, 못 읽은 부스(오프라인)는 빼고 돌려준다. */
export async function resolveBoothBrands(boothIds: string[]): Promise<Record<string, BoothBrandLink>> {
  const cache = readBoothBrandCache();
  const missing = [...new Set(boothIds)].filter((id) => !(id in cache));
  let changed = false;
  for (let i = 0; i < missing.length; i += BOOTH_BATCH) {
    await Promise.all(
      missing.slice(i, i + BOOTH_BATCH).map(async (id) => {
        try {
          const d = await api.get<{ booth: Booth & BoothBrandIds }>(`/api/booths/${encodeURIComponent(id)}`);
          cache[id] = { e: d.booth.exhibitorId ?? null, n: d.booth.exhibitorName?.trim() || null };
          changed = true;
        } catch (err) {
          // 없어진 부스는 적어 두고 다시 묻지 않는다. 그 밖(오프라인, 아직 안 열린 박람회)은 다음에 다시.
          if (err instanceof ApiClientError && err.status === 404) {
            cache[id] = { e: null, n: null };
            changed = true;
          }
        }
      }),
    );
  }
  if (changed) writeBoothBrandCache(cache);
  const out: Record<string, BoothBrandLink> = {};
  for (const id of boothIds) if (cache[id]) out[id] = cache[id];
  return out;
}

/** 순수: 부스 하트와 브랜드 하트를 브랜드로 묶는다. 이름을 모르는 브랜드는 다음 참가에서 이름을 받지 못하면 빠진다. */
export function groupGuestBrands(
  links: Record<string, BoothBrandLink>,
  brandHeartIds: string[],
  nextFairs: NextFairBrand[],
): GuestBrandHeart[] {
  const map = new Map<string, { name: string | null; boothIds: string[]; direct: boolean }>();
  for (const id of brandHeartIds) map.set(id, { name: null, boothIds: [], direct: true });
  for (const [boothId, l] of Object.entries(links)) {
    if (!l.e) continue;
    const g = map.get(l.e) ?? { name: null, boothIds: [], direct: false };
    g.boothIds.push(boothId);
    g.name ??= l.n;
    map.set(l.e, g);
  }
  const next = new Map(nextFairs.map((b) => [b.brandId, b]));
  const out: GuestBrandHeart[] = [];
  for (const [exhibitorId, g] of map) {
    const n = next.get(exhibitorId) ?? null;
    const name = n?.name || g.name;
    if (!name) continue;
    out.push({ exhibitorId, name, boothIds: g.boothIds, direct: g.direct, next: n });
  }
  return out;
}

/** 이 브라우저의 브랜드 하트와 다음 참가. 다음 참가를 못 받으면(오프라인, 429) 이름만으로 돌려준다. */
export async function loadGuestBrandHearts(input: {
  heartedBoothIds: string[];
  brandHeartIds: string[];
}): Promise<GuestBrandHeart[]> {
  if (input.heartedBoothIds.length === 0 && input.brandHeartIds.length === 0) return [];
  const links = await resolveBoothBrands(input.heartedBoothIds);
  const ids = [
    ...new Set([...input.brandHeartIds, ...Object.values(links).flatMap((l) => (l.e ? [l.e] : []))]),
  ].slice(0, MAX_BRANDS);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_CALL) chunks.push(ids.slice(i, i + IDS_PER_CALL));
  const views = await Promise.all(
    chunks.map((c) =>
      api
        .get<{ data: NextFairView }>(`/api/brands/next-fairs?ids=${c.map(encodeURIComponent).join(",")}`)
        .then((r) => r.data.brands)
        .catch(() => [] as NextFairBrand[]),
    ),
  );
  return groupGuestBrands(links, input.brandHeartIds, views.flat());
}
