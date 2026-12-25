import "server-only";
// 리포트 페이지가 읽는 길. 던지지 않는다 — 표가 없으면(0112 적용 전) missing, 못 읽으면 error로 화면이 까닭을 보인다.
import { isMissingTableError } from "@/lib/repositories/errors";
import { getReportSnapshotStore } from "./snapshot-server";
import { REPORT_BOT_NAMES, type ReportBot, type ReportSnapshot } from "./snapshot-store";

export type Loaded<T> = { state: "ok"; value: T } | { state: "missing" } | { state: "error" };

async function guard<T>(what: string, run: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { state: "ok", value: await run() };
  } catch (e) {
    if (isMissingTableError(e)) return { state: "missing" };
    console.error(`[reports] ${what} 실패`, e instanceof Error ? e.message : e);
    return { state: "error" };
  }
}

/** 봇마다 최근 날짜 목록. 내용은 읽지 않는다(날짜 칸 하나). */
export function loadReportDays(limit = 60): Promise<Loaded<Record<ReportBot, string[]>>> {
  return guard("날짜 목록", async () => {
    const store = getReportSnapshotStore();
    const lists = await Promise.all(REPORT_BOT_NAMES.map((b) => store.listDays(b, limit)));
    return Object.fromEntries(REPORT_BOT_NAMES.map((b, i) => [b, lists[i]])) as Record<ReportBot, string[]>;
  });
}

export function loadReport(bot: ReportBot, day: string): Promise<Loaded<ReportSnapshot | null>> {
  return guard("스냅샷", () => getReportSnapshotStore().get(bot, day));
}
