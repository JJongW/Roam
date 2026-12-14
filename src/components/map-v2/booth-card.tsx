"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { clsx } from "clsx";
import { HeartButton } from "@/components/v2/heart-button";
import { VisitedPill } from "@/components/v2/visited-pill";
import { CategoryChip } from "@/components/v2/category-chip";
import { PlacedSnackbar, type SnackbarState } from "@/components/v2/snackbar";
import { useBoothSignals } from "@/components/booth-v2/booth-actions";
import { label, system } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import type { BoothListItem, Category } from "@/lib/types";
import type { BoothRecord } from "@/lib/stores/visit";
import { boothPreviewOf, useBoothPreviewStore } from "@/lib/stores/booth-preview";

/**
 * UI 4-01 부스 카드(Figma 3-02 아래 카드, 3008:1032).
 * - 카드는 정보만이고, 자세한 건 "자세히"로 상세(11-10).
 * - 윗선 오른쪽 다녀왔어요 알약(V4). 윗선 가운데 로미 얼굴은 뺐다(말이 없는 얼굴, UI 28-02 Q2 12-13 Ted).
 * - 하트는 이름 줄 오른쪽. 하트와 다녀왔어요는 따로다.
 * - 길 안내(UI 9): 열린 날이고 배치도가 있을 때만 "길 안내" 버튼(`onRoute`). 원할 때만 쓰는 도구다(§4).
 * - 9-06 도착하면 위치 줄 아래 "A홀 A13 도착했어요, 천천히 둘러보세요"(`arrivedLine`). 다녀왔어요는 켜지 않는다.
 * - 8-08 로미가 고른 곳을 지도에 켜 두었을 때 고른 부스면 위치 줄 아래 고른 이유 한 줄(`pickReason`, 확인된 이유만).
 * - 확인 알림(하트 뺀 뒤, 다녀왔어요 끈 뒤의 되돌리기)은 `onConfirm`으로 지도 화면 위 토스트에 맡긴다(2026-11-27 Ted).
 *   카드 위 아래 자리는 다음 부스를 누르는 자리라 비운다. 로그인 제안은 늘 화면 맨 위(5-03, 12-12 Ted A/B 접음)다.
 * - 둥글기는 카드 시험값 1(16). iOS V2Radius.card와 같다(Ted 확정 전, 미정).
 * - 면은 27-01 A(그림자 없이 bg/neutral-muted)에 가장 옅은 테두리 1px(stroke/neutral-subtle). 라이트에서 면과 지도 바닥이
 *   거의 같은 색이라 붙였다(12-14 Ted, iOS와 같음). 지도 위 이 카드와 편의시설 카드에만.
 */
