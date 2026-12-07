import Link from "next/link";
import type { LinkRow } from "@/lib/brands/links";
import {
  allowedUseLabel,
  PARTNER_FILTERS,
  partnerSubline,
  relationText,
  RELATION_TONE,
  type Partner,
  type PartnerFilter,
  type PartnerTone,
} from "@/lib/brands/partners";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { LinkQueue } from "@/components/admin/brands/link-queue";
import { DoNotContactButton, WithdrawButton } from "./partner-actions";
import type { SalesLoad } from "@/lib/admin/sales-service";
import { stageLabel, STATUS_LABEL, PRODUCT_LABEL } from "@/lib/admin/sales";

// 관리자 > 브랜드 파트너(2026-12-07 시안 A, Roam-design docs/decisions/assets/2026-12-07_admin-브랜드파트너-비교.html).
// 시안의 예시 숫자와 이름은 쓰지 않는다. 기록이 없으면 "기록 없음". 왼쪽 세로 강조 막대는 쓰지 않는다.

const PILL: Record<PartnerTone, string> = {
  ok: "bg-success/10 text-success",
  warn: "bg-warning/10 text-warning",
  bad: "bg-destructive/10 text-destructive",
  off: "bg-secondary text-muted-foreground",
  accent: "bg-primary/10 text-primary",
};

function Pill({ tone, children }: { tone: PartnerTone; children: React.ReactNode }) {
  return <span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold", PILL[tone])}>{children}</span>;
}

const md = (s: string) => `${s.slice(5, 7)}-${s.slice(8, 10)}`;

export function partnersHref(p: { f?: PartnerFilter; q?: string; brand?: string }): string {
  const sp = new URLSearchParams();
  if (p.f && p.f !== "all") sp.set("f", p.f);
  if (p.q) sp.set("q", p.q);
  if (p.brand) sp.set("brand", p.brand);
  const s = sp.toString();
  return s ? `/admin/partners?${s}` : "/admin/partners";
}

/** 수익 화면의 같은 폼을 이 브랜드와 행사(다음 행사, 없으면 가장 최근 출전)로 채워 연다. */
export function salesFormHref(p: Pick<Partner, "exhibitorId" | "next" | "history">): string {
  const sp = new URLSearchParams({ new: "1", brand: p.exhibitorId });
  const fair = p.next?.exhibitionId ?? p.history[0]?.exhibitionId;
  if (fair) sp.set("fair", fair);
  return `/admin/revenue?${sp.toString()}`;
}

export function PartnerFilters({ f, q, counts }: { f: PartnerFilter; q: string; counts: Record<PartnerFilter, number> }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action="/admin/partners" className="flex items-center gap-2">
        {f !== "all" && <input type="hidden" name="f" value={f} />}
        <input
          name="q"
          defaultValue={q}
          placeholder="브랜드나 @계정 찾기"
          aria-label="브랜드나 @계정 찾기"
          className="h-9 min-w-[220px] rounded-lg border border-border bg-card px-3 text-sm"
        />
      </form>
      {PARTNER_FILTERS.map((x) => (
        <Link
          key={x.key}
          href={partnersHref({ f: x.key, q })}
          aria-current={x.key === f ? "page" : undefined}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-semibold",
            x.key === f ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-secondary",
          )}
        >
          {x.label} {counts[x.key]}
        </Link>
      ))}
      <span className="ml-auto text-xs text-muted-foreground">출전 많은 순</span>
    </div>
  );
}

