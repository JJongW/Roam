"use client";

import { useEffect, useState } from "react";
import { clsx } from "clsx";
import { CalendarDays } from "lucide-react";

/** 끈이 머무는 시간. Figma 27-04 A-1 시안 값(3초). */
export const HEAD_BAND_MS = 3000;

/**
 * UI 27-04 A(12-12 Ted, Ted 아이디어 "끈 툴팁"). 홈을 열면 머리 가운데로 검은 끈 한 줄이 내려와 3초 머문 뒤
 * 위로 올라가 사라진다. 사라진 뒤 머리에는 로미와 종만 남는다. 다시 보려면 홈을 다시 연다.
 * 문장은 예전 머리 제목과 같다("다음 박람회는 12월 17일에 열려요", "오늘은 한 곳이 열려 있어요").
 * - 화면 읽기 프로그램은 끈과 상관없이 늘 같은 제목을 읽는다(h1은 화면에서만 숨긴다).
 * - 움직임 줄이기를 켠 분에게는 미끄러짐 없이 나타났다 사라진다.
 * - 미정(27-04 Q2): 몇 초 머물지, 열 때마다인지 하루 한 번인지. 시안대로 3초, 열 때마다로 둔다.
 */
export function HomeHeadBand({ text }: { text: string }) {
  const [phase, setPhase] = useState<"before" | "shown" | "gone">("before");
  useEffect(() => {
    // 첫 그림 뒤에 내려오게 한 프레임 미룬다(그리기 전에 바꾸면 미끄러짐 없이 바로 보인다).
    const raf = requestAnimationFrame(() => setPhase("shown"));
    const t = setTimeout(() => setPhase("gone"), HEAD_BAND_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, []);
  return (
    <>
      <h1 className="sr-only">{text}</h1>
      <p
        aria-hidden
        className={clsx(
          "pointer-events-none absolute left-1/2 top-1/2 flex max-w-full -translate-x-1/2 items-center gap-v2-x1-5 whitespace-nowrap rounded-v2-full bg-v2-bg-neutral-solid px-v2-x4 py-v2-x2-5 text-v2-t4 font-v2-medium text-v2-fg-neutral-inverted transition duration-[var(--roam-v2-duration-d6)] ease-v2-enter motion-reduce:transition-opacity",
          phase === "shown"
            ? "-translate-y-1/2 opacity-100"
            : "-translate-y-[var(--roam-v2-spacing-x14)] opacity-0",
        )}
      >
        <CalendarDays
          aria-hidden
          className="size-[var(--roam-v2-icon-size-sm)] shrink-0"
        />
        {text}
      </p>
    </>
  );
}
