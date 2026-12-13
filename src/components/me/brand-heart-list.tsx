"use client";

import { useCallback, useEffect, useState } from "react";
import { Snackbar, type SnackbarState } from "@/components/v2/snackbar";
import { api } from "@/lib/api/client";
import { dayKo, label, system } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import {
  loadBrandHearts,
  pushBrandHeart,
  pushBrandHeartRemoval,
  restoreBrandHeart,
  setBrandHeart,
  useBrandHeartStore,
  type BrandHeartRemoval,
} from "@/lib/stores/brand-hearts";
import type { BrandHeartView } from "@/lib/brands/hearts";
import { loadGuestBrandHearts, type GuestBrandHeart } from "@/lib/brands/guest-hearts";
import { useAuthStore } from "@/lib/stores/auth";
import { isHearted, pushNote, useVisitStore, type BoothRecord } from "@/lib/stores/visit";
import { Card, HeartRow, MePage, PageTitle } from "./me-ui";

/** 스낵바 key(같은 문구가 다시 떠도 타이머가 새로 돌게). 누를 때만 부른다. */
const stamp = () => Date.now();

/** 한 줄. 로그인 목록(BrandHeartView)과 이 브라우저 목록(GuestBrandHeart)을 같은 모양으로 그린다. */
interface Row {
  exhibitorId: string;
  name: string;
  upcoming: { fairName: string; startDate: string; boothId?: string } | null;
  /** 로그인 안 한 분의 줄이면 그 원천(빼기와 되돌리기가 쓴다) */
  guest?: GuestBrandHeart;
}

const fromAccount = (v: BrandHeartView): Row => {
  const u = v.upcoming[0];
  return {
    exhibitorId: v.exhibitorId,
    name: v.name,
    upcoming: u ? { fairName: u.exhibition.name, startDate: u.exhibition.startDate, boothId: u.booth?.id } : null,
  };
};

const fromGuest = (g: GuestBrandHeart): Row => ({
  exhibitorId: g.exhibitorId,
  name: g.name,
  upcoming: g.next ? { fairName: g.next.fair.name, startDate: g.next.fair.startDate, boothId: g.next.booth?.id } : null,
  guest: g,
});

/**
 * 14-10 하트 남긴 브랜드. 설정 15-01 "하트 남긴 브랜드"에서 들어온다. 로그인 없이도 연다(12-13 Ted).
 * - 로그인한 분: GET /api/me/brand-hearts(브랜드 이름과 다가오는 참가).
 * - 로그인 안 한 분: 이 브라우저의 하트(부스 하트의 대표 브랜드 + 브랜드 하트)로 공개 API를 부른다
 *   (lib/brands/guest-hearts.ts). 다음 참가는 지도가 열린 박람회 하나만 안다. 빼면 그 브랜드의 부스 하트를
 *   이 브라우저에서 끈다(로그인 뒤 서버가 하는 일과 같다).
 * - 다가오는 참가가 있으면 "곧 박람회에 나와요", 없으면 "다음 일정은 아직 몰라요".
 * - Figma의 "서울디자인페스티벌 2025에 나왔어요"(지난 참가)는 이 API가 주지 않아 아직 비운다.
 * - 하트를 누르면 확인 없이 빠지고 스낵바로 되돌린다(19-A4와 같은 말).
 * - 빼면 서버가 그 브랜드 부스 하트도 같이 끈다(2026-11-24 Ted). 되돌리면 그 부스 하트도 다시 켠다.
 */
