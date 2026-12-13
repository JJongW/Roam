"use client";

import { useEffect, useState } from "react";
import { todayISO } from "@/lib/exhibition/current";
import { emptyRomiMemory, pickRomiLine } from "@/lib/romi/romi-lines.generated";
import { romiPick, romiPickItem, romiShown, type RomiMoment, type RomiPick } from "@/lib/romi/memory";

/**
 * 기다림, 로그인 안내, 빈 상태처럼 쉬는 규칙이 없는(cap 없음) 로미 한 줄을 부른다(UI 28-08).
 * 첫 그림은 기억 없이 고른 첫 벌이라 서버 그림과 같고, 붙은 뒤 이 브라우저 기억으로 벌을 돌려 쓴다.
 */
export function useRomiLine(
  moment: RomiMoment,
  vars: Record<string, string> = {},
  flags: string[] = [],
  /** 같은 조건의 항목이 여럿이면 항목 id로 정한다(romiPickItem). */
  itemId?: string,
): RomiPick | null {
  const key = JSON.stringify([moment, vars, flags, itemId ?? null]);
  const [pick, setPick] = useState<RomiPick | null>(() => {
    const input = { vars, flags, day: todayISO() };
    return itemId
      ? romiPickItem(moment, itemId, input, emptyRomiMemory())
      : pickRomiLine(moment, input, emptyRomiMemory());
  });
  useEffect(() => {
    const [m, v, f, it] = JSON.parse(key) as [RomiMoment, Record<string, string>, string[], string | null];
    const input = { vars: v, flags: f, day: todayISO() };
    const p = it ? romiPickItem(m, it, input) : romiPick(m, input);
    // 브라우저 저장소(외부 상태)를 읽어 벌을 고른다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPick(p);
    if (p) romiShown(p, input);
  }, [key]);
  return pick;
}
