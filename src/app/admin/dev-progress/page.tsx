import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { DOC_REPOS } from "@/lib/admin/decisions";
import { devWarningsOf, loadDevProgress, type DevProgressView } from "@/lib/admin/dev-progress-load";
import { LONG_OPEN_DAYS, RECENT_MERGED_DAYS, type GhPr, type ItemRow, type ItemState } from "@/lib/admin/dev-progress";
import { Card } from "@/components/ui/card";
import { LineChartSvg } from "@/components/admin/line-chart-svg";
import { dayX, xDay } from "@/lib/admin/line-chart";
import { DeferButton } from "@/components/admin/dev-progress/defer-button";
import { RoadmapBoard } from "@/components/admin/dev-progress/roadmap-board";
import { ROADMAP_PATH, statusCounts, type FlowStep } from "@/lib/admin/roadmap";
import { cn } from "@/lib/utils";

export const metadata = { title: "개발 진행" };
export const dynamic = "force-dynamic";

/**
 * 관리자 > 기획과 결정 > 개발 진행(2026-12-08 PRD 인터뷰 15, 시안 B). PRD에서 정한 것이 PR, 머지, 배포까지 어디 왔는지 읽기만 해요.
 * 원천: Roam-design Plan "PRD 항목별 진행" 표, 세 레포 PR(첫 줄 `PRD: 인터뷰 N 항목`), GitHub 배포와 검사, 워커 heartbeat 커밋, 소식참새 TestFlight.
 * 승인자 역할만 봐요(0089). 버튼은 "GitHub에서 열기"와 "미룸"뿐이에요. Roam-worker 갱신 버튼은 두지 않아요(Ted에게 물어요).
 * 버린 안 A(PR 보드)와 C(시간선)의 단점: PR이 없는 PRD 항목이 안 보여요.
 */
export default async function AdminDevProgressPage() {
  // 비공개 레포 내용이 보여서 승인자 역할만 열어요(인터뷰 15). 막히면 "이 화면은 승인자만 볼 수 있어요".
  const blocked = await adminPageGate({ role: "approver" });
  if (blocked) return blocked;
  const repo = await getRepository();
  const v = await loadDevProgress(repo);
  const warnings = devWarningsOf({ deploy: v.deploy, worker: v.worker, missing: v.migrations.missing });

  return (
    <div data-admin-wide className="grid gap-6">
      <div>
        <h1 className="text-2xl font-bold">개발 진행</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          PRD에서 정한 것이 PR과 머지, 배포까지 어디 왔는지 봐요. 원본은 GitHub와 레포 문서이고, 여기서는 읽기만 해요.
        </p>
      </div>

      <TopAlerts v={v} warnings={warnings} />
      <SummaryCards v={v} />
      <DevFlow v={v} />
      <Roadmap v={v} />
      <ItemTable v={v} />
      <Unlinked prs={v.unlinked} />

      <section aria-label="개발 그래프" className="grid gap-4 md:grid-cols-2">
        <Card className="p-4">
          <DevLineChart title="날짜별 머지 수(세 레포)" points={v.graph.merges} />
        </Card>
        <Card className="p-4">
          <DevLineChart title="PRD 항목 끝남 누적" points={v.graph.done} empty={v.planReason ?? "기록 없음"} />
        </Card>
      </section>

      <Notes v={v} />
    </div>
  );
}

const kst = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );
const prLabel = (p: Pick<GhPr, "repo" | "number">) => (p.repo === "roam" ? `#${p.number}` : `${DOC_REPOS[p.repo].label} #${p.number}`);

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">
      {children}
    </a>
  );
}

