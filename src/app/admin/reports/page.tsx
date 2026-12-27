import Link from "next/link";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { loadReportDays } from "@/lib/reports/load";
import { MISSING_0112 } from "@/lib/reports/snapshot-server";
import { REPORT_BOTS, REPORT_BOT_NAMES } from "@/lib/reports/snapshot-store";

export const metadata = { title: "날짜별 리포트" };
export const dynamic = "force-dynamic";

/**
 * 관리자 > 날짜별 리포트(2026-12-22 Ted 결정, 슬랙 봇 공통 기반). 봇이 그날 저장한 스냅샷(0112)을 날짜로 고른다.
 * 슬랙 글의 링크 /reports/<봇>/<날짜>는 여기 아래로 온다. 관리자 로그인 뒤에만 보이고 외부 공유는 없다.
 * 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
 */
export default async function AdminReportsPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const days = await loadReportDays();

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-2xl font-bold">날짜별 리포트</h1>
        <p className="mt-1 text-sm text-muted-foreground">봇이 그날 저장한 리포트예요. 저장한 뒤에는 바뀌지 않아요.</p>
      </div>
      {days.state !== "ok" ? (
        <p className="text-sm text-muted-foreground">
          {days.state === "missing" ? `기록 없음. ${MISSING_0112}. 0112를 적용하면 다음 보고부터 쌓여요.` : "목록을 읽지 못했어요. 잠시 뒤 다시 열어 주세요."}
        </p>
      ) : (
        REPORT_BOT_NAMES.map((bot) => (
          <section key={bot} aria-label={REPORT_BOTS[bot].label} className="rounded-2xl border border-border bg-card px-4 py-3">
            <b className="text-sm">
              {REPORT_BOTS[bot].label} {REPORT_BOTS[bot].title}
            </b>
            {days.value[bot].length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {days.value[bot].map((d) => (
                  <li key={d}>
                    <Link href={`/admin/reports/${bot}/${d}`} className="rounded-full border border-border px-3 py-1 text-xs hover:bg-secondary">
                      {d}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">저장한 날 없음</p>
            )}
          </section>
        ))
      )}
    </div>
  );
}
