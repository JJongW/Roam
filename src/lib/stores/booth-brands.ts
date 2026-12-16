"use client";

// 박람회 화면이 쓰는 "칠한 하트"(2026-12-16 Ted 결정): 부스 하트 또는 그 부스를 낸 브랜드의 하트.
// 계산은 lib/brands/shown-hearts.ts(순수). 여기는 부스 → 대표 브랜드를 모아 두고, 화면이 읽을 기록과 하트 빼기를 준다.
//
// - 부스 → 대표 브랜드는 화면을 그리는 서버가 함께 준다(지도, 부스 목록, 부스 상세). 이 브라우저가 전에 알아 둔 것
//   (`roam-booth-brand`, lib/brands/guest-hearts.ts)도 같이 쓴다.
// - 브랜드 하트: 로그인하면 계정 목록(stores/brand-hearts.ts가 로그인 때 맞춘다), 아니면 이 브라우저의 브랜드 하트와
//   하트 남긴 부스의 대표 브랜드. 로그인 전에는 다른 박람회 하트 부스의 브랜드를 공개 부스 API로 한 번 알아 둔다.
// - 브랜드 하트 때문에 칠한 부스에는 부스 하트 줄을 쓰지 않는다. 칠은 볼 때마다 계산한다.

import { useEffect, useMemo } from "react";
import { create } from "zustand";
import {
  brandIdsForDisplay,
  heartedBoothsOfBrand,
  needsBrandRemoval,
  withBrandHearts,
} from "@/lib/brands/shown-hearts";
import {
  readBoothBrandCache,
  resolveBoothBrands,
  writeBoothBrandCache,
  type BoothBrandLink,
} from "@/lib/brands/guest-hearts";
import {
  loadBrandHearts,
  pushBrandHeart,
  pushBrandHeartRemoval,
  restoreBrandHeart,
  setBrandHeart,
  useBrandHeartStore,
} from "@/lib/stores/brand-hearts";
import { useAuthStore } from "@/lib/stores/auth";
import { isHearted, pushNote, useVisitStore, type BoothRecord } from "@/lib/stores/visit";

interface BoothBrandState {
  /** 부스 id → 대표 브랜드 id. null은 대표 브랜드가 없는 부스. */
  links: Record<string, string | null>;
}

export const useBoothBrandStore = create<BoothBrandState>(() => ({ links: {} }));

let seeded = false;
function seedFromCache() {
  if (seeded || typeof window === "undefined") return;
  seeded = true;
  const cache = readBoothBrandCache();
  const fromCache: Record<string, string | null> = {};
  for (const [id, l] of Object.entries(cache)) fromCache[id] = l.e;
  // 서버가 이미 준 것이 이긴다.
  useBoothBrandStore.setState((s) => ({ links: { ...fromCache, ...s.links } }));
}

/**
 * 서버가 준 부스 → 대표 브랜드를 넣는다. 받은 부스 중 링크가 없는 것은 대표 브랜드 없음(null)이다.
 * 대표 브랜드가 있는 것은 이 브라우저에도 알아 둔다(로그인 전 마이 화면이 같은 것을 다시 묻지 않게).
 */
export function registerBoothBrands(boothIds: string[], links: Record<string, BoothBrandLink>) {
  seedFromCache();
  // 빈 값은 조회 실패일 수 있다(boothBrandLinks). 그때는 아는 것을 null로 덮지 않는다.
  if (Object.keys(links).length === 0) return;
  const next: Record<string, string | null> = {};
  for (const id of boothIds) next[id] = links[id]?.e ?? null;
  useBoothBrandStore.setState((s) => ({ links: { ...s.links, ...next } }));
  const known = Object.entries(links).filter(([, l]) => l.e);
  if (known.length === 0 || typeof window === "undefined") return;
  const cache = readBoothBrandCache();
  let changed = false;
  for (const [id, l] of known) {
    if (cache[id]?.e === l.e && cache[id]?.n === l.n) continue;
    cache[id] = l;
    changed = true;
  }
  if (changed) writeBoothBrandCache(cache);
}

function shown(
  records: Record<string, BoothRecord>,
  hearts: Record<string, string>,
  links: Record<string, string | null>,
): Record<string, BoothRecord> {
  const ids = brandIdsForDisplay({ brandHeartIds: Object.keys(hearts), records, boothBrand: links });
  return withBrandHearts(records, links, ids);
}

/** 화면용 기록: 브랜드 하트 때문에 칠하는 부스가 `heart: true`로 보인다. 저장소에 다시 쓰지 않는다. */
export function useShownRecords(): Record<string, BoothRecord> {
  const records = useVisitStore((s) => s.records);
  const hearts = useBrandHeartStore((s) => s.hearts);
  const links = useBoothBrandStore((s) => s.links);
  return useMemo(() => shown(records, hearts, links), [records, hearts, links]);
}

/** 누름 처리 안에서 읽는 같은 값(구독 없이). */
export function getShownRecords(): Record<string, BoothRecord> {
  return shown(
    useVisitStore.getState().records,
    useBrandHeartStore.getState().hearts,
    useBoothBrandStore.getState().links,
  );
}