/** 맨 위: 배포와 검사 실패, 실행본 뒤처짐, 마이그레이션 미적용(홈 경고 줄과 같은 문구). */
function TopAlerts({ v, warnings }: { v: DevProgressView; warnings: ReturnType<typeof devWarningsOf> }) {
  const checks = v.checks.failures;
  if (warnings.length === 0 && checks.length === 0) return null;
  return (
    <section aria-label="실패와 경고" className="grid gap-2">
      {warnings.map((w) => (
        <div key={w.key} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className={cn("shrink-0 text-xs font-bold", w.key === "deploy" ? "text-destructive" : "text-warning")}>
            {w.key === "deploy" ? "배포 실패" : w.key === "worker" ? "실행본" : "적용 전"}
          </span>
          <p className="min-w-0 flex-1">{w.text}</p>
          {w.key === "deploy" && v.deploy.ok && v.deploy.data?.url && <Ext href={v.deploy.data.url}>GitHub에서 열기</Ext>}
          {w.key.startsWith("migration:") && (
            <Link href={w.href} className="shrink-0 font-bold text-primary hover:underline">
              {w.link}
            </Link>
          )}
        </div>
      ))}
      {checks.map((c) => (
        <div key={`${c.repo}:${c.name}`} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className="shrink-0 text-xs font-bold text-destructive">검사 실패</span>
          <p className="min-w-0 flex-1">
            {DOC_REPOS[c.repo].label} {DOC_REPOS[c.repo].ref}의 {c.name} 검사가 실패했어요
          </p>
          {c.url && <Ext href={c.url}>GitHub에서 열기</Ext>}
        </div>
      ))}
    </section>
  );
}

function Stat({ label, value, tone, children }: { label: string; value: string; tone?: "bad" | "warn" | "mute"; children?: React.ReactNode }) {
  return (
    <Card className="grid content-start gap-1 p-4">
      <small className="text-xs text-muted-foreground">{label}</small>
      <strong
        className={cn(
          "text-lg font-extrabold",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warning",
          tone === "mute" && "text-sm font-semibold text-muted-foreground",
        )}
      >
        {value}
      </strong>
      <div className="text-xs text-muted-foreground">{children}</div>
    </Card>
  );
}

