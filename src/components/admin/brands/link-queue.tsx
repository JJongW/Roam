"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AtSign, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { mergeChains, type LinkBrand, type LinkRow, type LinkSide } from "@/lib/brands/links";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/states";

function Side({ s }: { s: LinkSide }) {
  const ig = s.instagramUrl?.replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/$/, "");
  return (
    <div className="flex items-start gap-3">
      {s.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={s.image} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
      ) : null}
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">{s.name}</p>
        <p className="text-xs text-muted-foreground">
          {s.exhibitionName}
          {s.boothId ? (s.code ? `, 부스 ${s.code}` : "") : ", 부스는 아직 없어요"}
        </p>
        {s.aliases?.length ? <p className="text-xs text-muted-foreground">다른 이름 {s.aliases.join(", ")}</p> : null}
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {ig && (
            <a href={s.instagramUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
              <AtSign className="size-3" />
              {ig}
            </a>
          )}
          {s.websiteUrl && (
            <a href={s.websiteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
              <ExternalLink className="size-3" />
              {s.websiteUrl.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          )}
        </div>
        {s.summary && <p className="line-clamp-2 text-sm text-foreground/80">{s.summary}</p>}
      </div>
    </div>
  );
}

function BrandLine({ b }: { b: LinkBrand }) {
  const ig = b.instagramUrl?.replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/$/, "");
  if (!ig && !b.websiteUrl && !b.aliases.length) return null;
  return (
    <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
      {ig && (
        <a href={b.instagramUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
          <AtSign className="size-3" />
          {ig}
        </a>
      )}
      {b.websiteUrl && (
        <a href={b.websiteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
          <ExternalLink className="size-3" />
          {b.websiteUrl.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
        </a>
      )}
      {b.aliases.length > 0 && <span>다른 이름 {b.aliases.join(", ")}</span>}
    </p>
  );
}

/**
 * compact: 브랜드 파트너 화면 안 칸(2026-12-07 시안 A). 그 브랜드가 걸린 짝만 받고, 긴 설명과 "새 후보 찾기"는 뺀다.
 * 잇기는 똑같이 사람이 고르고 눌러야 하고(승인), 셋 이상 묶이는 짝은 같은 기준(mergeChains)으로 막는다.
 */
export function LinkQueue({ rows, rejectedCount, compact = false }: { rows: LinkRow[]; rejectedCount: number; compact?: boolean }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"approved" | "rejected" | "scan" | null>(null);
  const allOn = rows.length > 0 && selected.size === rows.length;
  const someOn = selected.size > 0 && !allOn;
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  // 브랜드를 같이 쓰는 짝: 둘 다 이으면 브랜드 셋 이상이 합쳐진다. 줄마다 알려 주고, 같이 고르면 잇기를 막는다.
  const chainOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const g of mergeChains(rows)) for (const id of g) m.set(id, g.filter((x) => x !== id));
    return m;
  }, [rows]);
  const pickedChains = useMemo(() => mergeChains(rows.filter((r) => selected.has(r.id))), [rows, selected]);
  const nameOf = (id: string) => {
    const r = rows.find((x) => x.id === id);
    return r ? `${r.subject?.name ?? "이 참가"} → ${r.target.name}` : id;
  };

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function decide(decision: "approved" | "rejected") {
    setBusy(decision);
    try {
      const r = await api.post<{ done: number; skipped: number; results: { id: string; error?: string }[] }>(
        "/api/admin/brands/links",
        { ids: [...selected], decision },
      );
      const verb = decision === "approved" ? "같은 브랜드로 이었어요" : "다른 브랜드로 뒀어요. 다시 묻지 않아요";
      if (r.skipped > 0) toast.warning(`${r.done}건 ${verb}. ${r.skipped}건은 이미 처리됐거나 하지 못했어요`);
      else toast.success(`${r.done}건 ${verb}`);
      setSelected(new Set());
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "처리하지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  async function scan() {
    setBusy("scan");
    try {
      const r = await api.post<{ summary: { candidates: number; assignments: number } }>("/api/admin/exhibitors/backfill", { apply: true });
      toast.success(`새로 찾은 짝 ${r.summary.candidates}건, 바로 이은 출전 ${r.summary.assignments}건이에요`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "찾지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {!compact && (
      <p className="text-sm text-muted-foreground">
        인스타나 웹 주소가 같은 곳은 이미 같은 브랜드로 이었어요. 여기는 이름이나 다른 이름이 겹쳐서 사람이 봐야 하는
        짝이에요. 겹치는 근거는 줄마다 꼬리표로 달았어요. 이름이 같아도 다른 곳일 수 있어서 나란히 놓고 골라요. 부스가 아직
        없는 참가도 여기 올라와요. 이으면 이 참가가 그 브랜드로 옮겨지고, 인입이 따로 만든 브랜드는 그 브랜드에 합쳐져요.
        다른 브랜드로 둔 짝은 다시 묻지 않아요{rejectedCount > 0 ? `(지금까지 ${rejectedCount}건)` : ""}. 잇기는 두 브랜드를
        통째로 합쳐요. 오른쪽 브랜드에 엉뚱한 참가가 섞여 있으면 잇지 말고, 줄 아래 브랜드 화면을 열어 출전 탭의 &ldquo;다른
        브랜드로 옮기기&rdquo;로 그 참가만 옮겨요.
      </p>
      )}

      <div
        className={
          compact
            ? "flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background p-3"
            : "sticky top-14 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/95 p-3 backdrop-blur md:top-0"
        }
      >
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allOn}
            ref={(el) => {
              if (el) el.indeterminate = someOn;
            }}
            onChange={() => setSelected(allOn ? new Set() : new Set(ids))}
            disabled={rows.length === 0}
            aria-label="전체 선택"
          />
          전체 선택
        </label>
        <span className="text-sm text-muted-foreground">
          {selected.size}/{rows.length}건 골랐어요
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" disabled={selected.size === 0 || pickedChains.length > 0 || !!busy} onClick={() => decide("approved")}>
            {busy === "approved" ? <Loader2 className="animate-spin" /> : `같은 브랜드로 잇기 (짝 ${selected.size}개)`}
          </Button>
          <Button size="sm" variant="outline" disabled={selected.size === 0 || !!busy} onClick={() => decide("rejected")}>
            {busy === "rejected" ? <Loader2 className="animate-spin" /> : `다른 브랜드로 두기 (짝 ${selected.size}개)`}
          </Button>
          {!compact && (
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={scan}>
              {busy === "scan" ? <Loader2 className="animate-spin" /> : "새 후보 찾기"}
            </Button>
          )}
        </div>
      </div>

      {pickedChains.length > 0 && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive">
          같이 이으면 브랜드 셋 이상이 하나로 합쳐지는 짝을 골랐어요({pickedChains.map((g) => g.map(nameOf).join(", ")).join(" / ")}).
          맞는 짝 하나만 골라 이어 주세요.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState title="확인할 짝이 없어요" description="새 박람회 목록이 들어오면 여기 쌓여요." bordered />
      ) : (
        <div className="space-y-3">
          {rows.map((r) => {
            const on = selected.has(r.id);
            return (
              <Card key={r.id} className={on ? "space-y-3 p-4 ring-2 ring-primary/40" : "space-y-3 p-4"}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-primary"
                    checked={on}
                    onChange={() => toggle(r.id)}
                    aria-label={`${r.subject?.name ?? r.id} 참가를 ${r.target.name}에 잇기 고르기`}
                  />
                  <span className="text-sm font-semibold">
                    {r.subject ? `${r.subject.exhibitionName}의 "${r.subject.name}" 참가` : "이 참가"}를 브랜드 &ldquo;{r.target.name}&rdquo;에 이어도 될까요?
                  </span>
                </label>
                <div className="flex flex-wrap gap-1.5 pl-7">
                  {(r.evidence.length ? r.evidence : [r.reason]).map((e) => (
                    <span key={e} className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">
                      {e}
                    </span>
                  ))}
                  {chainOf.has(r.id) && (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                      브랜드가 겹치는 짝이 있어요: {chainOf.get(r.id)!.map(nameOf).join(", ")}. 둘 다 이으면 브랜드 셋이 합쳐져요
                    </span>
                  )}
                </div>
                <div className="grid gap-4 pl-7 md:grid-cols-2">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-muted-foreground">
                      이 참가{r.from && r.from.exhibitorId !== r.target.exhibitorId ? `, 지금 브랜드 ${r.from.name}` : ""}
                    </p>
                    {r.subject ? <Side s={r.subject} /> : <p className="text-sm">참가를 찾을 수 없어요</p>}
                    {r.from && <BrandLine b={r.from} />}
                  </div>
                  <div className="space-y-2 md:border-l md:border-border md:pl-4">
                    <p className="text-xs font-bold text-muted-foreground">
                      브랜드 {r.target.name}
                      {r.target.artistName ? `, 작가 ${r.target.artistName}` : ""}, 출전 {r.target.appearances.length}회
                    </p>
                    <BrandLine b={r.target} />
                    {r.target.appearances.map((s) => (
                      <Side key={s.key} s={s} />
                    ))}
                  </div>
                </div>
                {/* 잇기는 두 브랜드를 통째로 합친다. 한쪽 참가가 엉뚱한 브랜드에 붙어 있으면 브랜드 화면 출전 탭에서 그 참가만 옮긴다. */}
                <p className="flex flex-wrap gap-x-3 pl-7 text-xs text-muted-foreground">
                  브랜드 화면
                  {r.from && (
                    <Link href={`/admin/brands/${encodeURIComponent(r.from.exhibitorId)}`} className="underline">
                      {r.from.name} 열기
                    </Link>
                  )}
                  <Link href={`/admin/brands/${encodeURIComponent(r.target.exhibitorId)}`} className="underline">
                    {r.target.name} 열기
                  </Link>
                </p>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
