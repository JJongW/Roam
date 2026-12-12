"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SHORT_SUMMARY_MAX_CHARS, shortSummaryIssues } from "@/lib/booth/short-summary";
import { cn } from "@/lib/utils";
import type { BoothShortLine, BoothShortSummary } from "@/lib/types";

export interface ShortSummaryItem {
  boothId: string;
  code: string | null;
  name: string;
  row: BoothShortSummary | null;
  /** 지금 앱에 보이는 줄(부스 API와 같은 resolveShortLine). */
  shown: BoothShortLine | null;
}

type Filter = "all" | "summary" | "tags" | "issues" | "hidden" | "edited";

const SOURCE_LABEL: Record<NonNullable<BoothShortSummary["inputSource"]>, string> = {
  brand_sent: "브랜드가 보낸 소개",
  brand: "브랜드 소개",
  summary: "저작 요약",
  original: "주최 측 소개",
};

function matches(item: ShortSummaryItem, f: Filter): boolean {
  const r = item.row;
  switch (f) {
    case "summary":
      return item.shown?.kind === "summary";
    case "tags":
      return item.shown?.kind !== "summary";
    case "issues":
      return !!r && !r.hidden && !!r.text.trim() && item.shown?.kind !== "summary";
    case "hidden":
      return !!r?.hidden;
    case "edited":
      return r?.origin === "edited";
    default:
      return true;
  }
}

/**
 * 부스 짧은 요약 목록(관리자 /admin/enrichment?view=summary). 줄마다 앱에 지금 보이는 것, 요약 글, 걸린 점을 보여 주고
 * 고치기(PATCH { text })와 숨기기(PATCH { hidden })를 한다. 고친 글은 저장 전에 같은 규칙(shortSummaryIssues)으로 미리 본다.
 */
export function ShortSummaryBoard({ items, slug, disabled }: { items: ShortSummaryItem[]; slug: string; disabled?: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const counts = useMemo(() => {
    const keys: Filter[] = ["all", "summary", "tags", "issues", "hidden", "edited"];
    return Object.fromEntries(keys.map((k) => [k, items.filter((i) => matches(i, k)).length])) as Record<Filter, number>;
  }, [items]);
  const visible = items.filter((i) => matches(i, filter));
  const draftIssues = editing ? shortSummaryIssues(draft) : [];

  async function send(boothId: string, body: { text: string } | { hidden: boolean }, done: string) {
    setBusy(boothId);
    try {
      await api.patch(`/api/admin/booth-short-summary/${encodeURIComponent(boothId)}`, body);
      toast.success(done);
      setEditing(null);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.message : "저장하지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  const filterLabel: Record<Filter, string> = {
    all: "전체",
    summary: "요약 보임",
    tags: "태그 한 줄 보임",
    issues: "검사에 걸림",
    hidden: "숨김",
    edited: "사람이 고침",
  };

  return (
    <section className="space-y-4" aria-label="부스 짧은 요약">
      <div className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        요약은 터미널에서 만들어요. <code>npm run booth-summary:short -- --slug {slug}</code>로 미리 보고,
        나온 계획 파일을 <code>--apply --plan &lt;파일&gt;</code>로 써요. 사람이 고치거나 숨긴 줄은 스크립트가 덮지 않아요.
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="줄 고르기">
        {(Object.keys(filterLabel) as Filter[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={filter === k}
            onClick={() => setFilter(k)}
            className={cn(
              "press rounded-full border px-3 py-1.5 text-sm",
              filter === k ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:bg-secondary",
            )}
          >
            {filterLabel[k]} <span className="tabular">{counts[k]}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">해당하는 부스가 없어요.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {visible.map((item) => {
            const r = item.row;
            const isEditing = editing === item.boothId;
            const failed = !!r && !r.hidden && !!r.text.trim() && item.shown?.kind !== "summary";
            return (
              <li key={item.boothId} className="space-y-2 p-4">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-xs tabular text-muted-foreground">{item.code ?? "번호 없음"}</span>
                  <span className="font-semibold">{item.name}</span>
                  {r?.origin === "edited" && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">사람이 고침</span>}
                  {r?.hidden && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">숨김</span>}
                  {failed && <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">검사에 걸림</span>}
                </div>

                <p className="text-sm">
                  <span className="mr-2 text-xs text-muted-foreground">
                    앱에 보이는 줄({item.shown?.kind === "summary" ? "요약" : "태그 한 줄"})
                  </span>
                  {item.shown?.text ?? <span className="text-muted-foreground">보일 것이 없어요</span>}
                </p>

                {r?.text.trim() && item.shown?.text !== r.text.trim() && (
                  <p className="text-sm text-muted-foreground">
                    <span className="mr-2 text-xs">요약 글</span>
                    {r.text}
                  </p>
                )}
                {r && r.issues.length > 0 && (
                  <ul className="list-disc pl-5 text-xs text-warning">
                    {r.issues.map((i) => (
                      <li key={i}>{i}</li>
                    ))}
                  </ul>
                )}
                {r?.inputSource && (
                  <p className="text-xs text-muted-foreground">
                    재료 {SOURCE_LABEL[r.inputSource]}
                    {r.generatedAt && `, 만든 때 ${r.generatedAt.slice(0, 10)}`}
                  </p>
                )}

                {isEditing ? (
                  <div className="space-y-2">
                    <Textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      rows={2}
                      aria-label={`${item.name} 요약 고치기`}
                    />
                    <p className={cn("text-xs tabular", draft.trim().length > SHORT_SUMMARY_MAX_CHARS ? "text-warning" : "text-muted-foreground")}>
                      {draft.trim().length} / {SHORT_SUMMARY_MAX_CHARS}자
                    </p>
                    {draftIssues.length > 0 && (
                      <ul className="list-disc pl-5 text-xs text-warning">
                        {draftIssues.map((i) => (
                          <li key={i}>{i}</li>
                        ))}
                      </ul>
                    )}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={busy === item.boothId || draftIssues.length > 0}
                        onClick={() => void send(item.boothId, { text: draft }, "요약을 고쳤어요")}
                      >
                        {busy === item.boothId && <Loader2 className="animate-spin" />}
                        저장
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        그만두기
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled || busy === item.boothId}
                      onClick={() => {
                        setEditing(item.boothId);
                        setDraft(r?.text ?? "");
                      }}
                    >
                      고치기
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled || busy === item.boothId}
                      onClick={() =>
                        void send(item.boothId, { hidden: !r?.hidden }, r?.hidden ? "요약을 다시 보여요" : "요약을 숨겼어요")
                      }
                    >
                      {busy === item.boothId && <Loader2 className="animate-spin" />}
                      {r?.hidden ? "다시 보이기" : "숨기기"}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