function SummaryCards({ v }: { v: DevProgressView }) {
  const d = v.deploy;
  const w = v.worker;
  const tf = v.testflight;
  return (
    <section aria-label="요약" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {!d.ok ? (
        <Stat label="운영 배포" value="못 읽음" tone="mute">
          {d.reason}
        </Stat>
      ) : !d.data ? (
        <Stat label="운영 배포" value="기록 없음" tone="mute" />
      ) : (
        <Stat
          label="운영 배포"
          value={d.data.state === "success" ? "성공" : d.data.state === "failure" || d.data.state === "error" ? "실패" : "진행 중"}
          tone={d.data.state === "failure" || d.data.state === "error" ? "bad" : undefined}
        >
          {d.data.sha.slice(0, 8)}, {kst(d.data.createdAt)}
        </Stat>
      )}

      <Stat label={`오래 열린 PR(${LONG_OPEN_DAYS}일 넘음)`} value={`${v.longOpen.length}개`} tone={v.longOpen.length ? "warn" : undefined}>
        {v.longOpen.length === 0 ? (
          "없어요"
        ) : (
          <ul className="grid gap-0.5">
            {v.longOpen.slice(0, 5).map((p) => (
              <li key={`${p.repo}${p.number}`} className="truncate" title={p.title}>
                <Ext href={p.url}>{prLabel(p)}</Ext> {p.days}일
              </li>
            ))}
          </ul>
        )}
      </Stat>

      {w.state === "unknown" ? (
        <Stat label="Roam-worker 실행본" value={w.commit ? w.commit.slice(0, 8) : "모름"} tone="mute">
          {w.reason}
        </Stat>
      ) : w.state === "current" ? (
        <Stat label="Roam-worker 실행본" value="main과 같음">
          {w.commit.slice(0, 8)}
        </Stat>
      ) : w.state === "behind-docs" ? (
        <Stat label="Roam-worker 실행본" value={`${w.aheadBy}커밋 뒤`}>
          {w.commit.slice(0, 8)}. 그 사이 worker/는 안 바뀌었어요
        </Stat>
      ) : (
        <Stat label="Roam-worker 실행본" value={`${w.aheadBy}커밋 뒤`} tone="warn">
          {w.commit.slice(0, 8)}. 워커 코드가 바뀐 머지{w.prs.length ? `: ${w.prs.map((n) => `#${n}`).join(" ")}` : "가 있어요"}. 갱신은 Ted에게 물어요
        </Stat>
      )}

      {tf.state === "ok" ? (
        <Stat label="TestFlight" value={`${tf.build.version ?? "?"} (${tf.build.build})`}>
          {kst(tf.build.uploadedAt)} 올림. 소식참새가 하루 한 번 읽어 최대 하루 늦어요
        </Stat>
      ) : (
        <Stat label="TestFlight" value="기록 없음" tone="mute">
          {tf.state === "missing"
            ? "빌드 표(0093)가 아직 없어요"
            : tf.state === "error"
              ? "빌드 기록을 읽지 못했어요"
              : "소식참새가 아직 빌드를 남기지 않았어요(0093 적용과 Roam-worker 갱신 뒤)"}
        </Stat>
      )}

      <Stat label="Ted 할 일" value={`${v.tedTodos.length}개`} tone={v.tedTodos.length ? "warn" : undefined}>
        {v.tedTodos.length === 0 ? (
          "PR 본문과 마이그레이션에서 찾은 게 없어요"
        ) : (
          <ul className="grid gap-0.5">
            {v.tedTodos.slice(0, 6).map((t, i) => (
              <li key={i} className="line-clamp-2" title={t.text}>
                {t.text} <span className="whitespace-nowrap">({t.from.startsWith("마이그레이션") ? "운영" : <Ext href={t.href}>{t.from}</Ext>})</span>
              </li>
            ))}
            {v.tedTodos.length > 6 && <li>그 밖에 {v.tedTodos.length - 6}개</li>}
          </ul>
        )}
      </Stat>

      <RoadmapStat v={v} />
    </section>
  );
}

function RoadmapStat({ v }: { v: DevProgressView }) {
  const r = v.roadmap;
  if (r.state !== "ok" || !r.rows)
    return (
      <Stat label="로드맵" value={r.state === "missing" ? "파일 없음" : "못 읽음"} tone="mute">
        {r.state === "missing" ? "로드맵 파일이 아직 없어요" : r.state === "error" ? r.reason : "로드맵 표를 찾지 못했어요"}
      </Stat>
    );
  const c = statusCounts(r.rows);
  const now = r.rows.filter((x) => x.periodKnown === "지금").length;
  const ted = c["Ted 적용 대기"] + c["결정 대기"];
  return (
    <Stat label="로드맵" value={`지금 ${now}개`} tone={ted ? "warn" : undefined}>
      Ted 적용 대기 {c["Ted 적용 대기"]}, 결정 대기 {c["결정 대기"]}
    </Stat>
  );
}

const roadmapFile = `Roam-design ${DOC_REPOS.design.ref}의 ${ROADMAP_PATH}`;

/** 로드맵 파일이 없거나 못 읽을 때 안내. 파일이 없는 건 오류가 아니에요(헤더가 만드는 중). */
function RoadmapUnavailable({ v, title }: { v: DevProgressView; title: string }) {
  const r = v.roadmap;
  if (r.state === "ok") return null;
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
      <b>{title}</b>
      <p className="mt-1 text-xs text-muted-foreground">
        {r.state === "missing"
          ? `로드맵 파일이 아직 없어요. ${roadmapFile}이 머지되면 여기 보여요.`
          : `로드맵 파일을 읽지 못했어요: ${r.reason}. 이 칸은 비워 둬요.`}
      </p>
    </section>
  );
}