export function BoothCardV2({
  booth,
  hallName,
  categories,
  exhibitionSlug,
  className,
  onVisitMarked,
  onRoute,
  arrivedLine,
  pickReason,
  beforeOpen,
  onConfirm,
  onLoginPrompt,
}: {
  booth: BoothListItem;
  hallName?: string;
  categories: Category[];
  exhibitionSlug: string;
  className?: string;
  /** 알약으로 다녀왔어요를 켠 직후. 지도 화면이 카드를 내리고 로미 줄(6-03)을 띄운다. */
  onVisitMarked?: (before: BoothRecord | undefined) => void;
  onRoute?: () => void;
  arrivedLine?: string;
  /** 8-08 고른 이유("고르신 사진의 부스예요."). 고른 곳을 지도에 켰을 때만. */
  pickReason?: string;
  /** 10-02 열리기 전: 아직 다녀올 수 없으니 다녀왔어요 알약을 두지 않는다. 하트는 미리 남길 수 있다. */
  beforeOpen?: boolean;
  /** 확인 알림을 띄울 곳(지도 위 토스트). 없으면 카드 위에 스낵바로 둔다. */
  onConfirm?: (s: Omit<SnackbarState, "key">) => void;
  /** 로그인 제안이 뜰 때. 지도 화면이 위 토스트를 내린다(한 번에 하나, 섹션 33). */
  onLoginPrompt?: () => void;
}) {
  const s = useBoothSignals({
    boothId: booth.id,
    name: booth.name,
    surface: "card",
    screen: SCREEN.boothCard,
    exhibitionSlug,
    onVisitMarked,
    onConfirm,
  });
  const where = label.hallNumber(hallName, booth.code);
  // 로그인 제안은 늘 5-03 화면 맨 위(12-12 Ted, AB-1 위/아래 A/B를 접음). 띄우는 일은 useBoothSignals가 맡고,
  // 여기서는 기록만 남긴다.
  const isLoginPrompt = s.snack?.message === system.loginPrompt;
  useEffect(() => {
    if (!isLoginPrompt) return;
    onLoginPrompt?.();
    track("login_prompt_shown", {
      screen: SCREEN.loginPromptTop,
      exhibitionSlug,
      boothId: booth.id,
      props: { placement: "snackbar_top", source: "heart_snackbar" },
    });
    // 한 번 뜰 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.snack?.key, isLoginPrompt]);
  const snack = useMemo(
    () =>
      isLoginPrompt && s.snack
        ? {
            ...s.snack,
            onAction: () => {
              track("login_prompt_tap", {
                screen: SCREEN.loginPromptTop,
                exhibitionSlug,
                boothId: booth.id,
                props: { placement: "snackbar_top", source: "heart_snackbar" },
              });
              s.snack?.onAction?.();
            },
          }
        : s.snack,
    [isLoginPrompt, s.snack, exhibitionSlug, booth.id],
  );
  return (
    <div
      // 스낵바는 카드 위에 걸친 로미 얼굴(36의 반 18)과 다녀왔어요 알약 위 8(Figma 18-T, 11-25 헤더 판단, Ted 확인 전).
      // 카드 위 여백 mt-x5(20)와 더해 6 + 20 = 26 = 18 + 8. iOS snackbarFloor(overhang:)와 같은 자리(Roam-ios #240).
      className={clsx("pointer-events-none flex flex-col gap-v2-x1-5", className)}
    >
      {/* 로그인 제안(5-03)은 PlacedSnackbar가 화면 맨 위(TopSnackbar)로 옮겨 그린다. 나머지 알림은 카드 위. */}
      <PlacedSnackbar state={snack} onClose={s.closeSnack} />
      <section
        aria-label={booth.name}
        className="pointer-events-auto relative mt-v2-x5 flex flex-col gap-v2-x3 rounded-[var(--roam-v2-trial-radius-card-1)] border border-v2-stroke-neutral-subtle bg-v2-bg-neutral-muted p-v2-x4 pt-v2-x6"
      >
        {!beforeOpen && (
          <VisitedPill
            on={s.visited}
            onToggle={s.toggleVisited}
            className="absolute right-v2-x4 top-0 -translate-y-1/2"
          />
        )}
        <div className="flex items-start gap-v2-x2">
          <div className="flex min-w-0 flex-1 flex-col gap-v2-x1">
            <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">
              {booth.name}
            </h2>
            {where && (
              <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                {hallName && <span>{hallName} </span>}
                {booth.code && (
                  <span className="text-v2-fg-neutral">{booth.code}</span>
                )}
                {s.visited && (
                  <span className="text-v2-fg-brand"> {label.visited}</span>
                )}
              </p>
            )}
            {pickReason && (
              <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral">
                {pickReason}
              </p>
            )}
            {arrivedLine && (
              <p className="text-v2-t3 font-v2-medium text-v2-fg-brand">
                {arrivedLine}
              </p>
            )}
          </div>
          <HeartButton
            on={s.hearted}
            onToggle={s.toggleHeart}
            className="-mr-v2-x2 -mt-v2-x2"
          />
        </div>
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-v2-between-chips">
            {categories.map((c) => (
              <CategoryChip key={c.id} category={c} />
            ))}
          </div>
        )}
        <div className="flex items-center justify-end gap-v2-x2">
          {onRoute && (
            <button
              type="button"
              onClick={onRoute}
              className="mr-auto flex min-h-v2-x9 items-center rounded-v2-pill border border-v2-stroke-neutral-weak px-v2-x3-5 py-v2-x2 text-v2-t4 font-v2-bold text-v2-fg-neutral active:bg-v2-bg-transparent-pressed"
            >
              {label.route}
            </button>
          )}
          <Link
            href={`/booths/${booth.id}`}
            // 상세 로딩 화면이 이 부스의 이름, 홀과 부스 번호, 배지를 실제 글자로 그리게 건넨다(iOS preview).
            onClick={() =>
              useBoothPreviewStore.getState().remember(
                boothPreviewOf(booth, { hallName, categoryName: categories[0]?.name }),
              )
            }
            className="flex min-h-v2-x9 items-center rounded-v2-r2 px-v2-x3-5 py-v2-x2 text-v2-t4 font-v2-bold text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
          >
            {label.detail}
          </Link>
        </div>
      </section>
    </div>
  );
}