export function BrandHeartList() {
  const authReady = useAuthStore((s) => s.ready);
  const signedIn = useAuthStore((s) => !!s.user);
  const [views, setViews] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [snack, setSnack] = useState<SnackbarState | null>(null);
  const close = useCallback(() => setSnack(null), []);

  const load = useCallback(() => {
    const seen = (rows: Row[]) => {
      setViews(rows);
      setFailed(false);
      track("heart_brand_view", {
        screen: SCREEN.heartBrands,
        props: {
          count: rows.length,
          upcoming_count: rows.filter((v) => v.upcoming).length,
          signed_in: signedIn,
        },
      });
    };
    if (signedIn) {
      api
        .get<{ data: BrandHeartView[] }>("/api/me/brand-hearts")
        .then((r) => seen(r.data.map(fromAccount)))
        .catch(() => setFailed(true));
      return;
    }
    const records = useVisitStore.getState().records;
    loadGuestBrandHearts({
      heartedBoothIds: Object.keys(records).filter((id) => isHearted(records[id])),
      brandHeartIds: Object.keys(useBrandHeartStore.getState().hearts),
    })
      .then((brands) => seen(brands.map(fromGuest)))
      .catch(() => setFailed(true));
  }, [signedIn]);

  useEffect(() => {
    if (!authReady) return;
    loadBrandHearts();
    load();
  }, [authReady, load]);

  const markRemoved = (id: string, on: boolean) =>
    setRemoved((s) => {
      const n = new Set(s);
      if (on) n.delete(id);
      else n.add(id);
      return n;
    });

  const failSave = () => setSnack({ key: stamp(), message: system.brandHeartSaveFailed });

  /** 로그인 안 한 분: 그 브랜드의 부스 하트와 이 브라우저 브랜드 하트를 끈다. 메모, 다녀왔어요는 그대로. */
  const removeGuest = (v: Row, g: GuestBrandHeart) => {
    const visit = useVisitStore.getState();
    const before: Record<string, BoothRecord | undefined> = {};
    for (const id of g.boothIds) before[id] = visit.records[id];
    const wasDirect = !!useBrandHeartStore.getState().hearts[g.exhibitorId];
    if (wasDirect && !setBrandHeart(g.exhibitorId, false)) return failSave();
    for (const id of g.boothIds)
      if (isHearted(visit.records[id])) {
        visit.setHeart(id, false);
        // 로그인 전이면 실패해 다음 로그인 맞추기로 남는다(14-09 하트 빼기와 같은 길).
        void pushNote(id, { heart: true });
      }
    markRemoved(v.exhibitorId, false);
    track("brand_heart_remove", {
      screen: SCREEN.heartBrands,
      props: { exhibitorId: v.exhibitorId, signed_in: false },
    });
    setSnack({
      key: stamp(),
      message: system.brandHeartRemoved(v.name),
      actionLabel: label.undo,
      onAction: () => {
        if (wasDirect && !setBrandHeart(g.exhibitorId, true)) return failSave();
        for (const id of g.boothIds) {
          useVisitStore.getState().restore(id, before[id]);
          void pushNote(id, { heart: true });
        }
        markRemoved(v.exhibitorId, true);
        track("brand_heart_undo", {
          screen: SCREEN.heartBrands,
          props: { exhibitorId: v.exhibitorId, signed_in: false },
        });
      },
    });
  };

  const remove = (v: Row) => {
    if (v.guest) return removeGuest(v, v.guest);
    if (!setBrandHeart(v.exhibitorId, false)) return failSave();
    // 빼기 응답에 서버가 끈 부스 하트가 실려 온다. 되돌리기가 그 응답을 기다려 같은 부스를 다시 켠다.
    const pushed: Promise<BrandHeartRemoval | null> = pushBrandHeartRemoval(v.exhibitorId);
    markRemoved(v.exhibitorId, false);
    track("brand_heart_remove", { screen: SCREEN.heartBrands, props: { exhibitorId: v.exhibitorId } });
    setSnack({
      key: stamp(),
      message: system.brandHeartRemoved(v.name),
      actionLabel: label.undo,
      onAction: () => {
        markRemoved(v.exhibitorId, true);
        void (async () => {
          const removal = await pushed;
          // 빼기를 못 올렸으면(오프라인) 서버 부스 하트는 그대로다. 기기 브랜드 하트만 다시 켠다.
          let ok: boolean;
          if (removal) ok = await restoreBrandHeart(v.exhibitorId, removal);
          else {
            ok = setBrandHeart(v.exhibitorId, true);
            if (ok) void pushBrandHeart(v.exhibitorId);
          }
          if (!ok) {
            markRemoved(v.exhibitorId, false);
            failSave();
            return;
          }
          track("brand_heart_undo", { screen: SCREEN.heartBrands, props: { exhibitorId: v.exhibitorId } });
        })();
      },
    });
  };

  const shown = (views ?? []).filter((v) => !removed.has(v.exhibitorId));
  const soon = shown.filter((v) => v.upcoming);
  const unknown = shown.filter((v) => !v.upcoming);

  const rows = (list: Row[]) => (
    <Card>
      <ul>
        {list.map((v) => {
          const u = v.upcoming;
          return (
            <HeartRow
              key={v.exhibitorId}
              name={v.name}
              sub={u ? system.brandUpcoming(u.fairName, dayKo(u.startDate)) : undefined}
              href={u?.boothId ? `/booths/${u.boothId}` : undefined}
              removeLabel={label.brandHeartRemove}
              onRemove={() => remove(v)}
            />
          );
        })}
      </ul>
    </Card>
  );

  return (
    <MePage back="/me/settings" snack={<Snackbar state={snack} onClose={close} className="w-full" />}>
      <PageTitle title={label.heartedBrands} />
      {failed ? (
        <div className="flex flex-col items-start gap-v2-x3 px-v2-x4 py-v2-x6">
          <p className="text-v2-t4 text-v2-fg-neutral-muted">{system.brandHeartsFailed}</p>
          <button
            type="button"
            onClick={load}
            className="flex h-v2-x10 items-center rounded-v2-r2 border border-v2-stroke-neutral-weak px-v2-x4 text-v2-t4 font-v2-bold"
          >
            {label.retry}
          </button>
        </div>
      ) : views === null ? (
        <p className="px-v2-x4 py-v2-x6 text-v2-t4 text-v2-fg-neutral-muted">{system.brandHeartsLoading}</p>
      ) : shown.length === 0 ? (
        <p className="px-v2-x4 py-v2-x6 text-v2-t4 text-v2-fg-neutral-muted">{system.brandHeartsEmpty}</p>
      ) : (
        <div className="flex flex-col px-v2-x4">
          {soon.length > 0 && (
            <>
              <p className="pb-v2-x2 pt-v2-x4 text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                {label.upcomingBrands}
              </p>
              {rows(soon)}
            </>
          )}
          {unknown.length > 0 && (
            <>
              <p className="pb-v2-x2 pt-v2-x4 text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                {label.unknownSchedule}
              </p>
              {rows(unknown)}
            </>
          )}
          <p className="pt-v2-x3 text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
            {signedIn ? system.heartListNoteAccount : system.heartListNote}
          </p>
        </div>
      )}
    </MePage>
  );
}