export function PartnerList({ list, selected, f, q, total }: { list: Partner[]; selected: string | null; f: PartnerFilter; q: string; total: number }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card" role="list" aria-label="브랜드 목록">
      <div className="grid grid-cols-[1fr_auto_8rem] gap-3 bg-secondary px-4 py-2 text-[11px] font-bold text-muted-foreground">
        <span>브랜드</span>
        <span>관계</span>
        <span>다음 행사</span>
      </div>
      {list.length === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">맞는 브랜드가 없어요.</p>}
      {list.map((p) => (
        <Link
          key={p.exhibitorId}
          role="listitem"
          href={partnersHref({ f, q, brand: p.exhibitorId })}
          aria-current={p.exhibitorId === selected ? "true" : undefined}
          className={cn(
            "grid grid-cols-[1fr_auto_8rem] items-center gap-3 border-t border-border px-4 py-2.5 hover:bg-secondary/60",
            p.exhibitorId === selected && "bg-primary/5",
          )}
        >
          <span className="min-w-0">
            <b className="block truncate text-sm">{p.name}</b>
            <small className="block truncate text-[11px] text-muted-foreground">{partnerSubline(p)}</small>
          </span>
          <Pill tone={p.reContact ? "accent" : RELATION_TONE[p.relation]}>{p.reContact ? "다시 연락할 곳" : relationText(p)}</Pill>
          <span className={cn("truncate text-xs", !p.next && "text-muted-foreground")}>{p.next ? p.next.fairName : "없음"}</span>
        </Link>
      ))}
      {total > list.length && (
        <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          {total}곳 중 {list.length}곳만 보여요. 찾기로 좁혀 주세요.
        </p>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 border-t border-border pt-3">
      <b className="text-xs">{title}</b>
      {children}
    </div>
  );
}

const None = () => <span className="text-xs text-muted-foreground">기록 없음</span>;

export function PartnerDetail({
  p,
  canApprove,
  canSaveDnc,
  missing,
  sales,
}: {
  p: Partner;
  canApprove: boolean;
  canSaveDnc: boolean;
  missing: string[];
  /** 이 브랜드의 영업 건(0087). 표가 없으면 missing. */
  sales?: SalesLoad;
}) {
  const photos = p.history.filter((h) => h.photoSource);
  return (
    <Card className="grid content-start gap-3 p-5" aria-label="브랜드 상세">
      <div>
        <span className="text-xs text-muted-foreground">브랜드</span>
        <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
          {p.name}
          {p.doNotContact && <Pill tone="bad">연락 금지</Pill>}
        </h2>
        <span className="text-xs text-muted-foreground">
          {p.handle ?? "계정 기록 없음"}. 출전 {p.history.length}번
        </span>
      </div>

      {p.reContact && (
        <p className="rounded-lg bg-primary/5 px-3 py-2 text-xs">
          <b className="text-primary">다시 연락할 곳.</b> {p.reContact.past.fairName}에서 거절했어요
          {p.reContact.past.detail ? `(${p.reContact.past.detail})` : ""}. {p.reContact.next.fairName} 명단에 있어요. 허락은 행사마다
          따로라 새로 물어요.
        </p>
      )}

      <Block title="출전 이력">
        {p.history.length === 0 ? (
          <None />
        ) : (
          <div className="grid gap-1.5">
            {p.history.map((h) => (
              <div key={h.participantId} className="grid grid-cols-[minmax(8rem,auto)_auto_1fr] items-start gap-2 text-xs">
                <span>
                  {h.fairName}
                  <small className="block text-[11px] text-muted-foreground">
                    {md(h.startDate)}
                    {h.ended ? " 끝남" : ""}
                    {h.displayName !== p.name ? `, ${h.displayName}` : ""}
                  </small>
                </span>
                <Pill tone={h.tone}>{h.status === "not-sent" ? "아직 안 물음" : h.statusLabel}</Pill>
                <span className="text-muted-foreground">
                  {h.detail ?? ""}
                  {h.allowedUse.length ? `${h.detail ? ", " : ""}${h.allowedUse.map(allowedUseLabel).join(", ")}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </Block>

      <Block title="허락 범위">
        {p.lastGrant && p.lastGrant.allowedUse.length ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{p.lastGrant.fairName}:</span>
            {p.lastGrant.allowedUse.map((u) => (
              <span key={u} className="rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                {allowedUseLabel(u)}
              </span>
            ))}
          </div>
        ) : (
          <None />
        )}
        <span className="text-[11px] text-muted-foreground">허락은 행사(참가)마다 따로예요. 다음 행사엔 다시 물어요.</span>
      </Block>

      <Block title="받은 사진">
        {photos.length === 0 ? (
          <None />
        ) : (
          photos.map((h) => (
            <div key={h.participantId} className="grid gap-0.5 text-xs">
              <span className="text-muted-foreground">{h.fairName}</span>
              <code className="break-all rounded-md bg-secondary px-2 py-1 text-[11px]">{h.photoSource}</code>
            </div>
          ))
        )}
      </Block>

      <Block title="실린 곳">
        <div className="flex flex-wrap gap-1.5">
          {missing.includes("카드뉴스 편") ? (
            <span className="text-xs text-muted-foreground">카드뉴스 기록을 읽지 못했어요</span>
          ) : p.episodes.length === 0 ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">카드뉴스 기록 없음</span>
          ) : (
            p.episodes.map((e) => (
              <span key={e.id} className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                {e.label} ({e.status})
              </span>
            ))
          )}
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">아티클 기록 없음</span>
        </div>
      </Block>

      <Block title="영업 건">
        <span className="text-[11px] text-muted-foreground">돈이 오가는 건만. 허락과는 따로예요</span>
        {sales?.state === "ok" && sales.deals.length > 0 ? (
          <div className="grid gap-1">
            {sales.deals.map((d) => (
              <Link key={d.id} href={`/admin/revenue?deal=${d.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-secondary/60">
                <span>{PRODUCT_LABEL[d.product]}</span>
                <span className="text-muted-foreground">
                  {stageLabel(d.stage)}, {STATUS_LABEL[d.status]}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            기록 없음{sales?.state === "missing" ? ". 영업 건 표(0087)가 아직 운영에 없어요" : sales?.state === "error" ? ". 영업 건을 읽지 못했어요" : ""}
          </span>
        )}
        <div>
          <Link
            href={salesFormHref(p)}
            className="inline-flex h-9 items-center rounded-md border border-border px-3 text-[13px] font-semibold hover:bg-secondary/60"
          >
            이 브랜드로 영업 건 만들기
          </Link>
        </div>
      </Block>

      <div className="flex flex-wrap items-start gap-2 border-t border-border pt-3">
        <DoNotContactButton exhibitorId={p.exhibitorId} on={p.doNotContact} canApprove={canApprove} canSave={canSaveDnc} />
        {p.lastGrant && <WithdrawButton participantId={p.lastGrant.participantId} fairName={p.lastGrant.fairName} />}
        {p.next && !p.doNotContact && (
          <Link
            href={`/admin/brands/contacts?fair=${encodeURIComponent(p.next.exhibitionId)}`}
            className="inline-flex h-11 items-center rounded-md px-3.5 text-[13px] font-semibold text-primary hover:bg-secondary/60"
          >
            {p.next.fairName} 연락 보드에서 보기
          </Link>
        )}
      </div>
    </Card>
  );
}

export function PartnerLinks({ p, rows, rejectedCount }: { p: Partner; rows: LinkRow[]; rejectedCount: number }) {
  const mine = rows.filter((r) => p.linkIds.includes(r.id));
  return (
    <section aria-label="연결 확인" className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">연결 확인 {mine.length}</h2>
        <span className="text-xs text-muted-foreground">
          이 브랜드가 걸린 짝만 보여요. 판단은 참가 단위이고 부스는 몰라도 돼요. 전체 목록은{" "}
          <Link href="/admin/brands/links" className="font-semibold text-primary hover:underline">
            연결 확인
          </Link>
          에 그대로 있어요.
        </span>
      </div>
      {mine.length === 0 ? (
        <p className="text-sm text-muted-foreground">이 브랜드가 걸린 확인할 짝이 없어요.</p>
      ) : (
        <LinkQueue rows={mine} rejectedCount={rejectedCount} compact />
      )}
    </section>
  );
}