/** 개발 흐름: 단계를 순서대로 옆으로 놓고 좁은 화면에서는 줄을 바꿔요. 사람 문은 "없음"이 아닐 때만 작은 꼬리표로. */
function DevFlow({ v }: { v: DevProgressView }) {
  const r = v.roadmap;
  if (r.state !== "ok") return <RoadmapUnavailable v={v} title="개발 흐름과 로드맵" />;
  return (
    <section aria-label="개발 흐름" className="grid gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-lg font-bold">개발 흐름</h2>
        <span className="text-xs text-muted-foreground">
          원천은 {roadmapFile}이에요{r.updated ? `. ${r.updated} 갱신` : ""}
        </span>
      </div>
      {!r.flow ? (
        <p className="text-xs text-muted-foreground">파일에서 &quot;개발 흐름&quot; 표를 찾지 못했어요.</p>
      ) : r.flow.length === 0 ? (
        <p className="text-xs text-muted-foreground">단계가 아직 없어요.</p>
      ) : (
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          {r.flow.map((s, i) => (
            <FlowCard key={i} s={s} />
          ))}
        </ol>
      )}
    </section>
  );
}

function FlowCard({ s }: { s: FlowStep }) {
  return (
    <li className="grid content-start gap-1 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-bold">{s.order}</span>
        <b className="min-w-0 flex-1 font-semibold">{s.step}</b>
      </div>
      {s.who && <small className="text-xs text-muted-foreground">{s.who}</small>}
      {s.does && <p className="line-clamp-3 text-xs" title={s.does}>{s.does}</p>}
      {s.doneWhen && (
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold">끝 기준</span> {s.doneWhen}
        </p>
      )}
      {s.humanGate && (
        <span className="mt-0.5 w-fit rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning" title="사람이 열어야 넘어가요">
          사람 문: {s.humanGate}
        </span>
      )}
    </li>
  );
}