/** 부스 하나의 칠한 하트. */
export function useShownHeart(boothId: string): boolean {
  const record = useShownRecords()[boothId];
  return isHearted(record);
}

/**
 * 박람회 화면에서 한 번 부른다. 서버가 준 부스 → 브랜드를 넣고, 브랜드 하트를 읽고,
 * 로그인 전이면 다른 박람회 하트 부스의 대표 브랜드를 알아 둔다(한 번 알면 이 브라우저에 남아 다시 묻지 않는다).
 */
export function useBoothBrandLinks(boothIds: string[], links: Record<string, BoothBrandLink>) {
  const authReady = useAuthStore((s) => s.ready);
  const signedIn = useAuthStore((s) => !!s.user);
  useEffect(() => {
    registerBoothBrands(boothIds, links);
    loadBrandHearts();
    // 서버가 주는 값이라 화면이 다시 그려져도 같은 내용이다. 부스 id 묶음이 바뀔 때만 다시 넣는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boothIds.join(",")]);

  useEffect(() => {
    // 로그인한 분은 계정 브랜드 하트가 이미 하트 부스의 브랜드를 담고 있다(서버 노트 PUT, lib/brands/follow.ts).
    if (!authReady || signedIn) return;
    const { records } = useVisitStore.getState();
    const known = useBoothBrandStore.getState().links;
    const missing = Object.keys(records).filter((id) => isHearted(records[id]) && !(id in known));
    if (missing.length === 0) return;
    let live = true;
    void resolveBoothBrands(missing).then((got) => {
      if (!live) return;
      const next: Record<string, string | null> = {};
      for (const [id, l] of Object.entries(got)) next[id] = l.e;
      useBoothBrandStore.setState((s) => ({ links: { ...s.links, ...next } }));
    });
    return () => {
      live = false;
    };
  }, [authReady, signedIn]);
}

/**
 * 칠한 하트를 뺄 때 브랜드 하트까지 빼야 하면 뺀다(11-24 규칙: 브랜드 하트를 빼면 그 브랜드의 부스 하트도 빠진다).
 * - null: 이 부스 하트만 빼면 되는 경우. 호출부가 원래 길(setHeart + 노트 PUT)로 간다.
 * - "failed": 이 브라우저에 쓰지 못했다. 아무것도 바뀌지 않았다.
 * - { undo }: 뺐다. 되돌리기는 브랜드 하트와 같이 꺼진 부스 하트를 살린다.
 * 로그인한 분은 DELETE /api/me/brand-hearts/[exhibitorId]가 서버 부스 하트도 끈다(되돌리기는 그 응답으로).
 * 로그인 전에는 이 브라우저의 브랜드 하트와 그 브랜드 부스 하트를 끈다(마이 14-10 빼기와 같은 길).
 * 브랜드 하트 때문에만 칠한 부스에는 아무것도 쓰지 않는다.
 */
export function removeShownHeartViaBrand(
  boothId: string,
  signedIn: boolean,
): { undo: () => Promise<boolean> } | "failed" | null {
  const records = useVisitStore.getState().records;
  const links = useBoothBrandStore.getState().links;
  const hearts = useBrandHeartStore.getState().hearts;
  const exhibitorId = links[boothId];
  if (
    !exhibitorId ||
    !needsBrandRemoval({ boothId, exhibitorId, brandHeartIds: new Set(Object.keys(hearts)), records, boothBrand: links })
  )
    return null;
  const affected = heartedBoothsOfBrand(records, links, exhibitorId);
  const before: Record<string, BoothRecord | undefined> = {};
  for (const id of affected) before[id] = records[id];
  const visit = useVisitStore.getState();

  if (signedIn) {
    if (!setBrandHeart(exhibitorId, false)) return "failed";
    // 화면을 먼저 맞춘다. 서버 부스 하트는 DELETE가 끈다(응답의 unheartedBoothIds도 기기에 다시 끈다).
    for (const id of affected) visit.setHeart(id, false);
    const pushed = pushBrandHeartRemoval(exhibitorId);
    return {
      undo: async () => {
        const removal = await pushed;
        let ok: boolean;
        if (removal) ok = await restoreBrandHeart(exhibitorId, removal);
        else {
          // 빼기를 못 올렸으면(오프라인) 서버 부스 하트는 그대로다. 기기 브랜드 하트만 다시 켠다.
          ok = setBrandHeart(exhibitorId, true);
          if (ok) void pushBrandHeart(exhibitorId);
        }
        if (!ok) return false;
        for (const id of affected) useVisitStore.getState().restore(id, before[id]);
        return true;
      },
    };
  }

  const wasDirect = !!hearts[exhibitorId];
  if (wasDirect && !setBrandHeart(exhibitorId, false)) return "failed";
  for (const id of affected) {
    visit.setHeart(id, false);
    // 로그인 전이면 실패해 다음 로그인 맞추기로 남는다(부스 하트 빼기와 같은 길).
    void pushNote(id, { heart: true });
  }
  return {
    undo: async () => {
      if (wasDirect && !setBrandHeart(exhibitorId, true)) return false;
      for (const id of affected) {
        useVisitStore.getState().restore(id, before[id]);
        void pushNote(id, { heart: true });
      }
      return true;
    },
  };
}
