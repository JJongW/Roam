"use client";

import { useRef, type ComponentType } from "react";
import { X } from "lucide-react";
import { label } from "@/lib/copy/v1";
import type { FacilityCardSpot } from "@/lib/route/facility-spots";

/**
 * UI 27-08 A(12-12 Ted) 편의시설 칩 아래 작은 카드. iOS `FacilityCard`(PR #317)와 같은 생김새.
 * - 시설 아이콘 + 이름, 아래 "A홀, 출입구에서 걸어서 1분쯤", 오른쪽 "1 / 2"(여러 곳일 때만)와 닫기 X, 맨 아래 "길 안내".
 * - 옆으로 밀면 다음 곳(가까운 순). 키보드는 카드에 초점을 두고 왼쪽 오른쪽 화살표.
 * - 면은 부스 카드(26-F4)와 같은 27-01 A(그림자 없이 bg/neutral-muted)에 가장 옅은 테두리 1px
 *   (stroke/neutral-subtle, 12-14 Ted, iOS와 같음).
 * - 지도는 움직이지 않는다. "길 안내"를 누른 뒤 선을 그릴 때만 움직인다(11-27).
 */
export function FacilityCard({
  title,
  icon: Icon,
  spots,
  index,
  onIndex,
  onClose,
  onRoute,
}: {
  title: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  spots: FacilityCardSpot[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  /** 길 안내가 되는 날(열린 날, 배치도 있음)에만 준다. */
  onRoute?: (spot: FacilityCardSpot) => void;
}) {
  const i = Math.min(Math.max(index, 0), spots.length - 1);
  const spot = spots[i];
  const sub = label.facilitySub(spot.hallName, spot.walkMinutes);
  const startX = useRef<number | null>(null);
  const go = (d: number) => {
    const next = Math.min(Math.max(i + d, 0), spots.length - 1);
    if (next !== i) onIndex(next);
  };

  return (
    <section
      aria-label={title}
      tabIndex={spots.length > 1 ? 0 : undefined}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(1);
        else if (e.key === "ArrowLeft") go(-1);
      }}
      onPointerDown={(e) => {
        startX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        const s = startX.current;
        startX.current = null;
        if (s == null || spots.length < 2) return;
        const dx = e.clientX - s;
        // 20(x5) 넘게 밀었을 때만 넘긴다(iOS DragGesture minimumDistance와 같음). 누르기와 헷갈리지 않게.
        if (Math.abs(dx) > 20) go(dx < 0 ? 1 : -1);
      }}
      className="pointer-events-auto flex w-full touch-pan-y flex-col gap-v2-x4 rounded-[var(--roam-v2-trial-radius-card-1)] border border-v2-stroke-neutral-subtle bg-v2-bg-neutral-muted p-v2-x4 outline-none focus-visible:ring-2 focus-visible:ring-v2-stroke-brand-solid"
    >
      <div className="flex items-center gap-v2-x3">
        <span className="flex size-v2-x8 shrink-0 items-center justify-center rounded-v2-full bg-v2-bg-layer-default text-v2-fg-neutral">
          <Icon aria-hidden className="size-[var(--roam-v2-icon-size-md)]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
          <p className="text-v2-t6 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">
            {title}
          </p>
          {sub && (
            <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
              {sub}
            </p>
          )}
        </div>
        {spots.length > 1 && (
          <span
            aria-live="polite"
            className="shrink-0 text-v2-t3 font-v2-medium tabular-nums text-v2-fg-neutral-muted"
          >
            {label.pageOf(i + 1, spots.length)}
          </span>
        )}
        <button
          type="button"
          aria-label={label.close}
          onClick={onClose}
          className="-mr-v2-x2 flex size-v2-x11 shrink-0 items-center justify-center rounded-v2-full text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
        >
          <X aria-hidden className="size-[var(--roam-v2-icon-size-md)]" />
        </button>
      </div>
      {onRoute && (
        <button
          type="button"
          onClick={() => onRoute(spot)}
          className="flex min-h-v2-x11 w-full items-center justify-center rounded-v2-r3 bg-v2-bg-brand-solid py-v2-x2-5 text-v2-t4 font-v2-bold text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
        >
          {label.route}
        </button>
      )}
    </section>
  );
}