function Roadmap({ v }: { v: DevProgressView }) {
  const r = v.roadmap;
  // 못 읽을 때 안내는 개발 흐름 자리에 한 번만 보여요.
  if (r.state !== "ok") return null;
  return (
    <section aria-label="로드맵" className="grid gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-lg font-bold">로드맵</h2>
        {r.rows && <span className="text-xs text-muted-foreground">모든 항목 {r.rows.length}</span>}
      </div>
      {!r.rows ? (
        <p className="text-xs text-muted-foreground">파일에서 &quot;로드맵&quot; 표를 찾지 못했어요.</p>
      ) : (
        <RoadmapBoard rows={r.rows} />
      )}
      {r.warnings.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer font-semibold text-warning">파일에서 읽다 걸린 곳 {r.warnings.length}개</summary>
          <ul className="mt-1 grid gap-0.5">
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const STATE_LABEL: Record<ItemState, string> = { none: "PR 없음", deferred: "미룸", unread: "PR 못 읽음", open: "PR 열림", merged: "머지" };
const STATE_TONE: Record<ItemState, string> = {
  none: "font-bold text-destructive",
  deferred: "font-semibold text-muted-foreground",
  unread: "text-muted-foreground",
  open: "text-primary",
  merged: "text-success",
};
const ROW_TONE: Record<ItemState, string> = {
  none: "bg-destructive/5",
  deferred: "bg-secondary text-muted-foreground",
  unread: "",
  open: "",
  merged: "",
};

function ItemTable({ v }: { v: DevProgressView }) {
  if (!v.items) {
    return (
      <section aria-label="PRD 항목" className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
        <b>PRD 항목</b>
        <p className="mt-1 text-xs text-muted-foreground">{v.planReason}. 이 칸은 비워 둬요.</p>
      </section>
    );
  }
  const rows = v.items;
  const count = (s: ItemState) => rows.filter((r) => r.state === s).length;
  const deferDisabled =
    v.deferrals === "missing" ? "미룸 표(0093) 적용 전" : v.deferrals === "error" ? "미룸 기록을 읽지 못했어요" : null;
  return (
    <section aria-label="PRD 항목" className="grid gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-lg font-bold">PRD 항목</h2>
        <span className="text-xs text-muted-foreground">
          모든 항목 {rows.length}, PR 없음 {count("none")}, 미룸 {count("deferred")}, PR 못 읽음 {count("unread")}, PR 열림 {count("open")}, 머지 {count("merged")}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        원천은 Roam-design Plan의 &quot;PRD 항목별 진행&quot; 표예요. PR은 본문 첫 줄 &quot;PRD: 인터뷰 N 항목&quot;과 Plan 표 PR 칸으로 이어요. 검증은 PR 리뷰 수예요.
      </p>
      {v.prReasons.length > 0 && (
        <p className="text-xs text-warning">
          PR 목록을 못 읽은 레포가 있어요({v.prReasons.map((r) => DOC_REPOS[r.repo].label).join(", ")}). 그 레포 PR로 이어질 항목도 &quot;PR 없음&quot;으로 보일 수 있어요.
        </p>
      )}

      {/* 넓은 화면: 표 */}
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-3 py-2 font-semibold">PRD 항목(정한 곳)</th>
              <th className="px-3 py-2 font-semibold">상태</th>
              <th className="px-3 py-2 font-semibold">PR</th>
              <th className="px-3 py-2 font-semibold">검증</th>
              <th className="px-3 py-2 font-semibold">머지</th>
              <th className="px-3 py-2 font-semibold">Ted 할 일</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item.key} className={cn("border-b border-border align-top last:border-0", ROW_TONE[r.state])}>
                <td className="max-w-80 px-3 py-2">
                  <b className="block font-semibold">{r.item.label}</b>
                  <small className="text-xs text-muted-foreground">
                    {r.item.basis}
                    {r.item.remaining && `. ${r.item.remaining}`}
                  </small>
                </td>
                <td className={cn("whitespace-nowrap px-3 py-2 text-xs", STATE_TONE[r.state])}>{STATE_LABEL[r.state]}</td>
                <td className="px-3 py-2 text-xs">
                  <PrLinks r={r} />
                </td>
                <td className="px-3 py-2 text-xs">
                  <Reviews r={r} />
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{r.doneAt ? kst(r.doneAt) : "-"}</td>
                <td className="px-3 py-2 text-xs">{r.tedTodos.length ? r.tedTodos.join(", ") : "-"}</td>
                <td className="px-3 py-2">
                  {(r.state === "none" || r.state === "deferred") && (
                    <DeferButton itemKey={r.item.key} label={r.item.label} deferred={r.state === "deferred"} disabledReason={deferDisabled} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 좁은 화면(390px): 카드로 접는다 */}
      <ul className="grid gap-2 md:hidden">
        {rows.map((r) => (
          <li key={r.item.key} className={cn("grid gap-1.5 rounded-xl border border-border bg-card p-3 text-sm", ROW_TONE[r.state])}>
            <div className="flex items-start justify-between gap-2">
              <b className="font-semibold">{r.item.label}</b>
              <span className={cn("shrink-0 text-xs", STATE_TONE[r.state])}>{STATE_LABEL[r.state]}</span>
            </div>
            <small className="text-xs text-muted-foreground">{r.item.basis}</small>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              <dt className="text-muted-foreground">PR</dt>
              <dd>
                <PrLinks r={r} />
              </dd>
              <dt className="text-muted-foreground">검증</dt>
              <dd>
                <Reviews r={r} />
              </dd>
              <dt className="text-muted-foreground">머지</dt>
              <dd>{r.doneAt ? kst(r.doneAt) : "-"}</dd>
              {r.tedTodos.length > 0 && (
                <>
                  <dt className="text-muted-foreground">Ted 할 일</dt>
                  <dd>{r.tedTodos.join(", ")}</dd>
                </>
              )}
            </dl>
            {(r.state === "none" || r.state === "deferred") && (
              <DeferButton itemKey={r.item.key} label={r.item.label} deferred={r.state === "deferred"} disabledReason={deferDisabled} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PrLinks({ r }: { r: ItemRow }) {
  if (r.prs.length === 0 && r.missingRefs.length === 0) return <>-</>;
  return (
    <span className="flex flex-wrap gap-x-2">
      {r.prs.map((p) => (
        <span key={`${p.repo}${p.number}`} title={p.title}>
          <Ext href={p.url}>{prLabel(p)}</Ext>
          {p.state === "open" && <span className="text-muted-foreground"> 열림</span>}
        </span>
      ))}
      {r.missingRefs.map((p) => (
        <span key={`${p.repo}${p.number}`} className="text-muted-foreground" title="GitHub에서 이 PR을 읽지 못했어요">
          {prLabel(p)} 못 읽음
        </span>
      ))}
    </span>
  );
}

function Reviews({ r }: { r: ItemRow }) {
  if (r.prs.length === 0) return <>-</>;
  if (r.reviews.length === 0) return <span className="text-muted-foreground">못 읽음</span>;
  const total = r.reviews.reduce((n, x) => n + x.info.count, 0);
  const reason = r.reviews.map((x) => x.info.lastReason).find(Boolean);
  return (
    <span title={reason ?? undefined}>
      {total === 0 ? "리뷰 0" : `반복 ${total}`}
      {reason && <span className="block text-muted-foreground line-clamp-2">{reason}</span>}
    </span>
  );
}

function Unlinked({ prs }: { prs: GhPr[] }) {
  return (
    <section aria-label="PRD 항목에 안 이어진 PR" className="grid gap-2">
      <h2 className="text-base font-bold">PRD 항목에 안 이어진 PR(최근 {RECENT_MERGED_DAYS}일 머지)</h2>
      {prs.length === 0 ? (
        <p className="text-xs text-muted-foreground">없어요.</p>
      ) : (
        <ul className="grid gap-1 text-sm">
          {prs.slice(0, 20).map((p) => (
            <li key={`${p.repo}${p.number}`} className="flex flex-wrap items-baseline gap-x-2">
              <Ext href={p.url}>{prLabel(p)}</Ext>
              <span className="min-w-0 flex-1 truncate">{p.title}</span>
              <small className="text-xs text-muted-foreground">{kst(p.mergedAt!)}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Notes({ v }: { v: DevProgressView }) {
  const reasons = [
    ...v.prReasons.map((r) => `${DOC_REPOS[r.repo].label} PR: ${r.reason}`),
    ...v.checks.reasons,
    ...v.migrations.reasons,
    ...(v.planReason ? [v.planReason] : []),
    ...(v.roadmap.state === "error" ? [`로드맵 파일을 읽지 못했어요: ${v.roadmap.reason}`] : []),
  ];
  return (
    <footer className="grid gap-1 text-xs text-muted-foreground">
      <p>
        {kst(v.readAt)}에 읽었어요. GitHub 응답은 5분 동안 같은 값을 써요. 레포는 Roam main, Roam-ios dev, Roam-design master예요.
      </p>
      {reasons.length > 0 && (
        <ul className="grid gap-0.5">
          {reasons.map((r, i) => (
            <li key={i}>못 읽은 칸: {r}</li>
          ))}
        </ul>
      )}
    </footer>
  );
}

const mdOf = (x: number) => {
  const d = xDay(x);
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
};

/** 개발 그래프 한 장: 제목, 기간, 공용 선 그래프(마지막 값과 표로 보기). */
function DevLineChart({ title, points, empty }: { title: string; points: { date: string; value: number }[]; empty?: string }) {
  const series = [{ id: "v", label: title, color: "var(--primary)", points: points.map((p) => ({ x: dayX(p.date), y: p.value })) }];
  return (
    <section className="grid gap-2" aria-label={title}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold">{title}</h3>
        {points.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {mdOf(dayX(points[0].date))} ~ {mdOf(dayX(points[points.length - 1].date))}
          </span>
        )}
      </div>
      <LineChartSvg series={series} ariaLabel={title} formatX={mdOf} formatY={(v) => `${v}개`} legend={false} showLast table empty={empty} />
    </section>
  );
}
