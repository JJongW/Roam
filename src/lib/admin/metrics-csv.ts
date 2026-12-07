import { kstDayOf } from "@/lib/owl/metrics";
import type { AppEventStat } from "@/lib/types";

const cell = (v: string | number | boolean | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  // 표 프로그램이 수식으로 읽지 않게 =,+,-,@로 시작하면 앞에 '를 붙인다.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** 지표 화면 원본 기록. 첫 줄은 칸 이름, 엑셀이 한글을 읽게 BOM을 붙인다. 계정 id는 넣지 않는다. */
export function eventsCsv(events: AppEventStat[], boothNames: Map<string, string>): string {
  const head = ["received_at", "kst_day", "name", "platform", "device", "booth_id", "booth_name", "undo", "load_ok"];
  const rows = events.map((e) =>
    [e.createdAt, kstDayOf(e.createdAt), e.name, e.platform, e.anonId, e.boothId, e.boothId ? boothNames.get(e.boothId) : "", e.undo, e.loadOk ?? ""].map(cell).join(","),
  );
  return `﻿${[head.join(","), ...rows].join("\n")}\n`;
}
