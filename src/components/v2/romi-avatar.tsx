import { clsx } from "clsx";
import { V2_PX } from "@/styles/v2/lengths.generated";

/**
 * UI/로미 아바타(Figma 2991:631) — 라이트는 흰 원 + Ink 로미(브랜드 규칙 §8), 다크는 원 없이 흰 선만(UI 28-09 D3, 12-13 Ted).
 * 원 칠은 `romi.circle`, 테두리는 `romi.circle-border`, 로미 선은 `romi.line`(셋 다 다크에서 바뀐다).
 * 그림자(s1)는 원에 붙는 것이라 원이 투명한 다크(D3)에서는 끈다 — 남기면 보이지 않는 원의 그림자만 떠 보인다(12-13).
 * 다크 판정은 v2 토큰이 다크 값으로 바뀌는 것과 같은 `.dark` 클래스(next-themes)다.
 * 28은 줄과 알약, 36은 카드 윗선, 48은 시트 머리. 지도 부스 위에는 올리지 않는다.
 * 그림 모양은 Figma Romi Default 그대로(public/romi/romi-default-ink.svg)이고, 색은 그 모양을 가면으로 써서 토큰으로 칠한다.
 */
const MASK = "url(/romi/romi-default-ink.svg)";
const SIZE = {
  sm: {
    box: "size-[var(--roam-v2-size-romi-avatar-sm)]",
    ink: V2_PX["size-romi-ink-sm"],
  },
  md: {
    box: "size-[var(--roam-v2-size-romi-avatar-md)]",
    ink: V2_PX["size-romi-ink-md"],
  },
  lg: {
    box: "size-[var(--roam-v2-size-romi-avatar-lg)]",
    ink: V2_PX["size-romi-ink-lg"],
  },
} as const;

export function RomiAvatar({
  size = "md",
  className,
}: {
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const s = SIZE[size];
  return (
    <span
      aria-hidden
      className={clsx(
        "flex shrink-0 items-center justify-center rounded-v2-full border border-v2-romi-circle-border bg-v2-romi-circle shadow-v2-s1 [.dark_&]:shadow-none",
        s.box,
        className,
      )}
    >
      <span
        className="block bg-v2-romi-line"
        style={{
          width: s.ink,
          height: s.ink,
          maskImage: MASK,
          WebkitMaskImage: MASK,
          maskSize: "contain",
          WebkitMaskSize: "contain",
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
        }}
      />
    </span>
  );
}
