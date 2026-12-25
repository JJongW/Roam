"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { dayKo, label, system } from "@/lib/copy/v1";
import type { BoothEvent, WelcomeKit } from "@/lib/types";

/**
 * v1 상세에 있던 칸 가운데 브랜드 규칙에 맞는 것을 v2로 다시 세운다(W2, 2026-11-18).
 * - 이벤트: "이 부스 이벤트"(UI 27-11 A). 상시가 먼저, 다음 시작 순.
 * - 웰컴 키트, 다른 행사에서도, 함께 입점한 곳: 정보 줄과 같은 글자 위계.
 * - 이벤트 제목과 설명, 웰컴 키트 글은 주최나 브랜드가 쓴 원문이라 고치지 않는다(브랜드 규칙 §1 예외).
 */

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * UI 27-11 A(12-12 Ted) "이 부스 이벤트": 브랜드 소개 바로 아래. 시간, 제목, 날짜 세 가지만(UI/시간표 줄을 다시 씀).
 * 이 부스 안의 행사라 시간표 줄의 "곳"과 "지도에서 보기"는 빼고 날짜를 넣었다. 지난 행사는 흐리게(끝남).
 * 0건이면 머리도 줄도 없다(빈 상태 문구 없음). 예전 웹에만 있던 태그, 연사, 설명, "진행 중", 알림 받기 종은
 * Figma에 없어 뺐다.
 */
export function EventsSection({ events }: { events: BoothEvent[] }) {
  // 지금 시각은 처음 그릴 때 한 번만 잰다(렌더마다 바뀌지 않게).
  const [now] = useState(() => Date.now());
  if (events.length === 0) return null;
  const ordered = [
    ...events.filter((e) => e.standing),
    ...events
      .filter((e) => !e.standing)
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
  ];
  return (
    <section className="flex flex-col px-v2-x4 pt-v2-x5">
      <h2 className="pb-v2-x1 text-v2-t4 font-v2-bold text-v2-fg-neutral">
        {label.boothEvents}
      </h2>
      <ul>
        {ordered.map((e) => {
          const ended = !e.standing && Date.parse(e.endTime) < now;
          return (
            <li
              key={e.id}
              className={clsx(
                "flex items-start gap-v2-x4 py-v2-x2-5 font-v2-medium",
                ended ? "text-v2-fg-neutral-subtle" : "text-v2-fg-neutral",
              )}
            >
              <span className="w-v2-x12 shrink-0 text-v2-t5">
                {e.standing ? label.standing : hhmm(e.startTime)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
                <span className="break-words text-v2-t5">{e.title}</span>
                {!e.standing && (
                  <span
                    className={clsx(
                      "text-v2-t3",
                      ended
                        ? "text-v2-fg-neutral-subtle"
                        : "text-v2-fg-neutral-muted",
                    )}
                  >
                    {dayKo(e.startTime)}
                  </span>
                )}
              </span>
              {ended && <span className="sr-only">{label.eventEnded}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function WelcomeKitSection({ kit }: { kit?: WelcomeKit }) {
  if (!kit?.enabled) return null;
  return (
    <section className="flex flex-col gap-v2-x1 border-t border-v2-stroke-neutral-muted p-v2-x4">
      <h2 className="text-v2-t4 font-v2-bold text-v2-fg-neutral">
        {label.welcomeKit}
      </h2>
      <div className="flex items-center gap-v2-x3 py-v2-x1-5">
        <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
          <span className="text-v2-t5 font-v2-medium text-v2-fg-neutral">
            {kit.name}
          </span>
          {kit.description && (
            <span className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
              {kit.description}
            </span>
          )}
        </span>
        <span className="flex min-h-v2-x6 shrink-0 items-center rounded-v2-r1-5 bg-v2-bg-neutral-weak px-v2-x2 py-v2-x1 text-v2-t2 font-v2-medium text-v2-fg-neutral-muted">
          {system.welcomeKitPrepared(kit.remainingCount)}
        </span>
      </div>
    </section>
  );
}

export interface Appearance {
  boothId: string;
  exhibitionName: string;
  displayName: string;
  boothCode?: string;
}

/** 같은 브랜드의 다른 행사 출전. 그 행사에 적힌 이름 그대로(설계 2026-10-02 §3). */
export function AppearancesSection({ items }: { items: Appearance[] }) {
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col border-t border-v2-stroke-neutral-muted pt-v2-x4">
      <h2 className="px-v2-x4 text-v2-t4 font-v2-bold text-v2-fg-neutral">
        {label.otherFairs}
      </h2>
      <ul className="pb-v2-x2 pt-v2-x1">
        {items.map((a) => (
          <li key={a.boothId}>
            <Link
              href={`/booths/${a.boothId}`}
              prefetch={false}
              className="flex w-full items-center gap-v2-x3 px-v2-x4 py-v2-x3 active:bg-v2-bg-layer-default-pressed"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
                <span className="text-v2-t5 font-v2-medium text-v2-fg-neutral">
                  {a.exhibitionName}
                </span>
                <span className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                  {[`‘${a.displayName}’`, a.boothCode]
                    .filter(Boolean)
                    .join(" ")}
                </span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-[var(--roam-v2-icon-size-md)] shrink-0 text-v2-fg-neutral-muted"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 한 부스 자리에 함께 들어온 브랜드 이름. booth.aliases를 그대로 넘기지 말고 coExhibitorNames로 거른 것을 넘긴다. */
export function AliasesSection({ names }: { names?: string[] }) {
  if (!names?.length) return null;
  return (
    <section className="flex flex-col gap-v2-x2 border-t border-v2-stroke-neutral-muted p-v2-x4">
      <h2 className="text-v2-t4 font-v2-bold text-v2-fg-neutral">
        {label.togetherBooths(names.length)}
      </h2>
      <div className="flex flex-wrap gap-v2-x1-5">
        {names.map((n) => (
          <span
            key={n}
            className="flex min-h-v2-x6 items-center rounded-v2-r1-5 bg-v2-bg-neutral-weak px-v2-x2 py-v2-x1 text-v2-t2 font-v2-medium text-v2-fg-neutral-muted"
          >
            {n}
          </span>
        ))}
      </div>
    </section>
  );
}
