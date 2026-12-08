import { getRepository } from "@/lib/repositories";
import { getAdminActor } from "@/lib/api/http";
import { getPenguinStore } from "@/lib/penguin/store";
import { buildBotCards, recentFailures } from "@/lib/ops/bots";
import { adminApproverSlackId, loadApprovals } from "@/lib/ops/approvals";
import { AutomationView } from "@/components/admin/automation/automation-view";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "봇과 워커" };
export const dynamic = "force-dynamic";

/** 카드와 실패 줄이 읽는 기간. */
const WINDOW_DAYS = 7;
const RUN_LIMIT = 5000;
const ALIVE_LIMIT = 1000;

/**
 * 자동화(2026-12-07 Ted, PRD 인터뷰 7, 시안 자동화 A 봇별 카드): 승인 대기 → 봇과 워커 카드 → 최근 실패.
 * 버린 B(시간선)의 단점: 봇 하나가 오늘 돌았는지 보려면 줄을 훑어야 한다.
 * 상태는 bot_heartbeat(0085)에서만 센다. 표가 아직 없거나 못 읽으면 "기록 없음"으로 두고 이유를 한 줄 보인다.
 */
async function load() {
  const repo = await getRepository();
  const nowMs = Date.now();
  const since = new Date(nowMs - WINDOW_DAYS * 24 * 60 * 60_000).toISOString();
  // 실행 줄(7일)과 살아 있음 줄(하루)을 따로 읽는다. 살아 있음은 10분마다라 한 번에 읽으면 실행 줄이 개수 제한에 밀려난다.
  const aliveSince = new Date(nowMs - 24 * 60 * 60_000).toISOString();
  const [runRows, aliveRows, approvals, actor] = await Promise.all([
    repo.listBotHeartbeats({ since, kind: "run", limit: RUN_LIMIT }).catch(() => null),
    repo.listBotHeartbeats({ since: aliveSince, kind: "alive", limit: ALIVE_LIMIT }).catch(() => null),
    loadApprovals(repo, getPenguinStore()),
    getAdminActor(),
  ]);
  const runs = runRows && aliveRows ? [...runRows, ...aliveRows].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)) : null;
  return { runs, approvals, actor, nowMs };
}

export default async function AutomationPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { runs, approvals, actor, nowMs } = await load();
  return (
    <AutomationView
      cards={buildBotCards(runs ?? [], nowMs)}
      failures={recentFailures(runs ?? [])}
      runsError={runs === null}
      approvals={approvals.items}
      approvalErrors={approvals.errors}
      canApprove={!!adminApproverSlackId(actor)}
      nowMs={nowMs}
      windowDays={WINDOW_DAYS}
    />
  );
}
