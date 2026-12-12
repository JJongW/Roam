"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";

export interface SnackbarState {
  /** 같은 문구가 다시 떠도 타이머가 새로 돌게. */
  key: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** 화면 맨 위(TopSnackbar)에 띄운다. 로그인 제안(5-03)이 쓴다(12-12 Ted, 모든 화면에서 위 하나). */
  top?: boolean;
}

/**
 * UI/스낵바(5-08 하트 빼기 되돌리기, 6-06 다녀온 곳 빼기). 확인 창 없이 바로 빠지고 여기서
 * 되돌린다(11-12 HX-A). 한 번에 하나만(섹션 33). 4초 뒤 사라진다.
 * 높이 48, 그림자 s3, 행동 글자 fg.brand-inverted(Roam-design docs/decisions/2026-11-25_스낵바-행동-글자-대비.md).
 */
export function Snackbar({
  state,
  onClose,
  className,
}: {
  state: SnackbarState | null;
  onClose: () => void;
  className?: string;
}) {
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [state, onClose]);
  if (!state) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        // 위아래 여백은 글줄(span)이 갖는다. 행동 단추가 44 높이를 가져도 스낵바는 48로 그대로다.
        "pointer-events-auto flex min-h-v2-x12 items-center gap-v2-x3 rounded-v2-r3 bg-v2-bg-neutral-solid py-v2-x0-5 pl-v2-x4 pr-v2-x2 text-v2-t4 font-v2-medium text-v2-fg-on-neutral-solid shadow-v2-s3",
        className,
      )}
    >
      <span className="min-w-0 flex-1 whitespace-pre-line py-v2-x1-5">
        {state.message}
      </span>
      {state.actionLabel && (
        <button
          type="button"
          onClick={() => {
            state.onAction?.();
            onClose();
          }}
          // 누르는 영역 44 이상(HIG). 예전 py-x2는 약 35였다.
          // 글자는 반전 바탕용 브랜드 글자(Roam-design #63 fg.brand-inverted, 라이트 5.82:1 다크 6.26:1).
          // 메시지(흰 글자)와 색으로 갈라 누를 곳이 보이게 한다(11-25 Ted 실기기 "되돌리기가 눈에 안 들어옴").
          className="flex min-h-v2-x11 min-w-v2-x11 shrink-0 items-center justify-center rounded-v2-r2 px-v2-x3 text-v2-t4 font-v2-bold text-v2-fg-brand-inverted active:bg-v2-bg-transparent-pressed"
        >
          {state.actionLabel}
        </button>
      )}
    </div>
  );
}

/**
 * 화면을 옮긴 뒤 도착한 화면에서 띄울 스낵바(15-10 로그아웃하면 마이페이지, 15-13 계정을 지우면 홈).
 * 앱 안 이동(router.replace)은 페이지를 다시 읽지 않아 이 모듈 값이 이어진다. 한 번 꺼내면 비운다.
 */
let queued: string | null = null;

export function queueSnackbar(message: string) {
  queued = message;
}

export function takeQueuedSnackbar(): string | null {
  const m = queued;
  queued = null;
  return m;
}

/** 도착한 화면이 열릴 때 한 번, 맡겨 둔 문구가 있으면 그 화면의 스낵바로 띄운다(한 번에 하나, 섹션 33). */
export function useQueuedSnackbar(show: (s: SnackbarState) => void) {
  useEffect(() => {
    const m = takeQueuedSnackbar();
    if (m) show({ key: Date.now(), message: m });
    // 열렸을 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** 자기 스낵바가 없는 화면(홈)에 두는 아래 붙은 스낵바. 맡겨 둔 문구만 띄운다. 홈엔 아래 바가 없어 안전 영역 위 8(18-T). */
export function QueuedSnackbar() {
  const [snack, setSnack] = useState<SnackbarState | null>(null);
  const close = useCallback(() => setSnack(null), []);
  useQueuedSnackbar(setSnack);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 mx-auto flex w-full max-w-[var(--roam-v2-size-content-max-width)] px-v2-x4 pb-safe">
      <Snackbar state={snack} onClose={close} className="mb-v2-x2 w-full" />
    </div>
  );
}

/**
 * 지도 화면의 토스트 자리(12-12 Ted "최상단에 검색창 가려도 되니까 최상단에"). 화면 맨 위, 안전 영역 바로 아래에
 * 뜨고 찾기 줄을 덮어도 된다. 오프라인 띠(UI 16 O-C)가 떠 있으면 `pt-safe`가 띠 높이만큼 내려가(globals.css
 * `html[data-offline] .pt-safe`) 띠 바로 아래에 선다. 띠는 그대로 둔다.
 * 지도 화면 뿌리(`fixed inset-0 z-0`)는 쌓임 맥락이라 그 안에서는 시트(z-40)와 띠 밑에 깔린다. 그래서 body로 옮겨 그린다.
 * 새 알림이 오면(key가 바뀌면) 다시 위에서 내려온다.
 */
export function TopSnackbar({
  state,
  onClose,
}: {
  state: SnackbarState | null;
  onClose: () => void;
}) {
  if (!state || typeof document === "undefined") return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-v2-x4 pt-safe">
      <EnterFromTop
        key={state.key}
        className="w-full max-w-[var(--roam-v2-size-content-max-width)]"
      >
        <Snackbar state={state} onClose={onClose} className="w-full" />
      </EnterFromTop>
    </div>,
    document.body,
  );
}

/**
 * 알림이 정한 자리에 띄운다. `state.top`이면 화면 맨 위(TopSnackbar), 아니면 그 화면의 아래 자리(Snackbar).
 * 로그인 제안은 어느 화면에서 뜨든 위 하나다(12-12 Ted, AB-1 위/아래 A/B를 접음).
 */
export function PlacedSnackbar({
  state,
  onClose,
  className,
}: {
  state: SnackbarState | null;
  onClose: () => void;
  className?: string;
}) {
  if (state?.top) return <TopSnackbar state={state} onClose={onClose} />;
  return <Snackbar state={state} onClose={onClose} className={className} />;
}

/** CSS 시간 값("150ms", "0.15s")을 ms로. 못 읽으면 0. */
function toMs(v: string): number {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 0;
  return v.trim().endsWith("ms") ? n : n * 1000;
}

/**
 * 위에서 내려오며 나타난다. 시간과 곡선은 Roam-design 토큰 `--roam-v2-motion-enter-*`.
 * 움직임 줄이기를 켠 분에게는 옅어지기만 한다.
 * CSS 애니메이션이 아니라 Web Animations API로 거는 까닭: globals.css의 움직임 줄이기 전역 규칙이
 * `animation-duration`을 0.01ms로 덮어 CSS로는 옅어지기도 보이지 않는다. `el.animate()`는 그 규칙을 받지 않는다.
 */
function EnterFromTop({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    const css = getComputedStyle(document.documentElement);
    const duration = toMs(css.getPropertyValue("--roam-v2-motion-enter-duration"));
    const easing = css.getPropertyValue("--roam-v2-motion-enter-easing").trim() || "linear";
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const frames = reduce
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: "translateY(-100%)" },
          { opacity: 1, transform: "translateY(0)" },
        ];
    const a = el.animate(frames, { duration, easing });
    return () => a.cancel();
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
