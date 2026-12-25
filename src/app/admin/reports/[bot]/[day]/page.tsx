import Link from "next/link";
import { notFound } from "next/navigation";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { OwlReport } from "@/components/admin/reports/owl-report";
import { parseOwlSnapshot } from "@/lib/owl/snapshot";
import { loadReport } from "@/lib/reports/load";
import { MISSING_0112 } from "@/lib/reports/snapshot-server";
import { REPORT_BOTS, isDay, isReportBot } from "@/lib/reports/snapshot-store";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ bot: string; day: string }> };

export async function generateMetadata({ params }: Props) {
  const { bot, day } = await params;
  return { title: isReportBot(bot) ? `${REPORT_BOTS[bot].title} ${day}` : "리포트" };
}

/**
 * 하루 리포트 한 장(2026-12-22 Ted 결정, 슬랙 봇 공통 기반). 저장된 스냅샷(0112)만 읽고 다시 계산하지 않는다.
 * 지금은 지표부엉이만 그린다. 소식참새는 저장을 시작하는 다음 PR에서 그린다.
 */
export default async function AdminReportDayPage({ params }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { bot, day } = await params;
  if (!isReportBot(bot) || !isDay(day)) notFound();
  const loaded = await loadReport(bot, day);

  let body: React.ReactNode;
  if (loaded.state === "missing") body = <Note>{`기록 없음. ${MISSING_0112}.`}</Note>;
  else if (loaded.state === "error") body = <Note>리포트를 읽지 못했어요. 잠시 뒤 다시 열어 주세요.</Note>;
  else if (!loaded.value) body = <Note>이 날 저장한 리포트가 없어요.</Note>;
  else if (bot === "owl") {
    const snap = parseOwlSnapshot(loaded.value.version, loaded.value.data);
    body = snap ? <OwlReport snap={snap} createdAt={loaded.value.createdAt} /> : <Note>{`읽을 수 없는 모양이에요(버전 ${loaded.value.version}).`}</Note>;
  } else body = <Note>이 봇의 리포트 화면은 아직 없어요.</Note>;

  return (
    <div className="grid gap-5">
      <div>
        <Link href="/admin/reports" className="text-xs text-muted-foreground hover:underline">
          날짜별 리포트
        </Link>
        <h1 className="text-2xl font-bold">
          {REPORT_BOTS[bot].label} {day}
        </h1>
      </div>
      {body}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}
