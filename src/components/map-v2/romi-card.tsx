"use client";

import { clsx } from "clsx";
import { RomiAvatar } from "@/components/v2/romi-avatar";

export interface RomiCardAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
  /** 글자 링크(28-08c "검색어 지우기"). */
  link?: boolean;
}

/**
 * 지도 아래 로미 카드(UI/로미 줄). 길 안내(9-03~9-06), "지금 어디"(7-05) 답, 먼저 거는 한 줄(UI 28-01, 28-05),
 * 첫 다녀왔어요 뒤 한 줄 기록 창(28-04 B)이 쓴다. 동작은 왼쪽부터, 끝내기는 오른쪽 끝 글자 하나.
 * 로미 얼굴은 윗선 왼쪽(알약 얼굴과 같은 자리, UI 28-07a "6-03을 고쳐 얼굴을 알약과 같은 왼쪽에", 28-08c).
 * 먼저 거는 한 줄의 6초 접힘은 부르는 쪽이 한다. 여기서는 저절로 사라지지 않는다.
 */
export function RomiCard({
  title,
  sub,
  actions = [],
  trailing,
  children,
  onPointerDown,
}: {
  title: string;
  sub?: string;
  actions?: RomiCardAction[];
  trailing?: RomiCardAction;
  /** 말과 동작 사이에 넣는 칸(28-04 B 한 줄 기록 칸). */
  children?: React.ReactNode;
  /** 줄을 건드렸는지(6초 접힘을 멈추는 쪽이 쓴다). */
  onPointerDown?: () => void;
}) {
  return (
    <section
      role="status"
      aria-live="polite"
      onPointerDown={onPointerDown}
      className="pointer-events-auto relative mt-v2-x5 flex flex-col gap-v2-x3 rounded-v2-r4 border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating px-v2-x4 pb-v2-x4 pt-v2-x5 shadow-v2-s2"
    >
      <RomiAvatar
        size="md"
        className="absolute left-v2-x4 top-0 -translate-y-1/2"
      />
      <div className="flex flex-col gap-v2-x1 font-v2-medium">
        <p className="text-v2-t5 text-v2-fg-neutral">{title}</p>
        {sub && <p className="text-v2-t3 text-v2-fg-neutral-muted">{sub}</p>}
      </div>
      {children}
      {(actions.length > 0 || trailing) && (
        <div className="flex flex-wrap items-center gap-v2-x2">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={a.onClick}
              className={clsx(
                "flex min-h-v2-x10 items-center text-v2-t4 font-v2-bold",
                a.link
                  ? "text-v2-fg-brand"
                  : a.primary
                  ? "rounded-v2-pill bg-v2-bg-brand-solid px-v2-x3-5 text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
                  : "rounded-v2-r2 border border-v2-stroke-neutral-muted bg-v2-bg-transparent px-v2-x4 text-v2-fg-neutral active:bg-v2-bg-transparent-pressed",
              )}
            >
              {a.label}
            </button>
          ))}
          {trailing && (
            <button
              type="button"
              onClick={trailing.onClick}
              className="ml-auto flex min-h-v2-x9 items-center rounded-v2-r2 px-v2-x3-5 text-v2-t4 font-v2-bold text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
            >
              {trailing.label}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
