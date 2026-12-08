import Link from "next/link";
import {
  countDocs,
  DOC_FILTERS,
  DOC_REPOS,
  docKey,
  githubUrl,
  listDocs,
  matchesDoc,
  previewOf,
  readDoc,
  type DocFilter,
} from "@/lib/admin/decisions";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { DecisionInbox } from "@/components/admin/decisions/decision-inbox";
import { isApproverActor } from "@/lib/admin/access-server";
import { getAdminActor } from "@/lib/api/http";
import { loadDecisions, MISSING_0096 } from "@/lib/admin/decision-inbox-server";

export const metadata = { title: "기획과 결정" };
export const dynamic = "force-dynamic";

const LIST_LIMIT = 200;
type Props = { searchParams: Promise<{ f?: string; q?: string; doc?: string }> };

/**
 * 관리자 > 기획과 결정(2026-12-07 PRD 인터뷰 12, 시안 A). 레포가 원본이고 여기는 읽기만 해요.
 * 세 레포의 docs/decisions, Roam-design docs/product(PRD와 Plan, 인계 현황판)를 머지된 기본 브랜치에서 읽어요(lib/admin/decisions.ts).
 * 위 "결정으로 넘어온 것"(0096, 인터뷰 17)은 VOC 의견과 지표 경고에서 넘긴 것. 승인자가 답하면 닫히고 "닫힌 것"에 접혀 남아요.
 */
export default async function AdminDecisionsPage({ searchParams }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const sp = await searchParams;
  const f: DocFilter = DOC_FILTERS.some((x) => x.key === sp.f) ? (sp.f as DocFilter) : "all";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const { docs, sources } = await listDocs();
  const counts = countDocs(docs);
  const matched = docs.filter((d) => matchesDoc(d, f, q));
  const list = matched.slice(0, LIST_LIMIT);
  const selected = docs.find((d) => docKey(d) === sp.doc) ?? list[0] ?? null;
  const body = selected ? await readDoc(selected.repo, selected.path) : null;
  const preview = body ? previewOf(body) : null;
  const failed = sources.filter((s) => !s.ok);
  const [decisions, canAnswer] = await Promise.all([loadDecisions(), getAdminActor().then(isApproverActor)]);

  const href = (p: { f?: DocFilter; q?: string; doc?: string }) => {
    const u = new URLSearchParams();
    if (p.f && p.f !== "all") u.set("f", p.f);
    if (p.q) u.set("q", p.q);
    if (p.doc) u.set("doc", p.doc);
    const s = u.toString();
    return s ? `/admin/decisions?${s}` : "/admin/decisions";
  };

  return (
    <div data-admin-wide className="grid gap-5">
      <div>
        <h1 className="text-2xl font-bold">기획과 결정</h1>
        <p className="mt-1 text-sm text-muted-foreground">세 레포의 결정 문서와 PRD, 인계 현황판을 머지된 기본 브랜치에서 읽어요. 고치기는 레포에서 해요.</p>
      </div>

      <section aria-label="결정으로 넘어온 것" className="rounded-2xl border border-border bg-card px-4 py-3">
        <b className="text-sm">결정으로 넘어온 것</b>
        <div className="mt-2">
          {decisions.state === "ok" ? (
            <DecisionInbox items={decisions.items} canAnswer={canAnswer} />
          ) : (
            <p className="text-xs text-muted-foreground">
              {decisions.state === "missing" ? `기록 없음. ${MISSING_0096}. 0096을 적용하면 쌓여요.` : "기록을 읽지 못했어요. 잠시 뒤 다시 열어 주세요."}
            </p>
          )}
        </div>
      </section>

      {failed.length > 0 && (
        <ul className="grid gap-1 text-xs text-warning">
          {failed.map((s) => (
            <li key={`${s.repo}:${s.dir}`}>
              {DOC_REPOS[s.repo].label} {s.dir}: {s.reason}. 이 폴더는 기록 없음으로 보여요.
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <form action="/admin/decisions" className="flex items-center gap-2">
          {f !== "all" && <input type="hidden" name="f" value={f} />}
          <input
            name="q"
            defaultValue={q}
            placeholder="제목 찾기"
            aria-label="제목 찾기"
            className="h-9 min-w-[220px] rounded-lg border border-border bg-card px-3 text-sm"
          />
        </form>
        {DOC_FILTERS.map((x) => (
          <Link
            key={x.key}
            href={href({ f: x.key, q })}
            aria-current={x.key === f ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold",
              x.key === f ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-secondary",
            )}
          >
            {x.label} {counts[x.key]}
          </Link>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">날짜순</span>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-2xl border border-border bg-card" role="list" aria-label="문서 목록">
          <div className="grid grid-cols-[1fr_7rem_4rem] gap-3 bg-secondary px-4 py-2 text-[11px] font-bold text-muted-foreground">
            <span>제목</span>
            <span>레포</span>
            <span>날짜</span>
          </div>
          {list.length === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">맞는 문서가 없어요.</p>}
          {list.map((d) => (
            <Link
              key={docKey(d)}
              role="listitem"
              href={href({ f, q, doc: docKey(d) })}
              aria-current={selected && docKey(selected) === docKey(d) ? "true" : undefined}
              className={cn(
                "grid grid-cols-[1fr_7rem_4rem] items-center gap-3 border-t border-border px-4 py-2.5 text-sm hover:bg-secondary/60",
                selected && docKey(selected) === docKey(d) && "bg-primary/5",
              )}
            >
              <span className="truncate">{d.title}</span>
              <span className="truncate text-xs text-muted-foreground">{DOC_REPOS[d.repo].label}</span>
              <span className="text-xs tabular text-muted-foreground">{d.date ? d.date.slice(5) : "없음"}</span>
            </Link>
          ))}
          {matched.length > list.length && (
            <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
              {matched.length}개 중 {list.length}개만 보여요. 찾기로 좁혀 주세요.
            </p>
          )}
        </div>

        {selected ? (
          <Card className="grid content-start gap-3 p-5" aria-label="미리보기">
            <div>
              <span className="text-xs text-muted-foreground">
                {DOC_REPOS[selected.repo].label}
                {selected.date ? `, ${selected.date}` : ""}
              </span>
              <h2 className="text-lg font-bold">{preview?.heading ?? selected.title}</h2>
            </div>
            <p className="text-sm leading-relaxed">{preview?.paragraph ?? (body === null ? "본문을 읽지 못했어요. 기록 없음" : "첫 문단이 없어요.")}</p>
            <code className="break-all rounded-md bg-secondary px-2 py-1 text-[11px]">
              {DOC_REPOS[selected.repo].slug.split("/")[1]}/{selected.path}
            </code>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={githubUrl(selected)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 items-center rounded-md bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
              >
                GitHub에서 열기
              </a>
              <span className="text-xs text-muted-foreground">고치기는 레포에서 해요</span>
            </div>
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">문서 기록이 없어요.</p>
        )}
      </div>
    </div>
  );
}
